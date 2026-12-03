const API_URL = "https://api.openai.com/v1/responses";

function getConfig() {
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) throw new Error("OpenAI is not configured.");

    const maxOutput = Number(process.env.OPENAI_MAX_OUTPUT_TOKENS);
    return {
        key,
        model: process.env.OPENAI_TEXT_MODEL || "gpt-6.2-sol",
        maxOutput: Number.isFinite(maxOutput) && maxOutput > 0
            ? Math.floor(maxOutput)
            : 4096
    };
}

async function requestOpenAI(messages, stream, signal) {
    const { key, model, maxOutput } = getConfig();

    const response = await fetch(API_URL, {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${key}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            model,
            input: messages,
            stream,
            store: false,
            max_output_tokens: maxOutput
        }),
        signal
    });

    if (!response.ok) {
        let detail = `HTTP ${response.status}`;

        try {
            const data = await response.json();
            detail = data.error?.message || detail;
        } catch {}

        throw new Error(`OpenAI error: ${detail}`);
    }

    return { response, model };
}

function extractText(data) {
    if (typeof data.output_text === "string") {
        return data.output_text.trim();
    }

    return (data.output || [])
        .filter(item => item.type === "message")
        .flatMap(item => item.content || [])
        .filter(item => item.type === "output_text")
        .map(item => item.text || "")
        .join("")
        .trim();
}

async function askOpenAI(messages) {
    const { response } = await requestOpenAI(messages, false);
    const data = await response.json();
    const reply = extractText(data);

    if (!reply) throw new Error("OpenAI returned an empty response.");

    return {
        reply,
        usage: data.usage || null
    };
}

async function streamOpenAI(messages, onChunk, signal) {
    const { response } = await requestOpenAI(messages, true, signal);

    const decoder = new TextDecoder();
    let buffer = "";
    let reply = "";
    let usage = null;

    async function processLine(line) {
        if (!line.startsWith("data:")) return;

        const raw = line.slice(5).trim();
        if (!raw || raw === "[DONE]") return;

        let event;

        try {
            event = JSON.parse(raw);
        } catch {
            return;
        }

        if (
            event.type === "response.output_text.delta" &&
            typeof event.delta === "string"
        ) {
            reply += event.delta;
            onChunk(event.delta);
        }

        if (event.type === "response.completed") {
            usage = event.response?.usage || null;
        }

        if (event.type === "response.failed" || event.type === "error") {
            throw new Error(
                event.response?.error?.message ||
                event.error?.message ||
                "OpenAI response failed."
            );
        }
    }

    for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
            await processLine(line.trim());
        }
    }

    buffer += decoder.decode();

    if (buffer.trim()) {
        await processLine(buffer.trim());
    }

    if (!reply.trim()) {
        throw new Error("OpenAI returned an empty response.");
    }

    return {
        reply: reply.trim(),
        usage
    };
}

module.exports = { askOpenAI, streamOpenAI };
