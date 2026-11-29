-- Stored proxy addresses move to /api/v2/img-proxy, so new rows and old ones leave the
-- server in one form and no current client produces /api/v1 traffic for images. The older
-- forms stay served for installed apps (routes/imgProxy.ts) until /api/v1 ends.
-- A prefix comparison, not LIKE '%…%': a CDN link could carry the string in its query.

UPDATE set_catalog SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 19)
  WHERE LEFT(image_url, 18) = '/api/v1/img-proxy?';
UPDATE set_catalog SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 16)
  WHERE LEFT(image_url, 15) = '/api/img-proxy?';
UPDATE minifigs_catalog SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 19)
  WHERE LEFT(image_url, 18) = '/api/v1/img-proxy?';
UPDATE minifigs_catalog SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 16)
  WHERE LEFT(image_url, 15) = '/api/img-proxy?';
UPDATE part_color_catalog SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 19)
  WHERE LEFT(image_url, 18) = '/api/v1/img-proxy?';
UPDATE part_color_catalog SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 16)
  WHERE LEFT(image_url, 15) = '/api/img-proxy?';
UPDATE minifig_custom SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 19)
  WHERE LEFT(image_url, 18) = '/api/v1/img-proxy?';
UPDATE minifig_custom SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 16)
  WHERE LEFT(image_url, 15) = '/api/img-proxy?';
UPDATE part_color_custom SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 19)
  WHERE LEFT(image_url, 18) = '/api/v1/img-proxy?';
UPDATE part_color_custom SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 16)
  WHERE LEFT(image_url, 15) = '/api/img-proxy?';
UPDATE parts_summary SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 19)
  WHERE LEFT(image_url, 18) = '/api/v1/img-proxy?';
UPDATE parts_summary SET image_url = '/api/v2/img-proxy?' || SUBSTRING(image_url FROM 16)
  WHERE LEFT(image_url, 15) = '/api/img-proxy?';
