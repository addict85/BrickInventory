package ch.brickinventoryapp.login.ui

import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.uistate.Operation

/**
 * Which of the three forms the sign-in screen shows — the same as in the
 * web app (`showPanel`).
 */
public enum class LoginForm { LOGIN, REGISTER, FORGOT_PASSWORD }

/** Which input the server turned down at sign-in; the screen marks those fields next to the message. */
public enum class RefusedField { CREDENTIALS, CODE }

/**
 * Sign in, create an account and "forgot password" — a state of its own, because only the
 * sign-in screen reads it. Whether one is signed in (`isLoggedIn`) stays in
 * AppUiState: that decides whether the app shows anything at all.
 */
internal data class LoginUiState(
    /**
     * Which form is open — like `showPanel` in the web app. No navigation
     * entry of its own: otherwise the device's back button would mean something different
     * than "back to sign-in".
     */
    val form: LoginForm = LoginForm.LOGIN,
    /**
     * The answer to registering or "forgot password" — the server's sentence.
     * It deliberately always answers the same way, so that nobody learns who has an account;
     * a dedicated success message would give it away.
     */
    val message: Message? = null,
    /** An addition to the message, for example that the server does not send email. */
    val hint: Message? = null,
    /** Register or "forgot password". */
    val account: Operation = Operation.Done,
    /** The server demands the second-factor code on sign-in. */
    val codeNeeded: Boolean = false,
    /** It also accepts a passkey instead of the code (`passkey: true` in the answer). */
    val passkeyInsteadOfCode: Boolean = false,
    /**
     * Sign in with admin rights (token scope "voll"). Off until one
     * checks it: a phone is lost more easily than a computer, and
     * administration is rarely needed there.
     */
    val fullAccess: Boolean = false,
    /**
     * The sign-in itself. Its error stays up while the password
     * is being corrected; transient messages go into the message channel.
     */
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
 * The typed address is asked once before it is saved: a typo otherwise only showed at sign-in, as a
 * server problem with code 404. Unreachable may also mean no network, so that case can be saved anyway.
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
