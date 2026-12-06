# SmartDeal India — Amazon product feed

This feed is imported by the scheduled GitHub Actions workflow
`.github/workflows/amazon-product-feed-import.yml` every six hours.
It runs in GitHub's cloud and does not depend on the owner's phone being on.

## Important source rule

The importer does **not** scrape Amazon or invent product data. Only put products
here when their ASIN, current INR price, image URL, product description and
Amazon India product URL have been checked against an authorized/approved
product-data source. Do not use guessed prices, placeholder images or unrelated
product URLs. Price checks older than 24 hours are rejected.

## CSV columns

Keep the header exactly as follows:

```csv
asin,name,price,image_url,category,description,amazon_url,checked_at,source_url
```

- `asin`: 10-character Amazon ASIN.
- `name`: verified product title.
- `price`: current numeric INR price, without ₹ or commas.
- `image_url`: HTTPS URL for the product's authorized image.
- `category`: short category name.
- `description`: factual product description.
- `amazon_url`: direct Amazon India URL for the same ASIN, such as `https://www.amazon.in/dp/ASIN`.
- `checked_at`: ISO-8601 timestamp when the price was checked, no older than 24 hours.
- `source_url`: optional source/reference URL for audit.

The importer automatically adds the Associates tag `smartdealin02-21`.
New ASINs are inserted; existing Amazon ASINs have their verified price,
image, description and sync timestamps refreshed. Existing manually managed
products are not overwritten.

## Required GitHub Actions secrets

Set these repository secrets under Settings → Secrets and variables → Actions:

- `SUPABASE_URL`: the SmartDeal India Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: the project's service-role key. Keep it secret;
  never put it in this repository, CSV, app, or browser code.

The workflow cannot import products until both secrets are configured and a
non-empty verified feed is available. Successful and failed runs are recorded
in `public.affiliate_sync_runs`.
