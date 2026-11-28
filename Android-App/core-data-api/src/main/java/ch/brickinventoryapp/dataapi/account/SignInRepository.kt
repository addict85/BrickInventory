package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.AccountCreation
import ch.brickinventoryapp.model.domain.Login
import ch.brickinventoryapp.model.domain.QrPairing
import ch.brickinventoryapp.model.domain.QrPickupState
import ch.brickinventoryapp.model.domain.Registration
import ch.brickinventoryapp.model.domain.RegistrationState
import ch.brickinventoryapp.model.domain.TOKEN_SCOPE_APP
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.serialization.json.JsonObject

/**
 * Getting into an account: password, passkey, QR pairing, registration and the forgotten
 * password. These routes run before there is a token, so the sign-in screen needs
 * nothing of the signed-in account.
 */
interface SignInRepository {
    suspend fun login(serverUrl: String, username: String, password: String, code: String? = null,
                      scope: String = TOKEN_SCOPE_APP, passkey: JsonObject? = null): Outcome<LoginReply>

    suspend fun passkeyOptions(purpose: String): Outcome<JsonObject>

    suspend fun loginPasskey(serverUrl: String, response: JsonObject, scope: String = TOKEN_SCOPE_APP): Outcome<Login>

    suspend fun qrLogin(token: String, label: String): Outcome<QrPairing>
    /** [preview]: after confirmation in the browser only the account, no token yet. */
    suspend fun pickUpQr(pickup: String, preview: Boolean = false): Outcome<QrPickupState>
    /** The no after the preview: the pairing is refused afterwards. */
    suspend fun discardQr(pickup: String): Outcome<Unit>

    suspend fun getRegistrationStatus(): Outcome<RegistrationState>

    suspend fun register(creation: AccountCreation): Outcome<Registration>

    suspend fun forgotPassword(email: String): Outcome<String?>
}
