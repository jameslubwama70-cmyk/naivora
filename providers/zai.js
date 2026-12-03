async function askZAI(messages) {
    if (!process.env.ZAI_API_KEY) {
        throw new Error("Z.AI is not configured.");
    }

    const response = await fetch(
        "https://api.z.ai/api/paas/v4/chat/completions",
        {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${process.env.ZAI_API_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "glm-4.6",
                messages,
                temperature: 0.7
            })
        }
    );

    const data = await response.json();

    if (!response.ok) {
        throw new Error(
            `Z.AI error ${response.status}: ${
                data.error?.message || "Request failed"
            }`
        );
    }

    const reply = data.choices?.[0]?.message?.content;

    if (typeof reply !== "string" || !reply.trim()) {
        throw new Error("Z.AI returned an empty response.");
    }

    return reply.trim();
}

async function streamZAI(messages, onChunk, signal) {
    if (!process.env.ZAI_API_KEY) {
        throw new Error("Z.AI is not configured.");
    }

    const response = await fetch(
        "https://api.z.ai/api/paas/v4/chat/completions",
        {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${process.env.ZAI_API_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "glm-4.6",
                messages,
                temperature: 0.7,
                stream: true
            }),
            signal
        }
    );

    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(`Z.AI error ${response.status}: ${data.error?.message || "Request failed"}`);
    }

    if (!response.body) {
        throw new Error("Z.AI returned no response stream.");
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
            const content = parsed.choices?.[0]?.delta?.content;

            if (typeof content === "string" && content) {
                reply += content;
                onChunk(content);
            }
        }
    }

    if (!reply.trim()) {
        throw new Error("Z.AI returned an empty response.");
    }

    return reply.trim();
}

module.exports = { askZAI, streamZAI };

