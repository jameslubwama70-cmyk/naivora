const express = require("express");
const dns = require("dns");
const router = express.Router();

// Force IPv4 so Render doesn't fail trying to reach Google over IPv6
dns.setDefaultResultOrder("ipv4first");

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
        const url = `https://googleapis.com{encodeURIComponent(query)}&key=${apiKey.trim()}`;
        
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
        res.status(500).json({ 
            success: false, 
            error: error.cause?.message || error.message 
        });
    }
});

module.exports = router;
