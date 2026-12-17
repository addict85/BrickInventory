-- The price cache TTL is the installation's: every price reader takes the global value, and an
-- account row only showed in GET /settings as if it applied. PUT /settings no longer writes one.
DELETE FROM user_settings WHERE key = 'price_cache_ttl';
