package ch.brickinventoryapp.login.ui

import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.uistate.Operation

/** Which of the three forms the sign-in screen shows, as `showPanel` in the web app. */
public enum class LoginForm { LOGIN, REGISTER, FORGOT_PASSWORD }

/** Which input the server turned down at sign-in; the screen marks those fields next to the message. */
public enum class RefusedField { CREDENTIALS, CODE }

/** Sign-in, registration and "forgot password": only the sign-in screen reads it, so it is not in AppUiState. */
internal data class LoginUiState(
    /** State, not a navigation entry: back would otherwise mean something other than "back to sign-in". */
    val form: LoginForm = LoginForm.LOGIN,
    /** The server's sentence after registering or "forgot password"; always the same, so it reveals no account. */
    val message: Message? = null,
    /** An addition to the message, for example that the server does not send email. */
    val hint: Message? = null,
    /** Register or "forgot password". */
    val account: Operation = Operation.Done,
    /** The server demands the second-factor code on sign-in. */
    val codeNeeded: Boolean = false,
    /** It also accepts a passkey instead of the code (`passkey: true` in the answer). */
    val passkeyInsteadOfCode: Boolean = false,
    /** Admin rights (token scope "voll"), off by default: a phone is lost more easily than a computer. */
    val fullAccess: Boolean = false,
    /** The sign-in itself; its error stays while the password is corrected. */
    val login: Operation = Operation.Done,
    /** What [login] failed on when the server refused the input; null for every other reason (offline, server error). */
    val refused: RefusedField? = null,
    /** The code one types into the browser after a QR scan; null without a running pairing. */
    val qrConfirmation: String? = null,
    /** After the confirmation in the browser: which account on which server; the token only after the yes. */
    val qrAccount: QrAccount? = null,
    /** What „Weiter“ in setup found at the typed address. */
    val setup: SetupCheck = SetupCheck.Idle,
)

/**
 * The typed address is asked once before it is saved, or a typo would only show at sign-in as a 404.
 * Unreachable may also mean no network, so that case can be saved anyway.
 */
public sealed interface SetupCheck {
    public data object Idle : SetupCheck
    public data object Running : SetupCheck

    /** Saved; the route moves on to sign-in once and then reports it seen. */
    public data object Saved : SetupCheck

    /** Nothing answered: a typo or no network. */
    public data object NotFound : SetupCheck

    /** Something answers, but not the BrickInventory Manager (404, no JSON). */
    public data object NotBrickInventory : SetupCheck

    /** It answered with another error; the address may still be right. */
    public data class Failed(val message: Message) : SetupCheck
}

/** What the app shows before taking over a QR access: a planted code would otherwise silently sign in to a foreign account. */
internal data class QrAccount(val user: String, val server: String)
