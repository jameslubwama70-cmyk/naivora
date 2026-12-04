const express = require("express");
const https = require("https");
const router = express.Router();

router.get("/search", (req, res) => {
    const query = req.query.q;
    const apiKey = process.env.YOUTUBE_API_KEY;

    if (!query) {
        return res.status(400).json({ success: false, error: "Type something to search." });
    }

    if (!apiKey) {
        return res.status(500).json({ success: false, error: "Missing YOUTUBE_API_KEY on server." });
    }

    const params = new URLSearchParams({
        part: "snippet",
        type: "video",
        maxResults: "15",
        q: query,
        key: apiKey.trim()
    });

    const options = {
        hostname: "https://googleapis.com",
        path: "/youtube/v3/search?" + params.toString(),
        method: "GET",
        family: 4
    };

    const request = https.request(options, (response) => {
        let rawData = "";

        response.on("data", (chunk) => {
            rawData += chunk;
        });

        response.on("end", () => {
            try {
                const data = JSON.parse(rawData);

                if (response.statusCode !== 200) {
                    return res.status(response.statusCode).json({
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
            } catch (parseError) {
                res.status(500).json({
                    success: false,
                    error: "Invalid response from YouTube."
                });
            }
        });
    });

    request.on("error", (err) => {
        res.status(500).json({
            success: false,
            error: "Network error: " + (err.code || "UNKNOWN")
        });
    });

    request.end();
});

module.exports = router;
