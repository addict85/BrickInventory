-- Calls to /api/v1 per day, route and kind of client, so the admin sees when the last
-- installed client has moved on and v1 can go. Counted in memory and added up here by
-- every web process (src/infra/apiV1Usage.ts); no account, no address, no user agent text.
CREATE TABLE api_v1_calls (
  day    DATE NOT NULL,
  route  TEXT NOT NULL CHECK (length(route) BETWEEN 1 AND 120),
  client TEXT NOT NULL CHECK (length(client) BETWEEN 1 AND 40),
  count  INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (day, route, client)
);
