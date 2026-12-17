-- „Nur Passkey“: the account refuses the password at sign-in and as step-up proof while it has a
-- passkey (src/account/login/loginCheck.ts, credentials/passwordConfirmation.ts). Written only by the web system role,
-- like everything in users that decides about access (postgres/app-role.sh).
ALTER TABLE users ADD COLUMN passkey_only boolean NOT NULL DEFAULT false;
