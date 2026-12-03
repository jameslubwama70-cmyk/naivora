const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;
const MAX_RESULTS = 24;

function clean(value, max = 250) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function httpsUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

async function getJSON(url, timeout = 9000) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "NAIVORA/1.0 (educational image retrieval)",
      "Accept": "application/json"
    },
    signal: AbortSignal.timeout(timeout)
  });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

function makeImage(item) {
  const thumbUrl = httpsUrl(item.thumbUrl);
  const descriptionUrl = httpsUrl(item.descriptionUrl);
  if (!thumbUrl || !descriptionUrl) return null;

  return {
    title: clean(item.title || "Educational image"),
    thumbUrl,
    descriptionUrl,
    artist: clean(item.artist),
    license: clean(item.license),
    credit: clean(item.credit),
    provider: clean(item.provider)
  };
}

async function searchCommons(query) {
  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: query + " filetype:bitmap",
    gsrnamespace: "6",
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url|extmetadata|mime",
    iiurlwidth: "1200",
    format: "json",
    formatversion: "2"
  });
  const data = await getJSON("https://commons.wikimedia.org/w/api.php?" + params);
  return (data.query?.pages || []).map(page => {
    const info = page.imageinfo?.[0];
    const meta = info?.extmetadata || {};
    if (!["image/jpeg", "image/png", "image/webp"].includes(info?.mime)) return null;
    return makeImage({
      title: page.title,
      thumbUrl: info.thumburl,
      descriptionUrl: info.descriptionurl,
      artist: clean(meta.Artist?.value),
      license: clean(meta.LicenseShortName?.value || meta.UsageTerms?.value),
      credit: clean(meta.Credit?.value),
      provider: "Wikimedia Commons"
    });
  }).filter(Boolean);
}

async function searchOpenverse(query) {
  const params = new URLSearchParams({
    q: query,
    license_type: "commercial",
    page_size: "8"
  });
  const data = await getJSON("https://api.openverse.org/v1/images/?" + params);
  const allowed = new Set(["cc0", "pdm", "by", "by-sa"]);
  return (data.results || []).map(item => {
    const license = String(item.license || "").toLowerCase();
    if (!allowed.has(license)) return null;
    return makeImage({
      title: item.title,
      thumbUrl: item.thumbnail || item.url,
      descriptionUrl: item.foreign_landing_url || item.detail_url,
      artist: item.creator,
      license: "CC " + license.toUpperCase() + (item.license_version ? " " + item.license_version : ""),
      credit: item.attribution || item.creator,
      provider: "Openverse"
    });
  }).filter(Boolean);
}

async function searchCleveland(query) {
  const params = new URLSearchParams({
    q: query,
    cc0: "",
    has_image: "1",
    limit: "8"
  });
  const data = await getJSON("https://openaccess-api.clevelandart.org/api/artworks/?" + params);
  return (data.data || []).map(item => {
    if (String(item.share_license_status || "").toUpperCase() !== "CC0") return null;
    const image = item.images?.web?.url || item.images?.print?.url;
    return makeImage({
      title: item.title,
      thumbUrl: image,
      descriptionUrl: "https://www.clevelandart.org/art/" + encodeURIComponent(item.accession_number || item.id),
      artist: (item.creators || []).map(x => x.description || x.name).filter(Boolean).join(", "),
      license: "CC0",
      credit: "The Cleveland Museum of Art",
      provider: "Cleveland Museum of Art"
    });
  }).filter(Boolean);
}

async function searchArtInstitute(query) {
  const params = new URLSearchParams({
    "query[term][is_public_domain]": "true",
    q: query,
    limit: "8",
    fields: "id,title,image_id,is_public_domain,artist_title"
  });
  const data = await getJSON("https://api.artic.edu/api/v1/artworks/search?" + params);
  return (data.data || []).map(item => {
    if (item.is_public_domain !== true || !item.image_id) return null;
    return makeImage({
      title: item.title,
      thumbUrl: "https://www.artic.edu/iiif/2/" + encodeURIComponent(item.image_id) + "/full/843,/0/default.jpg",
      descriptionUrl: "https://www.artic.edu/artworks/" + item.id,
      artist: item.artist_title,
      license: "Public domain",
      credit: "Art Institute of Chicago",
      provider: "Art Institute of Chicago"
    });
  }).filter(Boolean);
}

async function searchWellcome(query) {
  const params = new URLSearchParams({ query, pageSize: "8" });
  const data = await getJSON("https://api.wellcomecollection.org/catalogue/v2/images?" + params);
  return (data.results || []).map(item => {
    const location = (item.locations || []).find(x => x.locationType?.id === "iiif-image") || item.thumbnail;
    const infoUrl = location?.url || "";
    const match = infoUrl.match(/^https:\/\/iiif\.wellcomecollection\.org\/image\/([^/]+)\/info\.json$/);
    const license = location?.license || item.thumbnail?.license;
    if (!match || !["pdm", "cc0"].includes(String(license?.id || "").toLowerCase())) return null;
    const workId = item.source?.id;
    if (!workId) return null;
    return makeImage({
      title: item.source?.title || "Wellcome Collection image",
      thumbUrl: "https://iiif.wellcomecollection.org/image/" + match[1] + "/full/800,/0/default.jpg",
      descriptionUrl: "https://wellcomecollection.org/works/" + encodeURIComponent(workId),
      license: license.label || "Public Domain Mark",
      credit: location.credit || "Wellcome Collection",
      provider: "Wellcome Collection"
    });
  }).filter(Boolean);
}

async function searchNASA(query) {
  const params = new URLSearchParams({
    q: query,
    media_type: "image",
    page_size: "8"
  });
  const data = await getJSON("https://images-api.nasa.gov/search?" + params);
  return (data.collection?.items || []).map(item => {
    const info = item.data?.[0] || {};
    const preview = (item.links || []).find(x => x.rel === "preview" && x.render === "image");
    if (!preview?.href) return null;
    return makeImage({
      title: info.title,
      thumbUrl: preview.href,
      descriptionUrl: item.href,
      artist: info.secondary_creator || info.center,
      license: "NASA media usage terms",
      credit: info.center || "NASA",
      provider: "NASA Image and Video Library"
    });
  }).filter(Boolean);
}

async function searchWikipediaImages(topic) {
  const query = String(topic || "").trim().slice(0, 250);
  if (query.length < 2) return [];

  const key = query.toLowerCase();
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.images;

  const providers = [
    ["Wikimedia Commons", searchCommons],
    ["Openverse", searchOpenverse],
    ["Cleveland Museum", searchCleveland],
    ["Art Institute", searchArtInstitute],
    ["Wellcome Collection", searchWellcome],
    ["NASA", searchNASA]
  ];

  const results = await Promise.allSettled(
    providers.map(async ([name, search]) => {
      try {
        return await search(query);
      } catch (error) {
        console.warn("[IMAGE SEARCH] " + name + " unavailable:", error.message);
        return [];
      }
    })
  );

  const pools = results.map(result =>
    result.status === "fulfilled" ? result.value : []
  );
  const seen = new Set();
  const images = [];
  let index = 0;
  let added = true;

  while (images.length < MAX_RESULTS && added) {
    added = false;
    for (const pool of pools) {
      while (index < pool.length) {
        const image = pool[index++];
        if (!image?.thumbUrl || seen.has(image.thumbUrl)) continue;
        seen.add(image.thumbUrl);
        images.push(image);
        added = true;
        break;
      }
      if (images.length >= MAX_RESULTS) break;
    }
    index = 0;
  }

  cache.set(key, { images, expires: Date.now() + CACHE_TTL });
  if (cache.size > 100) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }

  console.log("[IMAGE SEARCH] Found", images.length, "images for:", query);
  return images;
}

module.exports = { searchWikipediaImages };
