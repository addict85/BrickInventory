package ch.brickinventoryapp.login.ui.viewmodel

import ch.brickinventoryapp.login.ui.QrAccount
import ch.brickinventoryapp.model.domain.QrPairing
import ch.brickinventoryapp.model.domain.QrPickupState
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.security.pinKey
import ch.brickinventoryapp.session.qrError
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.ended
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** How often the app asks, after the QR scan, whether the browser has confirmed the pairing. */
internal const val QR_QUERY_MS = 2_000L

/**
 * Signing in with a QR code from the web app: hold the code's keys, ask the browser, show the
 * account, and only then remember the pin. One coroutine runs the whole pairing, so that a held
 * key is valid exactly until it is collected; which key may count at all is [pins]' decision.
 */
internal class QrSignIn(private val page: LoginPage, private val pins: QrPinRules, private val clock: Clock = Clock.System) {
    private val account = page.account
    private val steps = page.steps
    private val store = steps.store
    private val addresses = steps.addresses
    private val state = page.state

    /**
     * Only after the confirmation in the setup screen: the address comes from the code.
     * Address and fingerprint already apply to the first request, but both are only
     * remembered after a successful sign-in.
     */
    fun loginWithQrToken(
        serverUrl: String,
        token: String,
        fingerprint: String? = null,
        leaf: String? = null,
        pinSwitchInput: String? = null,
        device: String = "Android App",
    ) {
        val newValue = addresses.normalize(serverUrl)
        pins.qrRejected(serverUrl, newValue, fingerprint, pinSwitchInput)?.let { sentence ->
            state.update { it.copy(login = Operation.Failed(Message.Resource(sentence))) }
            return
        }
        val key = if (fingerprint != null || leaf != null) pinKey(newValue) else null
        val held = HeldPins(store)
        page.scope.launch {
            state.update { it.copy(login = Operation.Running) }
            if (key != null && fingerprint != null) store.holdBefore(key, fingerprint)
            if (key != null && leaf != null) store.holdLeafBefore(key, leaf)
            // The scanned address is only a pairing target until the browser and the account-yes confirm
            // it (pairQr): a failed or planted code must not redirect the next password sign-in, and a
            // previous server's sign-in must survive a cancel.
            val switch = steps.isLoggedIn && !addresses.sameServer(store.serverUrlNow(), newValue)
            pairingWithSwitch = switch
            try {
                store.pairingTarget(newValue)
                when (val r = pins.afterCertificateQuestion(newValue, leaf, held) { account.qrLogin(token, device) }) {
                    is Outcome.Success -> pairQr(r.data, QrTarget(newValue, key, fingerprint, switch, held))
                    // A rejection without a sentence means here: the code is not valid.
                    is Outcome.Failure -> qrFailed(
                        if (r is Outcome.Failure.Refusal) Message.Resource(R.string.err_qr_login_failed) else errorMessage(r)
                    )
                }
            } finally {
                pairingWithSwitch = false
                store.pairingTarget(null)
                // A no-op after rememberPin; otherwise nothing of the code remains.
                if (key != null) store.forgetRetained(key)
                held.forget()
            }
        }
    }

    /** Where a QR code pairs to and whether that leaves the previous server. */
    private class QrTarget(
        val address: String,
        val key: String?,
        val fingerprint: String?,
        val switch: Boolean,
        val held: HeldPins,
    )

    /** As long as a pairing runs alongside the existing sign-in, its failure is an error (qrFailed). */
    private var pairingWithSwitch = false

    /** The pairing waits for the yes or no to the shown account (LoginUiState.qrAccount). */
    private var qrDecision: CompletableDeferred<Boolean>? = null

    /** The yes or no to the account that the server names after the confirmation in the browser. */
    fun decideQrAccount(adopt: Boolean) {
        qrDecision?.complete(adopt)
    }

    /**
     * The pin is only remembered once the browser confirms the pairing and the shown account has been
     * accepted: a rejected, expired or planted code must leave behind no key and no token. Waiting for the
     * yes stays in this coroutine, so that the held pin is valid until it is collected.
     */
    private suspend fun pairQr(response: QrPairing, target: QrTarget) {
        val pickup = response.pickup
        state.update { it.copy(qrConfirmation = response.code) }
        val preview = waitOnConfirmation(pickup, response.validSeconds) ?: return
        val user = preview.user
        if (user.isNullOrBlank()) {
            qrFailed(Message.Resource(R.string.err_qr_login_failed))
            return
        }
        if (!questionAfterAccount(QrAccount(user, target.address))) {
            account.discardQr(pickup)
            state.update { it.copy(login = Operation.Done) }
            return
        }
        val newToken = preview.token ?: fetchQrToken(pickup) ?: return
        if (target.switch) steps.leavePreviousServer(target.address) else store.saveServerUrl(target.address)
        val key = target.key
        val fingerprint = target.fingerprint
        if (key != null && fingerprint != null) store.rememberPin(key, fingerprint)
        target.held.keep()
        steps.loggedIn(newToken, user, false)
        state.update { it.copy(login = Operation.Done) }
    }

    private suspend fun questionAfterAccount(shown: QrAccount): Boolean {
        val decision = CompletableDeferred<Boolean>().also { qrDecision = it }
        state.update { it.copy(qrConfirmation = null, qrAccount = shown) }
        return try {
            decision.await()
        } finally {
            qrDecision = null
            state.update { it.copy(qrAccount = null) }
        }
    }

    private suspend fun fetchQrToken(pickup: String): String? {
        val sentence = when (val r = account.pickUpQr(pickup)) {
            is Outcome.Success -> r.data.token?.let { return it }
                ?: r.data.error?.let(Message::Text) ?: Message.Resource(R.string.err_qr_login_failed)
            is Outcome.Failure -> errorMessage(r)
        }
        qrFailed(sentence)
        return null
    }

    /**
     * Asks until the browser confirms or rejects the pairing; null means failed,
     * the state then already says why. After the code's deadline the app does not ask further.
     */
    private suspend fun waitOnConfirmation(pickup: String, seconds: Int): QrPickupState? {
        val end = clock.now() + seconds * 1000L
        while (clock.now() < end) {
            when (val r = account.pickUpQr(pickup, preview = true)) {
                is Outcome.Success -> if (r.data.preview || r.data.token != null) {
                    return r.data
                } else if (!r.data.waiting) {
                    return qrFailed(
                        r.data.error?.let(Message::Text) ?: Message.Resource(R.string.err_qr_login_failed)
                    )
                }
                is Outcome.Failure -> return qrFailed(errorMessage(r))
            }
            delay(QR_QUERY_MS)
        }
        return qrFailed(Message.Resource(R.string.err_qr_login_failed))
    }

    /** A second QR attempt after a successful sign-in is not an error (see qrError). */
    private fun qrFailed(sentence: Message): QrPickupState? {
        val alreadyLoggedIn = steps.isLoggedIn && !pairingWithSwitch
        state.update {
            it.copy(
                qrConfirmation = null,
                qrAccount = null,
                login = ended(qrError(alreadyLoggedIn, sentence))
            )
        }
        return null
    }
}
