async function askCloudflare(messages) {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    const model = process.env.CLOUDFLARE_TEXT_MODEL || "@cf/meta/llama-3.1-8b-instruct";

    if (!account || !token) {
        throw new Error("Cloudflare text AI is not configured.");
    }

    const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
        {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ messages })
        }
    );

    const data = await response.json();

    if (!response.ok || data.success === false) {
        throw new Error(
            `Cloudflare error ${response.status}: ${
                data.errors?.[0]?.message || "Request failed"
            }`
        );
    }

    const reply = data.result?.response;

    if (typeof reply !== "string" || !reply.trim()) {
        throw new Error("Cloudflare returned an empty response.");
    }

    return reply.trim();
}

async function streamCloudflare(messages, onChunk, signal) {
    const account = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    const model = process.env.CLOUDFLARE_TEXT_MODEL || "@cf/meta/llama-3.1-8b-instruct";

    if (!account || !token) {
        throw new Error("Cloudflare text AI is not configured.");
    }

    const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
        {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ messages, stream: true }),
            signal
        }
    );

    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(`Cloudflare error ${response.status}: ${data.errors?.[0]?.message || "Request failed"}`);
    }

    if (!response.body) {
        throw new Error("Cloudflare returned no response stream.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let reply = "";

    while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;

            const data = trimmed.slice(5).trim();
            if (!data || data === "[DONE]") continue;

            const parsed = JSON.parse(data);
            const content = parsed.response;

            if (typeof content === "string" && content) {
                reply += content;
                onChunk(content);
            }
        }
    }

    if (!reply.trim()) {
        throw new Error("Cloudflare returned an empty response.");
    }

    return reply.trim();
}

module.exports = { askCloudflare, streamCloudflare };

