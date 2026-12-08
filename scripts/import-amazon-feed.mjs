import { readFile } from "node:fs/promises";
import { findExistingProductByAsin } from "./amazon-product-identity.mjs";

const required = ["asin","name","price","image_url","category","description","amazon_url","checked_at"];
const file = process.env.FEED_FILE || "data/amazon-product-feed.csv";
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY repository secret.");
if (!/^https:\/\/[a-z0-9.-]+\.supabase\.co$/i.test(supabaseUrl)) throw new Error("SUPABASE_URL is invalid.");

function parseCsv(text) {
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); if (row.some(v => v.trim())) rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (quoted) throw new Error("CSV contains an unfinished quoted field.");
  row.push(cell.replace(/\r$/, "")); if (row.some(v => v.trim())) rows.push(row);
  const headers = (rows.shift() || []).map(v => v.trim());
  for (const key of required) if (!headers.includes(key)) throw new Error("CSV missing required column: " + key);
  return rows.map(values => Object.fromEntries(headers.map((h, i) => [h, (values[i] || "").trim()])));
}

const csv = await readFile(file, "utf8");
const records = parseCsv(csv);
const base = supabaseUrl.replace(/\/$/, "") + "/rest/v1";
// Supabase sb_secret_* keys are opaque API keys, not JWTs. Send them only via apikey.
const headers = { apikey: serviceKey, "Content-Type": "application/json" };
const counters = { rows: records.length, inserted: 0, updated: 0, skipped: 0, errors: 0 };
const now = Date.now();
const startedAt = new Date().toISOString();

async function request(path, options = {}) {
  const response = await fetch(base + path, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const body = await response.text();
  if (!response.ok) throw new Error("Supabase " + response.status + ": " + body.slice(0, 300));
  return body ? JSON.parse(body) : null;
}

const runRows = await request("/affiliate_sync_runs", {
  method: "POST",
  headers: { Prefer: "return=representation" },
  body: JSON.stringify({ source: "amazon", status: "running", started_at: startedAt, products_seen: records.length })
});
const runId = runRows?.[0]?.id;
if (!runId) throw new Error("Could not create Amazon sync run record.");

try {
  // An empty verified feed is a normal no-op until Amazon API access is available.
  // Keep the run green while clearly recording that zero products were imported.
  if (records.length === 0) {
    await request("/affiliate_sync_runs?id=eq." + encodeURIComponent(runId), {
      method: "PATCH", headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: "success", finished_at: new Date().toISOString(),
        products_seen: 0, products_added: 0, products_updated: 0,
        error_message: "No verified Amazon feed rows yet; no products were imported."
      })
    });
    console.log("NO-OP: feed is empty; Supabase connection and sync logging succeeded.");
  } else {
  // Load the existing identity fields once. Legacy Amazon rows may have no external_product_id,
  // so direct Amazon India product URLs are also checked for ASIN collisions.
  const existingProducts = await request("/products?select=id,source,external_product_id,product_url,amazon_affiliate_link&limit=1000");

  for (const r of records) {
    try {
      const asin = (r.asin || "").toUpperCase();
      const price = Number(r.price);
      const checkedAt = Date.parse(r.checked_at);
      let amazon;
      try { amazon = new URL(r.amazon_url); } catch { throw new Error("Invalid Amazon URL"); }
      if (!/^[A-Z0-9]{10}$/.test(asin)) throw new Error("Invalid ASIN");
      if (!r.name || !r.category || !r.description || !Number.isFinite(price) || price <= 0) throw new Error("Missing name/category/description or invalid price");
      if (amazon.protocol !== "https:" || !["amazon.in","www.amazon.in"].includes(amazon.hostname) || !new RegExp("^/(?:dp|gp/product)/" + asin + "(?:/|$)", "i").test(amazon.pathname)) throw new Error("Amazon URL must be a direct amazon.in product URL matching the ASIN");
      if (!r.image_url || !/^https:\/\//i.test(r.image_url)) throw new Error("Image URL must be HTTPS");
      if (!Number.isFinite(checkedAt) || checkedAt > now + 5 * 60_000 || now - checkedAt > 24 * 60 * 60_000) throw new Error("Price check is older than 24 hours");
      amazon.searchParams.set("tag", "smartdealin02-21");

      const duplicate = findExistingProductByAsin(existingProducts, asin);
      const payload = {
        product_name: r.name.slice(0,180), product_price: price,
        product_image_url: r.image_url, image_urls: [r.image_url],
        amazon_affiliate_link: amazon.href,
        category: r.category.slice(0,60), description: r.description.slice(0,1200),
        source: "amazon", external_product_id: asin,
        product_url: "https://www.amazon.in/dp/" + asin, currency: "INR",
        price_checked_at: new Date(checkedAt).toISOString(),
        last_synced_at: new Date().toISOString()
      };

      if (duplicate) {
        if (duplicate.source !== "amazon") {
          counters.skipped++;
          console.log("SKIP existing non-Amazon record", asin);
          continue;
        }
        await request("/products?id=eq." + encodeURIComponent(duplicate.id), {
          method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(payload)
        });
        counters.updated++;
        console.log("UPDATED", asin, r.name);
      } else {
        const insertedRows = await request("/products", {
          method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload)
        });
        if (insertedRows?.[0]) existingProducts.push(insertedRows[0]);
        counters.inserted++;
        console.log("IMPORTED", asin, r.name);
      }
    } catch (error) {
      counters.errors++;
      console.error("ROW ERROR", r.asin || "(no ASIN)", error.message);
    }
  }

  const status = counters.errors ? (counters.inserted + counters.updated > 0 ? "partial" : "failed") : "success";
  await request("/affiliate_sync_runs?id=eq." + encodeURIComponent(runId), {
    method: "PATCH", headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      status, finished_at: new Date().toISOString(),
      products_seen: counters.rows, products_added: counters.inserted,
      products_updated: counters.updated,
      error_message: counters.errors ? counters.errors + " row(s) failed validation or import; inspect workflow logs." : null
    })
  });
  console.log("IMPORT SUMMARY", JSON.stringify(counters));
  if (counters.errors) process.exitCode = 1;
  }
} catch (error) {
  await request("/affiliate_sync_runs?id=eq." + encodeURIComponent(runId), {
    method: "PATCH", headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ status: "failed", finished_at: new Date().toISOString(), error_message: error.message.slice(0,1000) })
  });
  throw error;
}
