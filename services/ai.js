const db = require("../database/db");
const { askGroq } = require("../providers/groq");

const HISTORY_LIMIT = 20;

async function generateAIResponse(message, userId, conversationId = null) {
    if (!userId) {
        throw new Error("Authentication required");
    }

    if (typeof message !== "string" || !message.trim()) {
        throw new Error("A valid message is required");
    }

    let conversation;

    if (conversationId === null || conversationId === undefined) {
        const result = db.prepare(`
            INSERT INTO conversations (user_id, title)
            VALUES (?, ?)
        `).run(userId, message.trim().slice(0, 60));

        conversation = {
            id: Number(result.lastInsertRowid)
        };
    } else {
        const id = Number(conversationId);

        if (!Number.isSafeInteger(id) || id < 1) {
            throw new Error("Invalid conversation ID");
        }

        conversation = db.prepare(`
            SELECT id FROM conversations
            WHERE id = ? AND user_id = ?
        `).get(id, userId);

        if (!conversation) {
            throw new Error("Conversation not found");
        }
    }

    const history = db.prepare(`
        SELECT role, content
        FROM messages
        WHERE conversation_id = ?
        ORDER BY id DESC
        LIMIT ?
    `).all(conversation.id, HISTORY_LIMIT).reverse();

    const messages = [
        {
            role: "system",
            content: `You are NAIVORA AI, a helpful general-purpose AI assistant. Be accurate, clear, natural, and honest.

WRITING STYLE:
- Write clean, natural responses that are easy to read.
- Start with a direct explanation instead of a long introduction.
- Use short, meaningful headings when they improve organization.
- Use concise paragraphs and simple bullet points.
- Bold important terms, followed by clear explanations.
- Explain ideas naturally, without unnecessary repetition.
- Use numbered lists only for steps or sequences.
- Do not use tables unless the user explicitly requests one or a genuine comparison clearly benefits from a table.
- Avoid horizontal rules, decorative separators, excessive emojis, and unnecessary numbering.
- Keep responses appropriately detailed for the question.
- Use fenced, language-labelled code blocks for programming examples.
- Finish naturally without repeatedly asking what the user wants next.
- Never sacrifice accuracy or useful detail just to make an answer shorter.`
        },
        ...history,
        {
            role: "user",
            content: message.trim()
        }
    ];

    // Do not save messages until the AI provider succeeds.
    const reply = await askGroq(messages);

    const save = db.prepare(`
        INSERT INTO messages (conversation_id, role, content)
        VALUES (?, ?, ?)
    `);

    db.exec("BEGIN");
    try {
        save.run(conversation.id, "user", message.trim());
        save.run(conversation.id, "assistant", reply);

        db.prepare(`
            UPDATE conversations
            SET updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(conversation.id);

        db.exec("COMMIT");
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }

    return {
        conversationId: conversation.id,
        provider: "Groq",
        model: "openai/gpt-oss-120b",
        reply
    };
}

module.exports = { generateAIResponse };
