package ch.brickinventoryapp.model.domain

import ch.brickinventoryapp.model.appearance.Design
import java.time.Instant

// What the account repository delivers, in domain values: the areas read no field of the
// wire format, and a rename on the server breaks only the mapping in core-data.

/**
 * The response to a sign-in. [admin] applies only with a full token; [error] is the
 * server's sentence, e.g. on a wrong code.
 */
public data class Login(
    val success: Boolean,
    val token: String? = null,
    val user: String? = null,
    val admin: Boolean = false,
    val secondFactor: Boolean = false,
    val error: String? = null,
)

/**
 * Who is signed in, as the server sees it. [tokenEndsAt]: the token's hard end from /auth/me
 * (token_info.hard_expires_at, ISO instant); the swap does not move it.
 */
public data class AccountOwner(
    val id: Int,
    val user: String,
    val admin: Boolean,
    val secondFactorRequired: Boolean,
    val tokenEndsAt: Instant? = null,
)

/** A started QR pairing: [code] is shown by the app for comparison with the browser. */
public data class QrPairing(val pickup: String, val code: String, val validSeconds: Int)

/** A look at the pickup of a QR pairing: waiting, as a preview of the account or with token. */
public data class QrPickupState(
    val token: String? = null,
    val user: String? = null,
    val waiting: Boolean = false,
    val preview: Boolean = false,
    val error: String? = null,
)

/** What the server offers without sign-in. */
public data class RegistrationState(
    val open: Boolean,
    val passkey: Boolean,
    val passwordForget: Boolean,
    val mailSending: Boolean,
    /** The mail languages the server offers; empty from an older server, which knows de and en. */
    val languages: List<String> = emptyList(),
)

/** A new account; [emailSent]: the confirmation mail went out; [withoutMailSending]: the link stands in the server log. */
public data class Registration(val emailSent: Boolean, val withoutMailSending: Boolean)

/** The details of a new account; empty names mean „not given“. */
public data class AccountCreation(
    val user: String,
    val email: String,
    val firstName: String?,
    val lastName: String?,
    val password: String,
    val language: String,
)

/** A profile change; a new address needs the step-up proof ([StepUpProof]). */
public data class ProfileChange(
    val user: String,
    val email: String,
    val firstName: String?,
    val lastName: String?,
)

/**
 * The fresh proof of the four account-takeover steps (address, password, second factor,
 * deleting the account): the code with an active second factor, otherwise the password.
 */
public data class StepUpProof(
    val password: String? = null,
    val code: String? = null,
    /** A passkey assertion as WebAuthn JSON, instead of the code (the server checks user verification). */
    val passkey: String? = null,
)

/** A new address applies only after the link; [mailSent] says whether it is on its way. */
public data class ProfileSaved(val newAddress: Boolean, val mailSent: Boolean)

/** Effective design, the admin's default and own choice; without [default] the server knows no design per account. */
public data class DesignState(val effective: Design?, val default: Design?, val own: Design?)

public data class SecondFactorStatus(val active: Boolean, val codesRemaining: Int)

public data class SecondFactorSetup(val secret: String?, val otpauth: String?)

/** The account's settings; [effectiveState] is the own default or that of the server. */
public data class AccountSettings(
    val currency: CurrencyCode,
    val priceState: Condition,
    val defaultState: Condition,
    val effectiveState: Condition,
    /** Cards at 0.00 vanish after a balance query (run or night); an older server sends nothing. */
    val removeEmptyVouchers: Boolean = false,
)
