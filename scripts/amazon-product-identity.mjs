export function normalizeAsin(value) {
  const asin = String(value || "").trim().toUpperCase();
  return /^[A-Z0-9]{10}$/.test(asin) ? asin : "";
}

export function extractAmazonAsin(value) {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (!["amazon.in", "www.amazon.in"].includes(url.hostname.toLowerCase())) return "";
    const match = url.pathname.match(/^\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i);
    return match ? normalizeAsin(match[1]) : "";
  } catch {
    return "";
  }
}

export function findExistingProductByAsin(products, asinValue) {
  const asin = normalizeAsin(asinValue);
  if (!asin) return null;
  return products.find(product =>
    normalizeAsin(product.external_product_id) === asin ||
    extractAmazonAsin(product.product_url) === asin ||
    extractAmazonAsin(product.amazon_affiliate_link) === asin
  ) || null;
}
