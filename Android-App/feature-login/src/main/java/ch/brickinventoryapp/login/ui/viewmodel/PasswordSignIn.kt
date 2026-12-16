package ch.brickinventoryapp.login.ui.viewmodel

import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.login.ui.PasskeyQuery
import ch.brickinventoryapp.login.ui.PasskeyResult
import ch.brickinventoryapp.login.ui.RefusedField
import ch.brickinventoryapp.model.domain.Login
import ch.brickinventoryapp.model.domain.PASSKEY_SECOND_FACTOR
import ch.brickinventoryapp.model.domain.PASSKEY_SIGN_IN
import ch.brickinventoryapp.model.domain.TOKEN_SCOPE_APP
import ch.brickinventoryapp.model.domain.TOKEN_SCOPE_FULL
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.trust.RpIdFinding
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.passkeyFailureMessage
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.ended
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

/**
 * Signing in with name and password, the second factor and passkeys. Apart from the QR pairing:
 * here the address is the stored one and its certificate is already trusted, so none of the pin
 * rules apply; what has to hold is that a passkey answer goes to that same address.
 */
internal class PasswordSignIn(private val page: LoginPage, private val origin: PasskeyOrigin) {
    private val account = page.account
    private val store = page.steps.store
    private val state = page.state
    private val scope = page.scope

    fun login(username: String, password: String, code: String? = null) {
        scope.launch { withPassword(username, password, code) }
    }

    /** The code field belonged to the previous name; whether the new one needs it, the server says. */
    fun forgetCode() = state.update { it.copy(codeNeeded = false, passkeyInsteadOfCode = false) }

    /** The passkey replaces the second-factor code; name and password go along. */
    fun passkeyInsteadOfCode(username: String, password: String, query: PasskeyQuery) {
        scope.launch {
            withPassword(username, password, null) { fetchPasskey(PASSKEY_SECOND_FACTOR, query) }
        }
    }

    /** Without a password: the Credential Manager offers this server's passkeys. */
    fun loginPasskey(query: PasskeyQuery) {
        scope.launch {
            state.update { it.copy(login = Operation.Running, refused = null) }
            val response = fetchPasskey(PASSKEY_SIGN_IN, query) ?: return@launch
            when (val r = account.loginPasskey(store.serverUrlNow(), response, tokenScope())) {
                is Outcome.Success -> afterResponse(r.data, "", withCode = false)
                is Outcome.Failure -> state.update { it.copy(login = failed(r)) }
            }
        }
    }

    /** [passkey] runs before sending: a cancelled dialog should not leave behind a half sign-in. */
    private suspend fun withPassword(
        username: String,
        password: String,
        code: String?,
        passkey: (suspend () -> JsonObject?)? = null
    ) {
        val url = store.serverUrlNow()
        state.update { it.copy(login = Operation.Running, refused = null) }
        val response = passkey?.let { it() ?: return }
        val withCode = !code.isNullOrBlank() || response != null
        when (val r = account.login(url, username, password, code?.trim()?.takeIf { it.isNotEmpty() }, tokenScope(), response)) {
            is Outcome.Success -> {
                if (r.data.response.secondFactor) {
                    state.update { it.copy(passkeyInsteadOfCode = r.data.passkeyInsteadOfCode) }
                }
                afterResponse(r.data.response, username, withCode)
            }
            is Outcome.Failure -> state.update {
                it.copy(
                    login = if (r.notBrickInventory) Operation.Failed(Message.Resource(R.string.setup_not_brickinventory)) else failed(r),
                    // 401 without a second factor: name or password; offline or a server error says nothing about them.
                    refused = RefusedField.CREDENTIALS.takeIf { r is Outcome.Failure.Rejected },
                )
            }
        }
    }

    /** [withCode]: a second factor was sent along; then a no from the server is an error. */
    private suspend fun afterResponse(response: Login, user: String, withCode: Boolean) {
        // Into a local variable: the model lives in core-model, and across the
        // module boundary Kotlin does not check `!= null` for the call below it.
        val newToken = response.token
        // The same answer for a wrong password, an unknown name and a missing factor: the sentence stays neutral.
        val refused = Message.Resource(R.string.login_refused)
        when {
            response.secondFactor -> state.update {
                it.copy(
                    codeNeeded = true,
                    login = Operation.Failed(if (withCode) response.error?.let(Message::Text) ?: refused else refused),
                    // Without a code sent the server only asks for one; nothing typed was wrong yet.
                    refused = RefusedField.CODE.takeIf { withCode }
                )
            }
            response.success && newToken != null -> {
                page.steps.loggedIn(newToken, response.user ?: user, response.admin)
                state.update { it.copy(codeNeeded = false, passkeyInsteadOfCode = false, login = Operation.Done) }
            }
            else -> state.update {
                it.copy(login = Operation.Failed(response.error?.let(Message::Text) ?: Message.Resource(R.string.err_login_failed)))
            }
        }
    }

    /**
     * null if it does not continue; the state already says why in that case. The rpId must be the host of the
     * configured address (PasskeyOrigin), and the address must not change until the answer: otherwise
     * the signature would go to a different server than the one whose options were checked.
     */
    private suspend fun fetchPasskey(purpose: String, query: PasskeyQuery): JsonObject? {
        state.update { it.copy(login = Operation.Running, refused = null) }
        val address = store.serverUrlNow()
        val options = when (val o = account.passkeyOptions(purpose)) {
            is Outcome.Success -> o.data.takeIf { it.isNotEmpty() } ?: return passkeyFailed(Message.Resource(R.string.login_passkey_error))
            is Outcome.Failure -> return passkeyFailed(errorMessage(o))
        }
        if (store.serverUrlNow() != address) return passkeyFailed(Message.Resource(R.string.login_passkey_error))
        when (origin.check(options, address)) {
            RpIdFinding.MATCHES -> Unit
            RpIdFinding.MISSING -> return passkeyFailed(Message.Resource(R.string.login_passkey_rpid_missing))
            RpIdFinding.FOREIGN -> return passkeyFailed(Message.Resource(R.string.login_passkey_rpid_foreign, listOf(origin.host(address))))
        }
        val outcome = query.fetch(options.toString())
        if (store.serverUrlNow() != address) return passkeyFailed(Message.Resource(R.string.login_passkey_error))
        return when (val e = outcome) {
            is PasskeyResult.Response -> catchUnlessCancelled { Json.parseToJsonElement(e.json).jsonObject }.getOrNull()
                ?: passkeyFailed(Message.Resource(R.string.login_passkey_error))
            PasskeyResult.Cancelled -> passkeyFailed(null)
            PasskeyResult.NoPasskey -> passkeyFailed(Message.Resource(R.string.login_passkey_none))
            is PasskeyResult.Failure -> passkeyFailed(passkeyFailureMessage(e.reason))
        }
    }

    private fun passkeyFailed(sentence: Message?): JsonObject? {
        state.update { it.copy(login = ended(sentence)) }
        return null
    }

    private fun tokenScope() = if (state.value.fullAccess) TOKEN_SCOPE_FULL else TOKEN_SCOPE_APP
}
