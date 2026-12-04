const express = require("express");
const router = express.Router();

router.get("/search", async (req, res) => {
    const query = req.query.q;
    const apiKey = process.env.YOUTUBE_API_KEY;

    if (!query) {
        return res.status(400).json({ success: false, error: "Type something to search." });
    }

    if (!apiKey) {
        return res.status(500).json({ success: false, error: "Missing YOUTUBE_API_KEY on server." });
    }

    try {
        const params = new URLSearchParams({
            part: "snippet",
            type: "video",
            maxResults: "15",
            q: query,
            key: apiKey.trim()
        });

        const url = "https://googleapis.com?" + params.toString();

        const response = await fetch(url);
        const data = await response.json();

        if (!response.ok) {
            return res.status(response.status).json({
                success: false,
                error: data.error?.message || "YouTube API rejected the request."
            });
        }

        const videos = (data.items || []).map(item => ({
            videoId: item.id.videoId,
            title: item.snippet.title,
            thumbnail: item.snippet.thumbnails?.high?.url,
            channel: item.snippet.channelTitle
        }));

        res.json({ success: true, videos });
    } catch (error) {
        console.error("YouTube search error:", error.message);
        res.status(500).json({
            success: false,
            error: "Failed to connect to YouTube."
        });
    }
});

module.exports = router;
