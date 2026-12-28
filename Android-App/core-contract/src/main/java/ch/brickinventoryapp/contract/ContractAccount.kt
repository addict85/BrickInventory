// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.domain.TOKEN_SCOPE_APP
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
public data class AccountActive(
    @SerialName("success") val success: Boolean,
    @SerialName("is_active") val isActive: Boolean,
    @SerialName("effective_at") val effectiveAt: String = "",
)

@Serializable
public data class AccountInList(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
    @SerialName("is_admin") val isAdmin: Boolean,
    @SerialName("is_active") val isActive: Boolean,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("second_factor") val secondFactor: Boolean,
    @SerialName("awaiting_confirmation") val awaitingConfirmation: Boolean,
    @SerialName("announced") val announced: List<AccountInListAnnouncedEntry>,
)

@Serializable
public data class AccountInListAnnouncedEntry(
    @SerialName("type") val type: String,
    @SerialName("effective_at") val effectiveAt: String,
)

@Serializable
public data class AccountList(
    @SerialName("success") val success: Boolean,
    @SerialName("users") val users: List<AccountInList>,
)

@Serializable
public data class AppToken(
    @SerialName("token_id") val tokenId: String,
    @SerialName("label") val label: String?,
    @SerialName("created_at") val createdAt: String?,
    @SerialName("last_used") val lastUsed: String?,
    @SerialName("expires_at") val expiresAt: String?,
    @SerialName("never_expires") val neverExpires: Boolean,
    @SerialName("current") val current: Boolean,
    @SerialName("token_prefix") val tokenPrefix: String?,
    @SerialName("hard_expires_at") val hardExpiresAt: String?,
    @SerialName("scope") val scope: String,
    @SerialName("ip_range") val ipRange: String?,
    @SerialName("rotated_at") val rotatedAt: String,
    @SerialName("request_bound") val requestBound: Boolean = false,
    @SerialName("request_attested") val requestAttested: Boolean? = null,
)

@Serializable
public data class BrowserSession(
    @SerialName("session_id") val sessionId: String,
    @SerialName("device") val device: String,
    @SerialName("signed_in_at") val signedInAt: String,
    @SerialName("last_used") val lastUsed: String,
    @SerialName("expires_at") val expiresAt: String,
    @SerialName("current") val current: Boolean,
)

@Serializable
public data class Deleted(
    @SerialName("success") val success: Boolean,
    @SerialName("deleted") val deleted: Int,
)

@Serializable
public data class EmailPreview(
    @SerialName("success") val success: Boolean,
    @SerialName("username") val username: String,
)

@Serializable
public data class EndOthersRequest(
    @SerialName("accesses") val accesses: Boolean = true,
    @SerialName("password") val password: String? = null,
    @SerialName("code") val code: String? = null,
    @SerialName("passkey") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkey: JsonObject? = null,
)

@Serializable
public data class ForgotPasswordRequest(
    @SerialName("email") val email: String,
)

@Serializable
public data class ForgotPasswordResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("message") val message: String?,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class LoginRequest(
    @SerialName("username") val username: String,
    @SerialName("password") val password: String,
    @SerialName("code") @EncodeDefault(EncodeDefault.Mode.NEVER) val code: String? = null,
    @SerialName("without_token") @EncodeDefault(EncodeDefault.Mode.NEVER) val withoutToken: Boolean? = null,
    @SerialName("label") val label: String = "Android App",
    @SerialName("never_expires") val neverExpires: Boolean = false,
    @SerialName("scope") val scope: String = TOKEN_SCOPE_APP,
    @SerialName("request_key") @EncodeDefault(EncodeDefault.Mode.NEVER) val requestKey: LoginRequestRequestKey? = null,
    @SerialName("passkey") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkey: JsonObject? = null,
)

@Serializable
public data class LoginRequestRequestKey(
    @SerialName("chain") val chain: List<String>,
)

@Serializable
public data class LoginResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("token") val token: String? = null,
    @SerialName("user") val user: User? = null,
    @SerialName("error") val error: String? = null,
    @SerialName("second_factor") val secondFactor: Boolean = false,
    @SerialName("never_expires") val neverExpires: Boolean,
    @SerialName("token_info") val tokenInfo: TokenInfo? = null,
    @SerialName("cookie_missing") val cookieMissing: Boolean,
    @SerialName("request_key_bound") val requestKeyBound: Boolean = false,
    @SerialName("request_key_attested") val requestKeyAttested: Boolean? = null,
    @SerialName("request_key_refusal") val requestKeyRefusal: AttestationRefusal? = null,
)

@Serializable
public data class MeResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("loggedIn") val loggedIn: Boolean,
    @SerialName("user") val user: User? = null,
    @SerialName("token_expires") val tokenExpires: String? = null,
    @SerialName("token_last_used") val tokenLastUsed: String? = null,
    @SerialName("token_info") val tokenInfo: TokenInfo? = null,
)

@Serializable
public data class OthersEnded(
    @SerialName("success") val success: Boolean,
    @SerialName("deleted") val deleted: Int,
    @SerialName("accesses") val accesses: Int,
)

@Serializable
public data class Passkey(
    @SerialName("id") val id: Int,
    @SerialName("name") val name: String?,
    @SerialName("transports") val transports: String?,
    @SerialName("created_at") val createdAt: String,
    @SerialName("last_used") val lastUsed: String?,
)

@Serializable
public data class PasskeyCreated(
    @SerialName("success") val success: Boolean,
    @SerialName("passkey") val passkey: PasskeyCreatedPasskey,
)

@Serializable
public data class PasskeyCreatedPasskey(
    @SerialName("id") val id: Int,
    @SerialName("name") val name: String,
)

@Serializable
public data class PasskeyList(
    @SerialName("success") val success: Boolean,
    @SerialName("available") val available: Boolean,
    @SerialName("passkeys") val passkeys: List<Passkey>,
    @SerialName("passkey_only") val passkeyOnly: Boolean = false,
    @SerialName("passkey_only_active") val passkeyOnlyActive: Boolean = false,
)

@Serializable
public data class PasskeyLoginRequest(
    @SerialName("response") @EncodeDefault(EncodeDefault.Mode.NEVER) val response: JsonObject? = null,
    @SerialName("with_token") val withToken: Boolean = true,
    @SerialName("label") val label: String = "Android App",
    @SerialName("never_expires") val neverExpires: Boolean = false,
    @SerialName("scope") val scope: String = TOKEN_SCOPE_APP,
    @SerialName("request_key") @EncodeDefault(EncodeDefault.Mode.NEVER) val requestKey: PasskeyLoginRequestRequestKey? = null,
)

@Serializable
public data class PasskeyLoginRequestRequestKey(
    @SerialName("chain") val chain: List<String>,
)

@Serializable
public data class PasskeyOnlyState(
    @SerialName("success") val success: Boolean,
    @SerialName("passkey_only") val passkeyOnly: Boolean,
    @SerialName("passkey_only_active") val passkeyOnlyActive: Boolean,
)

@Serializable
public data class PasskeyOptions(
    @SerialName("success") val success: Boolean,
    @SerialName("options") val options: JsonObject,
)

@Serializable
public data class PasskeyOptionsRequest(
    @SerialName("purpose") val purpose: String,
)

@Serializable
public data class PasskeyRegisterRequest(
    @SerialName("name") @EncodeDefault(EncodeDefault.Mode.NEVER) val name: String? = null,
    @SerialName("response") @EncodeDefault(EncodeDefault.Mode.NEVER) val response: JsonObject? = null,
)

@Serializable
public data class PasswordChange(
    @SerialName("newPassword") val newPassword: String,
    @SerialName("passkeys_revoked") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkeysRevoked: Boolean? = null,
    @SerialName("current") val current: String,
    @SerialName("code") val code: String? = null,
    @SerialName("passkey") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkey: JsonObject? = null,
)

@Serializable
public data class PasswordSet(
    @SerialName("success") val success: Boolean,
    @SerialName("effective_at") val effectiveAt: String = "",
)

@Serializable
public data class Profile(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
    @SerialName("email") val email: String?,
    @SerialName("first_name") val firstName: String?,
    @SerialName("last_name") val lastName: String?,
    @SerialName("email_verified") val emailVerified: Boolean,
    @SerialName("new_email") val newEmail: String?,
)

@Serializable
public data class ProfileRequest(
    @SerialName("username") val username: String,
    @SerialName("email") val email: String,
    @SerialName("first_name") val firstName: String? = null,
    @SerialName("last_name") val lastName: String? = null,
    @SerialName("password") @EncodeDefault(EncodeDefault.Mode.NEVER) val password: String? = null,
    @SerialName("password_current") val passwordCurrent: String? = null,
    @SerialName("code") val code: String? = null,
    @SerialName("passkey") @EncodeDefault(EncodeDefault.Mode.NEVER) val passkey: JsonObject? = null,
)

@Serializable
public data class ProfileResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("user") val user: Profile?,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class ProfileSavedResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("emailChanged") val emailChanged: Boolean? = null,
    @SerialName("emailSent") val emailSent: Boolean? = null,
)

@Serializable
public data class QrCollectRequest(
    @SerialName("pickup") val pickup: String,
    @SerialName("preview") val preview: Boolean = false,
)

@Serializable
public data class QrCompareCode(
    @SerialName("success") val success: Boolean,
    @SerialName("code") val code: String,
)

@Serializable
public data class QrDiscard(
    @SerialName("pickup") val pickup: String,
)

@Serializable
public data class QrLoginRequest(
    @SerialName("token") val token: String,
    @SerialName("label") val label: String = "Android App",
)

@Serializable
public data class QrMessage(
    @SerialName("success") val success: Boolean,
    @SerialName("waiting") val waiting: Boolean,
    @SerialName("pickup") val pickup: String,
    @SerialName("code") val code: String,
    @SerialName("expires_in") val expiresIn: Int,
)

@Serializable
public data class QrPairingState(
    @SerialName("success") val success: Boolean,
    @SerialName("state") val state: String,
    @SerialName("device") val device: String?,
    @SerialName("ip_range") val ipRange: String?,
)

@Serializable
public data class QrPickup(
    @SerialName("success") val success: Boolean,
    @SerialName("token") val token: String? = null,
    @SerialName("user") val user: User? = null,
    @SerialName("error") val error: String? = null,
    @SerialName("second_factor") val secondFactor: Boolean = false,
    @SerialName("never_expires") val neverExpires: Boolean = false,
    @SerialName("token_info") val tokenInfo: TokenInfo? = null,
    @SerialName("waiting") val waiting: Boolean,
    @SerialName("username") val username: String? = null,
    @SerialName("preview") val preview: Boolean = false,
    @SerialName("key_nonce") val keyNonce: String? = null,
)

@Serializable
public data class QrToken(
    @SerialName("success") val success: Boolean,
    @SerialName("token") val token: String,
    @SerialName("pairing") val pairing: Int,
    @SerialName("expires_in") val expiresIn: Int,
    @SerialName("url") val url: String,
    @SerialName("token_days") val tokenDays: Int?,
    @SerialName("fp") val fp: String = "",
    @SerialName("cert_sha256") val certSha256: String = "",
    @SerialName("leaf") val leaf: String = "",
)

@Serializable
public data class RegisterRequest(
    @SerialName("username") val username: String,
    @SerialName("email") val email: String,
    @SerialName("first_name") val firstName: String? = null,
    @SerialName("last_name") val lastName: String? = null,
    @SerialName("password") val password: String,
    @SerialName("language") val language: String = "de",
)

@Serializable
public data class RegisterResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("email_sent") val emailSent: Boolean,
    @SerialName("console_mode") val consoleMode: Boolean,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class RegistrationStatusResponse(
    @SerialName("enabled") val enabled: Boolean,
    @SerialName("passkey") val passkey: Boolean = false,
    @SerialName("forgot_password") val forgotPassword: Boolean = false,
    @SerialName("mail_delivery") val mailDelivery: Boolean = false,
    @SerialName("languages") val languages: List<String> = emptyList(),
)

@Serializable
public data class SecondFactorCodes(
    @SerialName("success") val success: Boolean,
    @SerialName("codes") val codes: List<String>,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class SecondFactorSetupResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("secret") val secret: String?,
    @SerialName("otpauth") val otpauth: String?,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class SecondFactorStateResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("active") val active: Boolean,
    @SerialName("codes_left") val codesLeft: Int,
    @SerialName("old_codes_until") val oldCodesUntil: String?,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class SessionsResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("sessions") val sessions: List<BrowserSession>,
)

@Serializable
public data class TokenCreated(
    @SerialName("success") val success: Boolean,
    @SerialName("token") val token: String,
    @SerialName("label") val label: String?,
    @SerialName("never_expires") val neverExpires: Boolean,
    @SerialName("token_info") val tokenInfo: TokenInfo?,
)

@Serializable
public data class TokenInfo(
    @SerialName("scope") val scope: String,
    @SerialName("expires_at") val expiresAt: String? = null,
    @SerialName("hard_expires_at") val hardExpiresAt: String?,
    @SerialName("never_expires") val neverExpires: Boolean,
    @SerialName("rotated_at") val rotatedAt: String? = null,
    @SerialName("rotation_due") val rotationDue: Boolean = false,
    @SerialName("request_proof_origin") val requestProofOrigin: String = "",
)

@Serializable
public data class TokenRevocation(
    @SerialName("success") val success: Boolean,
    @SerialName("deleted") val deleted: Int,
)

@Serializable
public data class TokenRotation(
    @SerialName("success") val success: Boolean,
    @SerialName("token") val token: String?,
    @SerialName("token_info") val tokenInfo: TokenInfo?,
    @SerialName("old_valid_until") val oldValidUntil: String?,
    @SerialName("overlap_seconds") val overlapSeconds: Int?,
)

@Serializable
public data class TokensResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("tokens") val tokens: List<AppToken>,
    @SerialName("error") val error: String? = null,
)

@Serializable
public data class User(
    @SerialName("id") val id: Int,
    @SerialName("username") val username: String,
    @SerialName("is_admin") val isAdmin: Boolean = false,
    @SerialName("mustChangePassword") val mustChangePassword: Boolean = false,
    @SerialName("secondFactorRequired") val secondFactorRequired: Boolean = false,
)

@Serializable
public data class Withdrawn(
    @SerialName("success") val success: Boolean,
    @SerialName("withdrawn") val withdrawn: Int,
)
