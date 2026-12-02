package ch.brickinventoryapp.model.domain

// Identifiers the sign-in sends to the server; domain values instead of wire types, so that
// the areas do not need core-contract for them.

/** Token scope: "app" without admin rights, "voll" with — always chosen explicitly. */
public const val TOKEN_SCOPE_APP: String = "app"
public const val TOKEN_SCOPE_FULL: String = "voll"

/** Purpose of a passkey query (`src/factors/passkeys.ts`). */
public const val PASSKEY_SIGN_IN: String = "login"
public const val PASSKEY_SECOND_FACTOR: String = "second_factor"
