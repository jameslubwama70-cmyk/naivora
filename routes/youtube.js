const express = require("express");
const router = express.Router();

router.get("/search", async (req, res) => {
    const query = req.query.q;
    const apiKey = process.env.YOUTUBE_API_KEY;

    if (!apiKey) {
        return res.status(500).json({ success: false, error: "YOUTUBE_API_KEY is missing in Render." });
    }

    if (!query) {
        return res.status(400).json({ success: false, error: "Type something to search." });
    }

    try {
        const url = `https://googleapis.com{encodeURIComponent(query)}&key=${apiKey}`;
        const response = await fetch(url);
        const data = await response.json();

        if (!response.ok) {
            return res.status(response.status).json({
                success: false,
                error: data.error?.message || "YouTube API rejected the request."
            });
        }

        const videos = (data.items || [])
            .filter(item => item.id && item.id.videoId)
            .map(item => ({
                videoId: item.id.videoId,
                title: item.snippet.title,
                thumbnail: item.snippet.thumbnails?.high?.url,
                channel: item.snippet.channelTitle
            }));

        res.json({ success: true, videos });
    } catch (error) {

          } catch (error) {
    console.error("YouTube fetch error:", error.cause || error);
    res.status(500).json({
      success: false,
      error: error.cause?.message || error.message || "fetch failed"
    });
  }

        res.status(500).json({ success: false, error: error.message || "Search failed." });
    }
});

module.exports = router;
