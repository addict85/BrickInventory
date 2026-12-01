package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.model.domain.PASSKEY_SECOND_FACTOR
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.trust.RpIdFinding
import ch.brickinventoryapp.resources.R
import kotlinx.serialization.json.JsonObject

/** What the system's passkey picker answered. */
sealed interface PasskeyAnswer {
    /** The authenticator's assertion as WebAuthn JSON. */
    data class Response(val json: String) : PasskeyAnswer
    data object Cancelled : PasskeyAnswer
    data object NoPasskey : PasskeyAnswer
    data object Failure : PasskeyAnswer
}

/** The system's passkey picker; the options go through unchanged, user verification included. */
fun interface PasskeyAsk {
    suspend fun ask(optionsJson: String): PasskeyAnswer
}

/** A passkey proof for a step-up, or why there is none (null message: the user cancelled). */
sealed interface PasskeyProof {
    data class Ready(val assertion: String) : PasskeyProof
    data class Missing(val reason: Message?) : PasskeyProof
}

/**
 * The second factor proven with a passkey instead of a code. The options must name the configured
 * server as rpId: the Credential Manager signs for every domain that lists this app, and a foreign
 * server could otherwise pass the real one's options through (as at sign-in, PasskeyOrigin.kt).
 */
suspend fun passkeyStepUp(
    options: suspend (purpose: String) -> Outcome<JsonObject>,
    serverUrl: String,
    ask: PasskeyAsk,
    origin: PasskeyOrigin,
): PasskeyProof {
    val o = when (val r = options(PASSKEY_SECOND_FACTOR)) {
        is Outcome.Success -> r.data.takeIf { it.isNotEmpty() } ?: return missing(R.string.login_passkey_error)
        is Outcome.Failure -> return PasskeyProof.Missing(errorMessage(r))
    }
    when (origin.check(o, serverUrl)) {
        RpIdFinding.MATCHES -> Unit
        RpIdFinding.MISSING -> return missing(R.string.login_passkey_rpid_missing)
        RpIdFinding.FOREIGN -> return PasskeyProof.Missing(Message.Resource(R.string.login_passkey_rpid_foreign, listOf(origin.host(serverUrl))))
    }
    return when (val a = ask.ask(o.toString())) {
        is PasskeyAnswer.Response -> PasskeyProof.Ready(a.json)
        PasskeyAnswer.Cancelled -> PasskeyProof.Missing(null)
        PasskeyAnswer.NoPasskey -> missing(R.string.login_passkey_none)
        PasskeyAnswer.Failure -> missing(R.string.login_passkey_error)
    }
}

private fun missing(text: Int) = PasskeyProof.Missing(Message.Resource(text))
