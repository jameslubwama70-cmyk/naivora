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
        const url = `https://googleapis.com{encodeURIComponent(query)}&key=${apiKey}`;
        
        const response = await fetch(url);
        const data = await response.json();

        // Check if Google returned an API error (e.g., invalid key or quota exceeded)
        if (!response.ok) {
            console.error("YouTube API Error:", data);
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
        console.error("Server Fetch Error:", error);
        res.status(500).json({ success: false, error: error.message || "Search failed." });
    }
});

module.exports = router;
