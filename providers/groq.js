const Groq = require("groq-sdk");

async function askGroq(messages) {
    if (!process.env.GROQ_API_KEY) {
        throw new Error("Groq is not configured.");
    }

    const groq = new Groq({
        apiKey: process.env.GROQ_API_KEY
    });

    const response = await groq.chat.completions.create({
        model: "openai/gpt-oss-120b",
        messages,
        temperature: 0.7,
        max_completion_tokens: 4096
    });

    const reply = response.choices?.[0]?.message?.content;

    if (typeof reply !== "string" || !reply.trim()) {
        throw new Error("Groq returned an empty response.");
    }

    return reply.trim();
}

async function streamGroq(messages, onChunk, signal) {
    if (!process.env.GROQ_API_KEY) {
        throw new Error("Groq is not configured.");
    }

    const groq = new Groq({
        apiKey: process.env.GROQ_API_KEY
    });

    const stream = await groq.chat.completions.create({
        model: "openai/gpt-oss-120b",
        messages,
        temperature: 0.7,
        max_completion_tokens: 4096,
        stream: true
    }, { signal });

    let reply = "";

    for await (const chunk of stream) {
        const content = chunk.choices?.[0]?.delta?.content;
        if (typeof content === "string" && content) {
            reply += content;
            onChunk(content);
        }
    }

    if (!reply.trim()) {
        throw new Error("Groq returned an empty response.");
    }

    return reply.trim();
}

async function analyzeGroqImage(prompt, images) {
    if (!process.env.GROQ_API_KEY) {
        throw new Error("Groq is not configured.");
    }

    if (!Array.isArray(images) || images.length < 1 || images.length > 3) {
        throw new Error("Provide between 1 and 3 images.");
    }

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const content = [{ type: "text", text: prompt }];

    for (const image of images) {
        const base64 = image.buffer.toString("base64");
        content.push({
            type: "image_url",
            image_url: {
                url: `data:${image.mimetype};base64,${base64}`
            }
        });
    }

    const response = await groq.chat.completions.create({
        model: "qwen/qwen3.8-27b",
        messages: [{ role: "user", content }],
        temperature: 0.2,
        max_completion_tokens: 2048
    });

    const reply = response.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) {
        throw new Error("Groq returned an empty image analysis.");
    }

    return reply.trim();
}

module.exports = { askGroq, streamGroq, analyzeGroqImage };

