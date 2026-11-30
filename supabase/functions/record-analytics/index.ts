import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const SITE_ORIGIN = "https://smartdeal-india-six.vercel.app";
const MAX_BODY_BYTES = 4096;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();

function responseHeaders(origin, extra = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
  if (origin === SITE_ORIGIN) {
    headers.set("Access-Control-Allow-Origin", SITE_ORIGIN);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "authorization, x-client-info, apikey, content-type");
    headers.set("Access-Control-Max-Age", "600");
  }
  for (const [name, value] of Object.entries(extra)) headers.set(name, String(value));
  return headers;
}

function jsonResponse(body, status, origin, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(origin, extra),
  });
}

function clientIp(req) {
  const forwarded = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const candidates = [
    req.headers.get("cf-connecting-ip"),
    req.headers.get("x-real-ip"),
    forwarded || null,
  ];
  return candidates.find((value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 64 &&
    !/[\s,]/.test(value)
  ) || null;
}

async function hmacFingerprint(key, value) {
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(value)),
  );
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function allowedRetailerUrl(value, retailer) {
  if (typeof value !== "string" || !value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    const domains = retailer === "amazon"
      ? ["amazon.in", "amazon.co.in", "link.amazon", "amzn.in", "amzn.to"]
      : retailer === "flipkart"
      ? ["flipkart.com"]
      : [];
    return domains.some((domain) => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") {
    if (origin !== SITE_ORIGIN) return new Response(null, { status: 403, headers: { "Vary": "Origin" } });
    return new Response(null, { status: 204, headers: responseHeaders(origin) });
  }
  if (origin !== SITE_ORIGIN) {
    return jsonResponse({ ok: false, error: "Origin not allowed." }, 403, null);
  }
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "POST required." }, 405, origin, { Allow: "POST, OPTIONS" });
  }
  if (!(req.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return jsonResponse({ ok: false, error: "JSON content type required." }, 415, origin);
  }

  const declaredLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: "Request is too large." }, 413, origin);
  }

  let body;
  try {
    const raw = await req.text();
    if (encoder.encode(raw).byteLength > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: "Request is too large." }, 413, origin);
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ ok: false, error: "Invalid request body." }, 400, origin);
    }
    body = parsed;
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400, origin);
  }

  const event = body.event;
  const visitorId = body.visitor_id;
  if (!["page_view", "affiliate_click"].includes(event) || typeof visitorId !== "string" || !UUID_RE.test(visitorId)) {
    return jsonResponse({ ok: false, error: "Invalid analytics event." }, 400, origin);
  }

  let page;
  try {
    page = new URL(String(body.page_url || ""));
  } catch {
    return jsonResponse({ ok: false, error: "Invalid page URL." }, 400, origin);
  }
  if (page.origin !== SITE_ORIGIN || page.username || page.password) {
    return jsonResponse({ ok: false, error: "Page URL is not allowed." }, 400, origin);
  }
  const pageUrl = SITE_ORIGIN + page.pathname.slice(0, 1024);
  let referrer = null;
  if (typeof body.referrer === "string" && body.referrer.length <= 2048) {
    try { referrer = new URL(body.referrer).origin.slice(0, 256); } catch { /* omit malformed referrer */ }
  }

  let retailer = null;
  let productId = null;
  if (event === "affiliate_click") {
    retailer = body.retailer;
    productId = body.product_id;
    if (!["amazon", "flipkart"].includes(retailer) || typeof productId !== "string" || !UUID_RE.test(productId)) {
      return jsonResponse({ ok: false, error: "Invalid retailer click." }, 400, origin);
    }
  }

  const ip = clientIp(req);
  if (!ip) return jsonResponse({ ok: false, error: "Request could not be verified." }, 503, origin);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    return jsonResponse({ ok: false, error: "Server configuration is incomplete." }, 503, origin);
  }

  try {
    const supabase = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const hmacKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(serviceKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );

    const ipFingerprint = await hmacFingerprint(hmacKey, "analytics:ip:" + ip);
    const visitorFingerprint = await hmacFingerprint(hmacKey, "analytics:visitor:" + visitorId);
    const ipLimit = event === "page_view" ? 60 : 20;
    const visitorLimit = event === "page_view" ? 20 : 10;

    const { data: ipAllowed, error: ipError } = await supabase.rpc("consume_follow_rate_limit", {
      p_fingerprint: ipFingerprint,
      p_limit: ipLimit,
      p_window_seconds: 60,
    });
    if (ipError) throw ipError;
    if (ipAllowed !== true) {
      return jsonResponse({ ok: false, error: "Too many analytics requests. Please retry shortly." }, 429, origin, { "Retry-After": "60" });
    }

    const { data: visitorAllowed, error: visitorError } = await supabase.rpc("consume_follow_rate_limit", {
      p_fingerprint: visitorFingerprint,
      p_limit: visitorLimit,
      p_window_seconds: 60,
    });
    if (visitorError) throw visitorError;
    if (visitorAllowed !== true) {
      return jsonResponse({ ok: false, error: "Visitor analytics limit reached. Please retry shortly." }, 429, origin, { "Retry-After": "60" });
    }

    const userAgent = (req.headers.get("user-agent") || "").slice(0, 512) || null;
    if (event === "page_view") {
      const { error } = await supabase.from("site_visits").insert({
        visitor_id: visitorId,
        page_url: pageUrl,
        referrer,
        user_agent: userAgent,
      });
      if (error) throw error;
    } else {
      const { data: product, error: productError } = await supabase
        .from("products")
        .select("is_active, amazon_affiliate_link, flipkart_affiliate_link")
        .eq("id", productId)
        .maybeSingle();
      if (productError) throw productError;
      if (!product || product.is_active !== true) {
        return jsonResponse({ ok: false, error: "Product is not available." }, 404, origin);
      }
      const destination = retailer === "amazon" ? product.amazon_affiliate_link : product.flipkart_affiliate_link;
      if (!allowedRetailerUrl(destination, retailer)) {
        return jsonResponse({ ok: false, error: "Retailer link is not available." }, 409, origin);
      }
      const { error } = await supabase.from("affiliate_clicks").insert({
        product_id: productId,
        retailer,
        page_url: pageUrl,
        referrer,
        user_agent: userAgent,
      });
      if (error) throw error;
    }

    return jsonResponse({ ok: true }, 202, origin);
  } catch (_error) {
    console.error("record-analytics request failed");
    return jsonResponse({ ok: false, error: "Analytics could not be saved." }, 500, origin);
  }
});
