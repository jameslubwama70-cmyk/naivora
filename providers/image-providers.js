const API_TIMEOUT = 120000;

let cloudflareCooldownUntil = 0;
let hordeSubmissionQueue = Promise.resolve();
let lastHordeSubmissionAt = 0;

function queueHordeSubmission(task) {
  const run = hordeSubmissionQueue.then(async () => {
    const wait = Math.max(0, 1200 - (Date.now() - lastHordeSubmissionAt));
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    lastHordeSubmissionAt = Date.now();
    return task();
  });
  hordeSubmissionQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function generateCloudflare(prompt) {
  if (Date.now() < cloudflareCooldownUntil) {
    throw new Error("Cloudflare daily quota exhausted; 24-hour cooldown is active.");
  }

  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;

  if (!account || !token) {
    throw new Error("Cloudflare is not configured.");
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/black-forest-labs/flux-1-schnell`;

  let response;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ prompt, steps: 4 }),
        signal: AbortSignal.timeout(API_TIMEOUT)
      });
      break;
    } catch (error) {
      const code = error.cause?.code;

      if (attempt === 1 && code === "UND_ERR_CONNECT_TIMEOUT") {
        console.warn("Cloudflare connection timed out. Retrying once...");
        await new Promise(resolve => setTimeout(resolve, 2000));
        continue;
      }

      throw error;
    }
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    if (/"code"\s*:\s*4006|used up your daily free allocation/i.test(detail)) {
      cloudflareCooldownUntil = Date.now() + 24 * 60 * 60 * 1000;
      console.warn("Cloudflare daily quota exhausted. Pausing Cloudflare image generation for 24 hours.");
    }
    throw new Error(`Cloudflare HTTP ${response.status}: ${detail}`);
  }

  const type = response.headers.get("content-type") || "";

  if (type.startsWith("image/")) {
    return {
      buffer: Buffer.from(await response.arrayBuffer()),
      mimeType: type.split(";")[0],
      provider: "Cloudflare"
    };
  }

  const data = await response.json();
  const encoded = data.result?.image || data.image;

  if (typeof encoded !== "string") {
    throw new Error("Cloudflare returned no image.");
  }

  return {
    buffer: Buffer.from(encoded, "base64"),
    mimeType: "image/png",
    provider: "Cloudflare"
  };
}
async function generateOpenAI(prompt) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OpenAI is not configured.");

  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-flare",
      prompt,
      n: 1,
      size: "1024x1024",
      quality: process.env.OPENAI_IMAGE_QUALITY || "low"
    }),
    signal: AbortSignal.timeout(API_TIMEOUT)
  });

  if (!response.ok) {
    console.error("OPENAI IMAGE STATUS:", response.status);
    throw new Error("OpenAI image generation failed.");
  }

  const data = await response.json();
  const encoded = data.data?.[0]?.b64_json;
  if (typeof encoded !== "string") throw new Error("OpenAI returned no image.");

  return {
    buffer: Buffer.from(encoded, "base64"),
    mimeType: "image/png",
    provider: "OpenAI"
  };
}

async function generateHorde(prompt) {
  const key = process.env.AI_HORDE_API_KEY;
  if (!key) throw new Error("AI Horde is not configured.");

  const headers = {
    apikey: key,
    "Client-Agent": "NAIVORA:1.0",
    "Content-Type": "application/json"
  };

  const submitted = await queueHordeSubmission(() =>
    fetch("https://aihorde.net/api/v2/generate/async", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt,
        params: { n: 1, width: 512, height: 512, steps: 20 },
        nsfw: false,
        censor_nsfw: true
      }),
      signal: AbortSignal.timeout(30000)
    })
  );

  if (!submitted.ok) { const detail = await submitted.text(); throw new Error("AI Horde HTTP " + submitted.status + ": " + detail.slice(0, 500)); }

  const job = await submitted.json();
  if (!job.id) throw new Error("AI Horde did not return a job ID.");

  const deadline = Date.now() + 300000;

  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5000));

    const check = await fetch(
      `https://aihorde.net/api/v2/generate/check/${encodeURIComponent(job.id)}`,
      {
        headers: { apikey: key, "Client-Agent": "NAIVORA:1.0" },
        signal: AbortSignal.timeout(30000)
      }
    );

    if (!check.ok) throw new Error("AI Horde status check failed.");

    const status = await check.json();

    if (status.faulted || status.is_possible === false) {
      throw new Error("AI Horde cannot complete this generation.");
    }

    if (!status.done) continue;

    const result = await fetch(
      `https://aihorde.net/api/v2/generate/status/${encodeURIComponent(job.id)}`,
      {
        headers: { apikey: key, "Client-Agent": "NAIVORA:1.0" },
        signal: AbortSignal.timeout(30000)
      }
    );

    if (!result.ok) throw new Error("AI Horde image retrieval failed.");

    const completed = await result.json();
    const generation = completed.generations?.[0];

    if (!generation || generation.censored) {
      throw new Error("AI Horde returned no usable image.");
    }

    const encoded = generation.img;
    if (typeof encoded !== "string" || !encoded.length) {
      throw new Error("AI Horde returned no image data.");
    }

    const buffer = Buffer.from(encoded, "base64");

    if (!buffer.length || buffer.length > 20 * 1024 * 1024) {
      throw new Error("AI Horde image size is invalid.");
    }

    return {
      buffer,
      mimeType: "image/webp",
      provider: "AI Horde"
    };
  }

  throw new Error("AI Horde generation timed out.");
}

module.exports = {
  generateCloudflare,
  generateOpenAI,
  generateHorde
};
