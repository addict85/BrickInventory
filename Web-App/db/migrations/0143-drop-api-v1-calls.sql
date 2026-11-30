-- /api/v1 is gone, so nothing counts its calls any more. Server and app are installed
-- together, so there is no older client whose traffic the admin would still need to see.
DROP TABLE api_v1_calls;
