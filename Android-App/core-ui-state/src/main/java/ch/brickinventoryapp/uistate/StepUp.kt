package ch.brickinventoryapp.uistate

import ch.brickinventoryapp.model.text.Message

/** Which proof the step-up dialog asks for: the code with an active factor, otherwise the password. */
public enum class StepUpKind { PASSWORD, CODE }

/**
 * The open step-up dialog. [error]: the server refused the last proof; [running]: the step is on its way;
 * [passkeyWithPassword]: a passkey is offered next to the password too (revealing vouchers).
 */
public data class StepUpPrompt(
    val kind: StepUpKind,
    val error: Message? = null,
    val running: Boolean = false,
    val passkeyWithPassword: Boolean = false,
)

/** What the system's passkey picker answered. */
public sealed interface PasskeyAnswer {
    /** The authenticator's assertion as WebAuthn JSON. */
    public data class Response(val json: String) : PasskeyAnswer
    public data object Cancelled : PasskeyAnswer
    public data object NoPasskey : PasskeyAnswer
    public data object Failure : PasskeyAnswer
}

/** The system's passkey picker; the options go through unchanged, user verification included. */
public fun interface PasskeyAsk {
    public suspend fun ask(optionsJson: String): PasskeyAnswer
}
