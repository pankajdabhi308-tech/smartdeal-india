import { writeFile } from "node:fs/promises";

const clientId = process.env.AMAZON_CREATORS_CLIENT_ID;
const clientSecret = process.env.AMAZON_CREATORS_CLIENT_SECRET;
const credentialVersion = process.env.AMAZON_CREATORS_CREDENTIAL_VERSION || "3.2";
const partnerTag = "smartdealin02-21";
const marketplace = "www.amazon.in";
const outputFile = process.env.FEED_FILE || "data/amazon-product-feed.csv";
const maxProducts = 100;

if (!clientId || !clientSecret) {
  throw new Error("Missing AMAZON_CREATORS_CLIENT_ID or AMAZON_CREATORS_CLIENT_SECRET.");
}

const tokenEndpoints = {
  "3.1": "https://api.amazon.com/auth/o2/token",
  "3.2": "https://api.amazon.co.uk/auth/o2/token",
  "3.3": "https://api.amazon.co.jp/auth/o2/token"
};
const tokenEndpoint = tokenEndpoints[credentialVersion];
if (!tokenEndpoint) throw new Error("Unsupported Amazon Creators API credential version: " + credentialVersion);

async function fetchJson(url, options, label) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, options);
      const body = await response.text();
      if (response.ok) return body ? JSON.parse(body) : {};
      const retryable = response.status === 429 || response.status >= 500;
      const error = new Error(label + " failed (" + response.status + "): " + body.slice(0, 500));
      if (!retryable || attempt === 3) throw error;
      lastError = error;
    } catch (error) {
      lastError = error;
      if (attempt === 3 || !/fetch failed|network|429|5\d\d/i.test(error.message)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  throw lastError;
}

const token = await fetchJson(tokenEndpoint, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
    scope: "creatorsapi::default"
  })
}, "Amazon Creators API token request");

if (!token.access_token) throw new Error("Amazon Creators API did not return an access token.");

const resources = [
  "images.primary.large",
  "images.primary.medium",
  "images.primary.small",
  "itemInfo.title",
  "itemInfo.features",
  "itemInfo.technicalInfo",
  "itemInfo.productInfo",
  "offersV2.listings.price",
  "offersV2.listings.availability",
  "offersV2.listings.condition"
];

const searches = [
  "Android 5G smartphone",
  "Samsung Galaxy smartphone",
  "Motorola 5G smartphone",
  "Redmi 5G smartphone",
  "realme 5G smartphone",
  "Vivo 5G smartphone",
  "OPPO 5G smartphone",
  "OnePlus 5G smartphone",
  "iQOO 5G smartphone",
  "Lava Android smartphone",
  "budget Android mobile phone"
];

const found = new Map();

function firstText(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(firstText).filter(Boolean).join(" ");
  if (Array.isArray(value.displayValues)) return value.displayValues.map(String).join(" ");
  if (value.displayValue) return String(value.displayValue);
  return "";
}

function productDescription(item) {
  const parts = [
    firstText(item.itemInfo?.features),
    firstText(item.itemInfo?.technicalInfo),
    firstText(item.itemInfo?.productInfo)
  ].filter(Boolean);
  return [...new Set(parts)].join(" | ").slice(0, 1200);
}

function chooseListing(item) {
  const listings = item.offersV2?.listings || [];
  return listings.find(x => x.condition?.value === "New" && x.availability?.type === "IN_STOCK" && x.price?.money?.currency === "INR" && Number(x.price.money.amount) > 0)
    || listings.find(x => x.condition?.value === "New" && x.price?.money?.currency === "INR" && Number(x.price.money.amount) > 0)
    || null;
}

function chooseImage(item) {
  const images = item.images?.primary || {};
  return images.large?.url || images.medium?.url || images.small?.url || "";
}

async function searchItems(keywords, itemPage) {
  const payload = {
    partnerTag,
    marketplace,
    searchIndex: "Electronics",
    keywords,
    availability: "Available",
    condition: "New",
    itemCount: 10,
    itemPage,
    currencyOfPreference: "INR",
    resources
  };
  return fetchJson("https://creatorsapi.amazon/catalog/v1/searchItems", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token.access_token,
      "Content-Type": "application/json",
      "x-marketplace": marketplace
    },
    body: JSON.stringify(payload)
  }, "Amazon SearchItems (" + keywords + ", page " + itemPage + ")");
}

for (const keywords of searches) {
  for (let page = 1; page <= 3 && found.size < maxProducts; page++) {
    const response = await searchItems(keywords, page);
    const items = response.searchResult?.items || [];
    for (const item of items) {
      const asin = String(item.asin || "").toUpperCase();
      const title = firstText(item.itemInfo?.title);
      const listing = chooseListing(item);
      const imageUrl = chooseImage(item);
      const description = productDescription(item);
      if (!/^[A-Z0-9]{10}$/.test(asin) || !/\b(phone|smartphone|mobile)\b/i.test(title)) continue;
      if (!listing || !imageUrl.startsWith("https://") || !description) continue;
      const price = Number(listing.price.money.amount);
      if (!Number.isFinite(price) || price <= 0) continue;

      let detailUrl = item.detailPageURL || ("https://www.amazon.in/dp/" + asin);
      try {
        const parsed = new URL(detailUrl);
        if (!["amazon.in", "www.amazon.in"].includes(parsed.hostname) || !new RegExp("^/(?:dp|gp/product)/" + asin + "(?:/|$)", "i").test(parsed.pathname)) {
          detailUrl = "https://www.amazon.in/dp/" + asin;
        }
        const finalUrl = new URL(detailUrl);
        finalUrl.searchParams.set("tag", partnerTag);
        detailUrl = finalUrl.href;
      } catch {
        detailUrl = "https://www.amazon.in/dp/" + asin + "?tag=" + partnerTag;
      }

      if (!found.has(asin)) {
        found.set(asin, {
          asin,
          name: title,
          price: String(price),
          image_url: imageUrl,
          category: "Mobiles",
          description,
          amazon_url: detailUrl,
          checked_at: new Date().toISOString(),
          source_url: "Amazon Creators API"
        });
      }
      if (found.size >= maxProducts) break;
    }
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  if (found.size >= maxProducts) break;
}

const headers = ["asin", "name", "price", "image_url", "category", "description", "amazon_url", "checked_at", "source_url"];
const escapeCsv = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
const csv = [
  headers.join(","),
  ...[...found.values()].map(row => headers.map(key => escapeCsv(row[key])).join(","))
].join("\n") + "\n";

await writeFile(outputFile, csv, "utf8");
console.log("AMAZON CREATORS API FEED", JSON.stringify({
  productsFound: found.size,
  target: maxProducts,
  outputFile,
  marketplace,
  partnerTag
}));
if (found.size === 0) {
  console.log("No products met all requirements (ASIN, mobile title, official image, current INR offer and product details). Empty feed will safely import as a no-op.");
}
