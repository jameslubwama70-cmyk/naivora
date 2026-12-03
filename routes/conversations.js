const express = require("express");
const router = express.Router();

const db = require("../database/db");
const authenticateToken = require("../middleware/auth");

router.use(authenticateToken);

function getOwnedConversation(id, userId) {
    return db.prepare(`
        SELECT id, title, archived, created_at, updated_at
        FROM conversations
        WHERE id = ? AND user_id = ?
    `).get(id, userId);
}

// LIST AND SEARCH CONVERSATIONS


router.post("/", authenticateToken, (req, res) => {
    try {
        const title =
            typeof req.body.title === "string" &&
            req.body.title.trim()
                ? req.body.title.trim().slice(0, 100)
                : "New conversation";

        const result = db.prepare(`
            INSERT INTO conversations (user_id, title)
            VALUES (?, ?)
        `).run(req.user.id, title);

        const conversation = db.prepare(`
            SELECT id, title, created_at, updated_at
            FROM conversations
            WHERE id = ? AND user_id = ?
        `).get(result.lastInsertRowid, req.user.id);

        res.status(201).json({
            success: true,
            conversation
        });
    } catch (error) {
        console.error("Create conversation error:", error.message);

        res.status(500).json({
            success: false,
            error: "Could not create conversation."
        });
    }
});



router.get("/", (req, res) => {
    try {
        const archivedParam = req.query.archived ?? "false";

        if (!["true", "false"].includes(archivedParam)) {
            return res.status(400).json({
                success: false,
                error: "archived must be true or false."
            });
        }

        const archived = archivedParam === "true" ? 1 : 0;
        const search = typeof req.query.q === "string"
            ? req.query.q.trim().slice(0, 100)
            : "";

        const conversations = search
            ? db.prepare(`
                SELECT c.*,
                    (SELECT COUNT(*) FROM messages m
                     WHERE m.conversation_id = c.id) AS message_count
                FROM conversations c
                WHERE c.user_id = ?
                AND c.archived = ?
                AND instr(lower(c.title), lower(?)) > 0
                ORDER BY c.updated_at DESC
                LIMIT 100
            `).all(req.user.id, archived, search)
            : db.prepare(`
                SELECT c.*,
                    (SELECT COUNT(*) FROM messages m
                     WHERE m.conversation_id = c.id) AS message_count
                FROM conversations c
                WHERE c.user_id = ?
                AND c.archived = ?
                ORDER BY c.updated_at DESC
                LIMIT 100
            `).all(req.user.id, archived);

        return res.json({
            success: true,
            count: conversations.length,
            conversations
        });

    } catch (error) {
        console.error("LIST CONVERSATIONS:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to retrieve conversations."
        });
    }
});

// GET ONE CONVERSATION AND ITS MESSAGES
router.get("/:id", (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({
                success: false,
                error: "Invalid conversation ID."
            });
        }

        const conversation = getOwnedConversation(id, req.user.id);

        if (!conversation) {
            return res.status(404).json({
                success: false,
                error: "Conversation not found."
            });
        }

        const messages = db.prepare(`
            SELECT id, role, content, created_at
            FROM messages
            WHERE conversation_id = ?
            ORDER BY id DESC
            LIMIT 100
        `).all(id).reverse();

        return res.json({
            success: true,
            conversation,
            messages
        });

    } catch (error) {
        console.error("GET CONVERSATION:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to retrieve conversation."
        });
    }
});

// RENAME OR ARCHIVE
router.patch("/:id", (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({
                success: false,
                error: "Invalid conversation ID."
            });
        }

        const conversation = getOwnedConversation(id, req.user.id);

        if (!conversation) {
            return res.status(404).json({
                success: false,
                error: "Conversation not found."
            });
        }

        const { title, archived } = req.body || {};

        if (title !== undefined && archived === undefined) {
            if (
                typeof title !== "string" ||
                title.trim().length < 1 ||
                title.trim().length > 100
            ) {
                return res.status(400).json({
                    success: false,
                    error: "Title must contain 1 to 100 characters."
                });
            }

            db.prepare(`
                UPDATE conversations
                SET title = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND user_id = ?
            `).run(title.trim(), id, req.user.id);

        } else if (typeof archived === "boolean" && title === undefined) {
            db.prepare(`
                UPDATE conversations
                SET archived = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND user_id = ?
            `).run(archived ? 1 : 0, id, req.user.id);

        } else {
            return res.status(400).json({
                success: false,
                error: "Provide either a title or an archived boolean."
            });
        }

        return res.json({
            success: true,
            message: "Conversation updated successfully."
        });

    } catch (error) {
        console.error("UPDATE CONVERSATION:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to update conversation."
        });
    }
});

// DELETE CONVERSATION
router.delete("/:id", (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isSafeInteger(id) || id < 1) {
            return res.status(400).json({
                success: false,
                error: "Invalid conversation ID."
            });
        }

        const result = db.prepare(`
            DELETE FROM conversations
            WHERE id = ? AND user_id = ?
        `).run(id, req.user.id);

        if (result.changes === 0) {
            return res.status(404).json({
                success: false,
                error: "Conversation not found."
            });
        }

        return res.json({
            success: true,
            message: "Conversation deleted successfully."
        });

    } catch (error) {
        console.error("DELETE CONVERSATION:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to delete conversation."
        });
    }
});

module.exports = router;
