-- A guest with the view `sets` sees a set's instructions as the owner does, his own ones included
-- (docs/sharing.md). The table holds no price or storage column, so a plain read policy is enough;
-- vouchers and invoices live in other tables and stay closed. Not for `finances`: it lists no instructions.
CREATE POLICY share_read ON instructions FOR SELECT
  USING (user_id = (SELECT row_security_share_owner(ARRAY['sets'])));
