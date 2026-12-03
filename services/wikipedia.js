async function getWikipediaReference(message) {
  const question = String(message || "").trim();

  if (question.length < 12 || question.length > 20000) return null;

  if (/^(hi|hello|hey|good morning|good evening|thanks|thank you)\b/i.test(question)) {
    return null;
  }

  if (/\b(write code|debug|fix this code|program this|build an app|translate this|rewrite this|write a story|write a poem)\b/i.test(question)) {
    return null;
  }

  const looksInformational =
    /^(what|who|where|when|why|how|which|explain|describe|tell me about|define|compare)\b/i.test(question) ||
    question.includes("?");

  if (!looksInformational) return null;

  try {
    const headers = {
      "User-Agent": "NAIVORA/1.0 (Wikipedia knowledge retrieval)",
      "Accept": "application/json"
    };

    const searchParams = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: question.slice(0, 300),
      srlimit: "1",
      format: "json",
      formatversion: "2"
    });

    const searchResponse = await fetch(
      "https://en.wikipedia.org/w/api.php?" + searchParams,
      { headers, signal: AbortSignal.timeout(8000) }
    );

    if (!searchResponse.ok) return null;

    const searchData = await searchResponse.json();
    const title = searchData.query?.search?.[0]?.title;

    if (!title) return null;

    const pageParams = new URLSearchParams({
      action: "query",
      prop: "extracts|info",
      explaintext: "1",
      exchars: "5000",
      inprop: "url",
      titles: title,
      format: "json",
      formatversion: "2"
    });

    const pageResponse = await fetch(
      "https://en.wikipedia.org/w/api.php?" + pageParams,
      { headers, signal: AbortSignal.timeout(8000) }
    );

    if (!pageResponse.ok) return null;

    const pageData = await pageResponse.json();
    const page = pageData.query?.pages?.[0];

    if (!page || page.missing || !page.extract) return null;

    return {
      title: page.title,
      extract: page.extract.slice(0, 5000),
      url: page.fullurl || "https://en.wikipedia.org/wiki/" + encodeURIComponent(page.title.replace(/ /g, "_"))
    };
  } catch (error) {
    console.warn("[WIKIPEDIA] Lookup unavailable:", error.message);
    return null;
  }
}

module.exports = { getWikipediaReference };
