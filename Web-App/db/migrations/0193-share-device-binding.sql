-- A share opens on the first app that confirms it, and only there: a link caught by another app on the
-- way (custom scheme) is worthless with a code. A new link from the owner (resend) clears the binding.
ALTER TABLE shares ADD COLUMN bound_request_key TEXT CHECK (length(bound_request_key) <= 200);
