const { randomUUID } = require("node:crypto");
const { askGroq, streamGroq } = require("../providers/groq");
const { askZAI, streamZAI } = require("../providers/zai");
const { askCloudflare, streamCloudflare } = require("../providers/cloudflare");
const { askOpenAI, streamOpenAI } = require("../providers/openai");
const db = require("../database/db");

const providers = [
    {
        name: "OpenAI",
        model: process.env.OPENAI_TEXT_MODEL || "gpt-6.2-sol",
        enabled: () => !!process.env.OPENAI_API_KEY?.trim(),
        ask: askOpenAI,
        stream: streamOpenAI
    },
    {
        name: "Groq",
        model: "openai/gpt-oss-120b",
        enabled: () => !!process.env.GROQ_API_KEY,
        ask: askGroq,
        stream: streamGroq
    },
    {
        name: "Z.AI",
        model: "glm-4.6",
        enabled: () => !!process.env.ZAI_API_KEY,
        ask: askZAI,
        stream: streamZAI
    },
    {
        name: "Cloudflare",
        model: process.env.CLOUDFLARE_TEXT_MODEL || "@cf/meta/llama-3.1-8b-instruct",
        enabled: () => !!(
            process.env.CLOUDFLARE_ACCOUNT_ID &&
            process.env.CLOUDFLARE_API_TOKEN
        ),
        ask: askCloudflare,
        stream: streamCloudflare
    }
];

const health = new Map(
    providers.map(provider => [
        provider.name,
        {
            status: "not_tested",
            lastChecked: null,
            lastIssue: null
        }
    ])
);

function numberSetting(name, fallback) {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function providerTimeoutSignal(parentSignal) {
    const configured = Number(process.env.AI_PROVIDER_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(configured) && configured >= 5000
        ? Math.min(configured, 120000)
        : 30000;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    return parentSignal
        ? AbortSignal.any([parentSignal, timeoutSignal])
        : timeoutSignal;
}

function getBudgetSettings() {
    return {
        dailyUser: numberSetting("OPENAI_MAX_DAILY_USD_PER_USER", 0.10),
        monthlyUser: numberSetting("OPENAI_MAX_MONTHLY_USD_PER_USER", 1.00),
        dailyGlobal: numberSetting("OPENAI_MAX_DAILY_USD_GLOBAL", 10.00),
        inputRate: numberSetting("OPENAI_INPUT_USD_PER_MILLION", 2),
        cachedRate: numberSetting("OPENAI_CACHED_INPUT_USD_PER_MILLION", 0.10),
        outputRate: numberSetting("OPENAI_OUTPUT_USD_PER_MILLION", 10),
        maxOutputTokens: Math.max(
            1,
            Math.floor(numberSetting("OPENAI_MAX_OUTPUT_TOKENS", 4096))
        )
    };
}

function getKampalaDate() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Kampala",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date());

    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return {
        day: `${values.year}-${values.month}-${values.day}`,
        month: `${values.year}-${values.month}`
    };
}

function hasActivePremium(userId) {
    if (!userId) return false;

    const subscription = db.prepare(`
        SELECT id
        FROM subscriptions
        WHERE user_id = ?
          AND status = 'active'
          AND starts_at IS NOT NULL
          AND julianday(starts_at) <= julianday('now')
          AND expires_at IS NOT NULL
          AND julianday(expires_at) > julianday('now')
        ORDER BY julianday(expires_at) DESC
        LIMIT 1
    `).get(userId);

    return !!subscription;
}

function getProviders(userId) {
    const premium = hasActivePremium(userId);
    return providers.filter(provider =>
        provider.name !== "OpenAI" || premium
    );
}

function estimateOpenAICost(messages) {
    const settings = getBudgetSettings();
    const serialized = JSON.stringify(messages ?? []);
    const estimatedInputTokens = Math.ceil(serialized.length / 3);

    return (
        estimatedInputTokens * settings.inputRate / 1_000_000 +
        settings.maxOutputTokens * settings.outputRate / 1_000_000
    );
}

function reserveOpenAIBudget(userId, messages) {
    if (!userId) return null;

    const settings = getBudgetSettings();
    const { day, month } = getKampalaDate();
    const estimatedCost = estimateOpenAICost(messages);
    const reservationId = randomUUID();

    db.exec("BEGIN IMMEDIATE");

    try {
        // Remove abandoned reservations older than two hours.
        db.prepare(`
            DELETE FROM openai_budget_reservations
            WHERE julianday(created_at) < julianday('now', '-2 hours')
        `).run();

        const userDaily = db.prepare(`
            SELECT
                COALESCE((SELECT SUM(cost_usd) FROM openai_usage
                    WHERE user_id = ? AND usage_date = ?), 0) +
                COALESCE((SELECT SUM(reserved_usd) FROM openai_budget_reservations
                    WHERE user_id = ? AND usage_date = ?), 0) AS total
        `).get(userId, day, userId, day).total;

        const userMonthly = db.prepare(`
            SELECT
                COALESCE((SELECT SUM(cost_usd) FROM openai_usage
                    WHERE user_id = ? AND month_key = ?), 0) +
                COALESCE((SELECT SUM(reserved_usd) FROM openai_budget_reservations
                    WHERE user_id = ? AND month_key = ?), 0) AS total
        `).get(userId, month, userId, month).total;

        const globalDaily = db.prepare(`
            SELECT
                COALESCE((SELECT SUM(cost_usd) FROM openai_usage
                    WHERE usage_date = ?), 0) +
                COALESCE((SELECT SUM(reserved_usd) FROM openai_budget_reservations
                    WHERE usage_date = ?), 0) AS total
        `).get(day, day).total;

        if (
            userDaily + estimatedCost > settings.dailyUser ||
            userMonthly + estimatedCost > settings.monthlyUser ||
            globalDaily + estimatedCost > settings.dailyGlobal
        ) {
            db.exec("COMMIT");
            return null;
        }

        db.prepare(`
            INSERT INTO openai_budget_reservations
            (reservation_id, user_id, usage_date, month_key, reserved_usd)
            VALUES (?, ?, ?, ?, ?)
        `).run(reservationId, userId, day, month, estimatedCost);

        db.exec("COMMIT");
        return { reservationId, estimatedCost };
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

function calculateActualCost(usage) {
    const settings = getBudgetSettings();

    const input = Math.max(0, Number(usage?.input_tokens) || 0);
    const output = Math.max(0, Number(usage?.output_tokens) || 0);
    const cached = Math.min(
        input,
        Math.max(0, Number(
            usage?.input_tokens_details?.cached_tokens ??
            usage?.prompt_tokens_details?.cached_tokens ??
            0
        ) || 0)
    );

    return {
        input,
        cached,
        output,
        cost:
            ((input - cached) * settings.inputRate +
            cached * settings.cachedRate +
            output * settings.outputRate) / 1_000_000
    };
}

function settleOpenAIBudget(reservation, userId, usage) {
    if (!reservation) return;

    const { day, month } = getKampalaDate();
    const actual = usage
        ? calculateActualCost(usage)
        : null;

    // If the API did not return usage, conservatively charge the reservation.
    const input = actual?.input ?? 0;
    const cached = actual?.cached ?? 0;
    const output = actual?.output ?? 0;
    const cost = actual?.cost ?? reservation.estimatedCost;

    db.exec("BEGIN IMMEDIATE");

    try {
        db.prepare(`
            DELETE FROM openai_budget_reservations
            WHERE reservation_id = ?
        `).run(reservation.reservationId);

        db.prepare(`
            INSERT INTO openai_usage
            (user_id, usage_date, month_key, input_tokens,
             cached_input_tokens, output_tokens, cost_usd)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(userId, day, month, input, cached, output, cost);

        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

function releaseOpenAIBudget(reservation) {
    if (!reservation) return;

    db.prepare(`
        DELETE FROM openai_budget_reservations
        WHERE reservation_id = ?
    `).run(reservation.reservationId);
}

function classifyFailure(error) {
    const message = String(error.message || "").toLowerCase();

    if (
        message.includes("insufficient balance") ||
        message.includes("no resource package") ||
        message.includes("quota exceeded")
    ) {
        return "billing_or_quota";
    }

    if (message.includes("429")) return "rate_limited";
    return "unavailable";
}

function updateHealth(provider, status, issue = null) {
    health.set(provider.name, {
        status,
        lastChecked: new Date().toISOString(),
        lastIssue: issue
    });
}

function getProviderHealth() {
    return providers.map(provider => {
        const configured = provider.enabled();
        const result = health.get(provider.name);

        return {
            name: provider.name,
            model: provider.model,
            configured,
            status: configured ? result.status : "not_configured",
            lastChecked: result.lastChecked,
            lastIssue: result.lastIssue
        };
    });
}

async function generateWithFallback(messages, userId) {
    const failures = [];

    for (const provider of getProviders(userId)) {
        if (!provider.enabled()) continue;

        let reservation = null;

        try {
            if (provider.name === "OpenAI") {
                reservation = reserveOpenAIBudget(userId, messages);

                if (!reservation) {
                    failures.push("OpenAI: spending budget reached");
                    continue;
                }
            }

            const result = await provider.ask(messages);
            const reply = typeof result === "string" ? result : result?.reply;
            const usage = typeof result === "object" ? result?.usage : null;

            if (!reply || !reply.trim()) {
                throw new Error(`${provider.name} returned an empty response.`);
            }

            if (provider.name === "OpenAI") {
                settleOpenAIBudget(reservation, userId, usage);
                reservation = null;
            }

            updateHealth(provider, "operational");

            return {
                reply,
                provider: provider.name,
                model: provider.model
            };
        } catch (error) {
            if (reservation) {
                try {
                    releaseOpenAIBudget(reservation);
                } catch {}
            }

            const issue = classifyFailure(error);

            updateHealth(
                provider,
                issue === "billing_or_quota" ? "billing_or_quota" : "unavailable",
                issue
            );

            console.error(`${provider.name} AI ERROR:`, error.message);
            failures.push(`${provider.name}: ${error.message}`);
        }
    }

    throw new Error(
        failures.length
            ? `All configured AI providers failed. ${failures.join(" | ")}`
            : "No AI providers are configured."
    );
}

async function generateWithFallbackStream(messages, onChunk, signal, userId) {
    const failures = [];

    for (const provider of getProviders(userId)) {
        if (!provider.enabled()) continue;

        let started = false;
        let reservation = null;

        try {
            if (provider.name === "OpenAI") {
                reservation = reserveOpenAIBudget(userId, messages);

                if (!reservation) {
                    failures.push("OpenAI: spending budget reached");
                    continue;
                }
            }

            const result = await provider.stream(
                messages,
                chunk => {
                    if (typeof chunk === "string" && chunk) {
                        started = true;
                        onChunk(chunk);
                    }
                },

                providerTimeoutSignal(signal)
            );


            const reply = typeof result === "string" ? result : result?.reply;
            const usage = typeof result === "object" ? result?.usage : null;

            if (!reply || !reply.trim()) {
                throw new Error(`${provider.name} returned an empty response.`);
            }

            if (provider.name === "OpenAI") {
                settleOpenAIBudget(reservation, userId, usage);
                reservation = null;
            }

            updateHealth(provider, "operational");

            return {
                reply,
                provider: provider.name,
                model: provider.model
            };
        } catch (error) {
            if (reservation && !started) {
                try {
                    releaseOpenAIBudget(reservation);
                    reservation = null;
                } catch {}
            }

            // If streaming started and usage is unknown, retain the reservation
            // temporarily rather than risk undercounting billable usage.
            if (signal?.aborted) throw error;

            const issue = classifyFailure(error);

            updateHealth(
                provider,
                issue === "billing_or_quota" ? "billing_or_quota" : "unavailable",
                issue
            );

            console.error(`${provider.name} STREAM ERROR:`, error.message);

            if (started) {
                throw new Error(
                    `${provider.name} streaming was interrupted: ${error.message}`
                );
            }

            failures.push(`${provider.name}: ${error.message}`);
        }
    }

    throw new Error(
        failures.length
            ? `All configured AI providers failed. ${failures.join(" | ")}`
            : "No AI providers are configured."
    );
}

module.exports = {
    generateWithFallback,
    generateWithFallbackStream,
    getProviderHealth,
  hasActivePremium
};
