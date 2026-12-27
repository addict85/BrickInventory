-- The balance lookup at LEGO and the scans of brickinstructions.com use sites that offer no interface for it, so a
-- new installation asks neither until its administrator switches it on. An existing one keeps what it uses today.
-- db/base.sql leaves row_security off in its session; reading users under a policy would then be an error (0301).
SET LOCAL row_security = on;
INSERT INTO global_settings (key, value)
SELECT key, '1' FROM (VALUES ('gift_card_balance_lookup'), ('brickinstructions_scans')) AS switch(key)
 WHERE EXISTS (SELECT FROM users)
ON CONFLICT (key) DO NOTHING;
