const express = require("express");
const router = express.Router();

const authenticateToken = require("../middleware/auth");
const { generateAIResponse } = require("../services/ai");

router.use(authenticateToken);

router.post("/", async (req, res) => {
    try {
        const { message, conversationId } = req.body || {};

        if (typeof message !== "string" || !message.trim()) {
            return res.status(400).json({
                success: false,
                error: "Please provide a valid message."
            });
        }

        if (message.length > 20000) {
            return res.status(413).json({
                success: false,
                error: "Message is too long."
            });
        }

        const result = await generateAIResponse(
            message.trim(),
            req.user.id,
            conversationId ?? null
        );

        return res.json({
            success: true,
            conversationId: result.conversationId,
            provider: result.provider,
            model: result.model,
            reply: result.reply
        });

    } catch (error) {
        console.error("NAIVORA AI ERROR:", error.message);

        if (
            error.message === "Conversation not found" ||
            error.message === "Invalid conversation ID"
        ) {
            return res.status(404).json({
                success: false,
                error: error.message
            });
        }

        return res.status(503).json({
            success: false,
            error: "AI generation is currently unavailable. Your account and chat history remain available."
        });
    }
});

module.exports = router;
