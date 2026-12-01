-- New installations start in Swiss francs; an administrator can choose another default for
-- accounts without their own choice (global key default_currency). Accounts that already hold
-- amounts keep the currency they valued in until now: their purchase prices, vouchers and alerts
-- are in it, and a silent switch would relabel every value. An account without any amount (the
-- first administrator of a fresh installation is created before the migrations run) follows the
-- new default.
INSERT INTO user_settings (user_id, key, value)
SELECT u.id, 'currency',
       COALESCE((SELECT NULLIF(value, '') FROM global_settings WHERE key = 'currency'), 'EUR')
  FROM users u
 WHERE NOT EXISTS (SELECT 1 FROM user_settings s
                    WHERE s.user_id = u.id AND s.key = 'currency' AND s.value <> '')
   AND (EXISTS (SELECT 1 FROM set_acquisitions a WHERE a.user_id = u.id)
     OR EXISTS (SELECT 1 FROM part_acquisitions a WHERE a.user_id = u.id)
     OR EXISTS (SELECT 1 FROM minifig_acquisitions a WHERE a.user_id = u.id)
     OR EXISTS (SELECT 1 FROM vouchers v WHERE v.user_id = u.id)
     OR EXISTS (SELECT 1 FROM price_alerts p WHERE p.user_id = u.id))
ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value;

-- The legacy global key 'currency' becomes the administrator's default.
INSERT INTO global_settings (key, value)
SELECT 'default_currency', value FROM global_settings WHERE key = 'currency' AND value <> ''
ON CONFLICT (key) DO NOTHING;
DELETE FROM global_settings WHERE key = 'currency';

CREATE OR REPLACE FUNCTION account_currency(uid integer) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT NULLIF(value, '') FROM user_settings WHERE user_id = uid AND key = 'currency'),
    (SELECT NULLIF(value, '') FROM global_settings WHERE key = 'default_currency'),
    'CHF')
$$;
