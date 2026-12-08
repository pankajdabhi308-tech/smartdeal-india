import test from "node:test";
import assert from "node:assert/strict";
import { extractAmazonAsin, findExistingProductByAsin, normalizeAsin } from "./amazon-product-identity.mjs";

test("normalizes valid ASINs and rejects malformed values", () => {
  assert.equal(normalizeAsin(" b0fmdL81gs "), "B0FMDL81GS");
  assert.equal(normalizeAsin("B0FMDL81G"), "");
});

test("extracts ASIN only from direct Amazon India product URLs", () => {
  assert.equal(extractAmazonAsin("https://www.amazon.in/dp/B0FMDL81GS?tag=example"), "B0FMDL81GS");
  assert.equal(extractAmazonAsin("https://amazon.in/gp/product/B0FMDL81GS/"), "B0FMDL81GS");
  assert.equal(extractAmazonAsin("https://amazon.in/s?k=B0FMDL81GS"), "");
  assert.equal(extractAmazonAsin("https://link.amazon/B0FMDL81GS"), "");
});

test("finds legacy rows by ASIN in canonical product or affiliate URL", () => {
  const rows = [
    { id: "legacy", source: "amazon", external_product_id: null, product_url: "https://www.amazon.in/dp/B0FMDL81GS", amazon_affiliate_link: "https://www.amazon.in/dp/B0FMDL81GS?tag=old" },
    { id: "other", source: "manual", external_product_id: null, product_url: null, amazon_affiliate_link: null }
  ];
  assert.equal(findExistingProductByAsin(rows, "B0FMDL81GS").id, "legacy");
  assert.equal(findExistingProductByAsin(rows, "B0DDHM6D3L"), null);
});
