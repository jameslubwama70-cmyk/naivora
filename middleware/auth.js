const jwt = require("jsonwebtoken");

function authenticateToken(req, res, next) {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            error: "Authentication required."
        });
    }

    const token = header.slice(7);
    const secret = process.env.JWT_SECRET;

    if (!secret) {
        return res.status(500).json({
            success: false,
            error: "Authentication is not configured."
        });
    }

    try {
        const decoded = jwt.verify(token, secret);

        if (typeof decoded.sub !== "string") {
            throw new Error("Invalid token");
        }

        req.user = { id: decoded.sub };
        next();

    } catch (error) {
        return res.status(401).json({
            success: false,
            error: "Invalid or expired login token."
        });
    }
}

module.exports = authenticateToken;
