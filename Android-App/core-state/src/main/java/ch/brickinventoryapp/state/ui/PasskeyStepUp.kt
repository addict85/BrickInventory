package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.model.domain.PASSKEY_SECOND_FACTOR
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.trust.RpIdFinding
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uistate.PasskeyAnswer
import ch.brickinventoryapp.uistate.PasskeyAsk
import kotlinx.serialization.json.JsonObject

/** A passkey proof for a step-up, or why there is none (null message: the user cancelled). */
public sealed interface PasskeyProof {
    public data class Ready(val assertion: String) : PasskeyProof
    public data class Missing(val reason: Message?) : PasskeyProof
}

/**
 * The second factor proven with a passkey instead of a code. The options must name the configured
 * server as rpId: the Credential Manager signs for every domain that lists this app, and a foreign
 * server could otherwise pass the real one's options through (as at sign-in, PasskeyOrigin.kt).
 */
public suspend fun passkeyStepUp(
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
        RpIdFinding.FOREIGN -> return PasskeyProof.Missing(
            Message.Resource(R.string.login_passkey_rpid_foreign, listOf(origin.host(serverUrl)))
        )
    }
    return when (val a = ask.ask(o.toString())) {
        is PasskeyAnswer.Response -> PasskeyProof.Ready(a.json)
        PasskeyAnswer.Cancelled -> PasskeyProof.Missing(null)
        PasskeyAnswer.NoPasskey -> missing(R.string.login_passkey_none)
        is PasskeyAnswer.Failure -> PasskeyProof.Missing(passkeyFailureMessage(a.reason))
    }
}

/**
 * The message for a passkey query Android refused, with its reason. A security error means Android did not
 * confirm the app for this server (assetlinks.json, the certificate fingerprint on the server): that is
 * fixed on the server, so the message says where.
 */
public fun passkeyFailureMessage(reason: String?): Message {
    val r = reason?.trim().orEmpty()
    return when {
        r.contains(
            "SECURITY_ERROR",
            ignoreCase = true
        ) -> Message.Resource(R.string.login_passkey_error_domain, listOf(r.take(REASON_LENGTH)))
        r.isEmpty() -> Message.Resource(R.string.login_passkey_error)
        else -> Message.Resource(R.string.login_passkey_error_reason, listOf(r.take(REASON_LENGTH)))
    }
}

private const val REASON_LENGTH = 200

private fun missing(text: Int) = PasskeyProof.Missing(Message.Resource(text))
