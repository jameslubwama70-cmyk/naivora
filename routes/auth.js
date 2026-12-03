const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("../database/db");
const authenticateToken = require("../middleware/auth");

const router = express.Router();

function createToken(userId) {
    const secret = process.env.JWT_SECRET;

    if (!secret || secret.length < 32) {
        throw new Error("JWT_SECRET is missing or too short.");
    }

    return jwt.sign(
        { sub: userId },
        secret,
        { expiresIn: "30d", issuer: "naivora" }
    );
}

// REGISTER
router.post("/register", async (req, res) => {
    try {
        const { displayName, email, password } = req.body || {};

        if (
            typeof displayName !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string"
        ) {
            return res.status(400).json({
                success: false,
                error: "Name, email and password are required."
            });
        }

        const name = displayName.trim();
        const normalizedEmail = email.trim().toLowerCase();

        if (name.length < 2 || name.length > 40) {
            return res.status(400).json({
                success: false,
                error: "Name must be between 2 and 40 characters."
            });
        }

        if (
            normalizedEmail.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
        ) {
            return res.status(400).json({
                success: false,
                error: "Please provide a valid email address."
            });
        }

        if (password.length < 8 || password.length > 128) {
            return res.status(400).json({
                success: false,
                error: "Password must be 8 to 128 characters."
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const userId = crypto.randomUUID();

        try {
            db.prepare(`
                INSERT INTO users (id, display_name, email, password_hash)
                VALUES (?, ?, ?, ?)
            `).run(userId, name, normalizedEmail, passwordHash);

        } catch (error) {
            if (error.message.includes("UNIQUE constraint failed")) {
                return res.status(409).json({
                    success: false,
                    error: "An account with this email already exists."
                });
            }
            throw error;
        }

        const token = createToken(userId);

        return res.status(201).json({
            success: true,
            message: "Account created successfully.",
            token,
            user: {
                id: userId,
                displayName: name,
                email: normalizedEmail
            }
        });

    } catch (error) {
        console.error("REGISTER ERROR:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to create account right now."
        });
    }
});

// LOGIN
router.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body || {};

        if (
            typeof email !== "string" ||
            typeof password !== "string"
        ) {
            return res.status(400).json({
                success: false,
                error: "Email and password are required."
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const user = db.prepare(`
            SELECT id, display_name, email, password_hash
            FROM users
            WHERE email = ?
        `).get(normalizedEmail);

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
            return res.status(401).json({
                success: false,
                error: "Incorrect email or password."
            });
        }

        const token = createToken(user.id);

        return res.json({
            success: true,
            message: "Login successful.",
            token,
            user: {
                id: user.id,
                displayName: user.display_name,
                email: user.email
            }
        });

    } catch (error) {
        console.error("LOGIN ERROR:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to log in right now."
        });
    }
});

// CURRENT USER PROFILE
router.get("/me", authenticateToken, (req, res) => {
    try {
        const user = db.prepare(`
            SELECT id, display_name, email, created_at
            FROM users
            WHERE id = ?
        `).get(req.user.id);

        if (!user) {
            return res.status(404).json({
                success: false,
                error: "Account not found."
            });
        }

        return res.json({
            success: true,
            user: {
                id: user.id,
                displayName: user.display_name,
                email: user.email,
                createdAt: user.created_at
            }
        });

    } catch (error) {
        console.error("PROFILE ERROR:", error.message);
        return res.status(500).json({
            success: false,
            error: "Unable to retrieve profile."
        });
    }
});


// GUEST SESSION
router.post("/guest", (req, res) => {
    try {
        const guestId = "guest:" + crypto.randomUUID();
        const token = createToken(guestId);
        return res.json({ success: true, token });
    } catch (error) {
        return res.status(500).json({
            success: false,
            error: "Unable to create guest session."
        });
    }
});

module.exports = router;
