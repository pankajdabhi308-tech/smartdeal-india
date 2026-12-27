const SUPABASE_URL = "https://qqkhbhiacrieqzyhqwyc.supabase.co";
const SUPABASE_KEY = "sb_publishable_l_eyFDL52Pc5HpJPaXXpQQ_H2d9aaDS";
const SITE = "https://smartdeal-india-six.vercel.app";

function safeRetailerLink(value, domains) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    return domains.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}

function validImage(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

function hasValidImage(product) {
  if (validImage(product.product_image_url)) return true;
  if (!Array.isArray(product.image_urls)) return false;
  return product.image_urls.some(item => {
    if (typeof item === "string") return validImage(item);
    if (item && typeof item === "object") {
      return validImage(item.url || item.image_url || item.src);
    }
    return false;
  });
}

function hasValidRetailerLink(product) {
  return safeRetailerLink(product.amazon_affiliate_link,
    ["amazon.in", "amazon.co.in", "link.amazon", "amzn.in", "amzn.to"]) ||
    safeRetailerLink(product.flipkart_affiliate_link,
    ["flipkart.com", "fkrt.it"]);
}

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  try {
    const urls = [
      SITE + "/", SITE + "/about.html", SITE + "/contact.html",
      SITE + "/privacy-policy.html", SITE + "/terms.html"
    ];
    let offset = 0;
    const pageSize = 500;
    while (true) {
      const endpoint = new URL(SUPABASE_URL + "/rest/v1/products");
      endpoint.search = new URLSearchParams({
        select: "id,product_name,product_price,product_image_url,image_urls,amazon_affiliate_link,flipkart_affiliate_link,is_active",
        is_active: "eq.true",
        product_price: "gt.0",
        order: "created_at.desc,id.asc",
        limit: String(pageSize),
        offset: String(offset)
      });
      const response = await fetch(endpoint, {
        headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY }
      });
      if (!response.ok) throw new Error("Product feed request failed");
      const rows = await response.json();
      for (const product of rows) {
        if (product.id && product.product_name &&
            Number(product.product_price) > 0 &&
            hasValidImage(product) && hasValidRetailerLink(product)) {
          urls.push(SITE + "/product/" + encodeURIComponent(product.id));
        }
      }
      if (rows.length < pageSize) break;
      offset += pageSize;
    }
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      urls.map(url => '<url><loc>' + url + '</loc></url>').join("") +
      '</urlset>';
    res.status(200).send(xml);
  } catch (error) {
    console.error("Sitemap error:", error);
    res.status(503).send('<?xml version="1.0"?><error>Sitemap temporarily unavailable</error>');
  }
};
