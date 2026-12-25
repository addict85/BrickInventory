-- A signed-in app checks its own server with the secret both share: K, the SHA-256 of the app token. The web
-- process must not learn K (0222), so the HMAC is computed here and only over the fixed layout of a server proof
-- (src/account/deviceAuth/serverProof.ts), never over a text the caller chooses.

-- The app names its token by a hash of K under a label of its own; K does not follow from it. An index instead of
-- a column: nothing to write, and older processes keep inserting rows as before.
CREATE INDEX idx_api_tokens_proof_id ON api_tokens
  (encode(sha256(('brickinventory-server-proof-id:v1:' || token)::bytea), 'hex'));

-- An unknown, expired or locked access is answered under p_decoy with the same work, so neither the answer nor
-- its time tells whether the id exists. Reads only: asking must not end the overlap of a swapped token.
CREATE FUNCTION sys_token_server_proof(p_id text, p_decoy text, p_nonce text, p_host text, p_port integer, p_spki text)
  RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  k bytea := decode(COALESCE(
    (SELECT t.token FROM public.api_tokens t JOIN public.users u ON u.id = t.user_id
      WHERE encode(sha256(('brickinventory-server-proof-id:v1:' || t.token)::bytea), 'hex') = p_id
        AND u.is_active AND t.token ~ '^[0-9a-f]{64}$'
        AND (t.expires_at IS NULL OR t.expires_at > now())
        AND (t.hard_expires_at IS NULL OR t.hard_expires_at > now())),
    p_decoy), 'hex');
  -- HMAC-SHA256 (RFC 2104) with a 32-byte key, block size 64.
  inner_pad bytea := decode(repeat('36', 64), 'hex');
  outer_pad bytea := decode(repeat('5c', 64), 'hex');
BEGIN
  IF length(k) <> 32 OR concat(p_nonce, p_host, p_spki) ~ '\n' THEN
    RAISE EXCEPTION 'not a server proof' USING ERRCODE = '22023';
  END IF;
  FOR i IN 0..31 LOOP
    inner_pad := set_byte(inner_pad, i, get_byte(k, i) # 54);
    outer_pad := set_byte(outer_pad, i, get_byte(k, i) # 92);
  END LOOP;
  RETURN encode(sha256(outer_pad || sha256(inner_pad || convert_to(
    concat_ws(E'\n', 'brickinventory-server-proof:v1', p_nonce, p_host, p_port, p_spki), 'UTF8'))), 'base64');
END $$;

-- Nobody but the system roles, as for every `sys_*` function (0225); app-role.sh grants the same afterwards.
DO $$
DECLARE
  r record;
BEGIN
  REVOKE ALL ON FUNCTION sys_token_server_proof(text, text, text, text, integer, text) FROM PUBLIC;
  FOR r IN SELECT ro.rolname FROM pg_roles ro
            WHERE NOT ro.rolsuper AND ro.rolname !~ '^pg_'
              AND ((ro.rolbypassrls AND has_table_privilege(ro.oid, 'public.admin_log', 'INSERT'))
                   OR shobj_description(ro.oid, 'pg_authid') IN ('BrickInventory: Web-Systemrolle',
                                                                 'BrickInventory: Jobs-Systemrolle')) LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION sys_token_server_proof(text, text, text, text, integer, text) TO %I', r.rolname);
  END LOOP;
END $$;
