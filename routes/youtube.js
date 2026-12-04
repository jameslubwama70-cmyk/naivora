dns.setDefaultResultOrder("ipv4first")

const dns = require("dns");
const dns = require("dns");
dns.setDefaultResultOrder("ipv4first");


const express = require("express");
const https = require("https");
const router = express.Router();

function fetchJsonIPv4(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { family: 4 }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            reject(new Error("Invalid JSON from YouTube"));
          }
        });
      })
      .on("error", reject);
  });
}

router.get("/search", async (req, res) => {
  const query = (req.query.q || "").trim();
  const apiKey = (process.env.YOUTUBE_API_KEY || "").trim();

  if (!query) {
    return res.status(400).json({ success: false, error: "Type something to search." });
  }
  if (!apiKey) {
    return res.status(500).json({ success: false, error: "Missing YOUTUBE_API_KEY." });
  }

  try {
    const url = `https://googleapis.com{encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
    const { status, data } = await fetchJsonIPv4(url);

    if (status < 200 || status >= 300) {
      return res.status(status).json({
        success: false,
        error: data.error?.message || "YouTube API error"
      });
    }

    const videos = (data.items || []).map((item) => ({
      videoId: item.id.videoId,
      title: item.snippet.title,
      thumbnail: item.snippet.thumbnails?.high?.url,
      channel: item.snippet.channelTitle
    }));

    res.json({ success: true, videos });
  } catch (err) {
    console.error("YouTube HTTPS error:", err);
    res.status(500).json({
      success: false,
      error: err.code || err.message || "YouTube request failed"
    });
  }
});

module.exports = router;
