const express = require("express");
const router = express.Router();

router.get("/search", async (req, res) => {
    const query = req.query.q;
    const apiKey = process.env.YOUTUBE_API_KEY;

    if (!query) {
        return res.status(400).json({ success: false, error: "Type something to search." });
    }

    try {
        const url = `https://googleapis.com{encodeURIComponent(query)}&key=${apiKey}`;
        const response = await fetch(url);
        const data = await response.json();

        const videos = (data.items || []).map(item => ({
            videoId: item.id.videoId,
            title: item.snippet.title,
            thumbnail: item.snippet.thumbnails?.high?.url,
            channel: item.snippet.channelTitle
        }));

        res.json({ success: true, videos });
    } catch (error) {
        res.status(500).json({ success: false, error: "Search failed." });
    }
});

module.exports = router;
