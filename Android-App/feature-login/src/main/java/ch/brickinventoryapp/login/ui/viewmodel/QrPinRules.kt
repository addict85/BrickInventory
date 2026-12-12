package ch.brickinventoryapp.login.ui.viewmodel

import ch.brickinventoryapp.dataapi.session.LoginStore
import ch.brickinventoryapp.model.address.AddressError
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.PinStore
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.pinKey
import kotlinx.coroutines.flow.first
import javax.inject.Inject

/**
 * Which key from a QR code may count, and when. Apart from the pairing and free of page state,
 * so that the rules a planted code must fail stand in one place, and the setup screen asks
 * exactly these rules before the pairing starts.
 */
internal class QrPinRules @Inject constructor(
    private val store: LoginStore,
    private val systemRoots: SystemRoots,
    private val addresses: AddressRules,
    private val question: CertificateQuestion,
) {
    /**
     * Why the code is not accepted, as a sentence; null if it is valid. A foreign
     * key from the code only counts when typed off (mustTypeIn), otherwise the
     * attacker's pin would stay remembered.
     */
    fun qrRejected(serverUrl: String, newValue: String, fingerprint: String?, input: String?): Int? {
        when (addresses.addressError(serverUrl, addresses.development)) {
            null -> Unit
            AddressError.PLAINTEXT -> return R.string.setup_qr_plaintext_declined
            else -> return R.string.setup_invalid_qr
        }
        if (fingerprint == null || pinKey(newValue) == null || !mustTypeIn(newValue, fingerprint) ||
            Transcript.confirmed(input, fingerprint)
        ) {
                return null
            }
        return if (previousPin(newValue, fingerprint) != null) {
            R.string.setup_qr_pin_switch_declined
        } else {
            R.string.setup_qr_pin_type_declined
        }
    }

    /**
     * The remembered pin for the address, if it deviates from [fingerprint] —
     * then the setup screen asks (old/new) before signing in.
     */
    fun previousPin(serverUrl: String, fingerprint: String?): String? {
        if (fingerprint == null) return null
        val key = pinKey(addresses.normalize(serverUrl)) ?: return null
        return store.rememberedPin(key)?.takeIf { it != fingerprint }
    }

    /**
     * Must the code's fingerprint from the web app be typed off? Without typing it off,
     * only the already confirmed pin or a system root applies: its chain must
     * be publicly valid anyway, a foreign key from the code need not be.
     */
    fun mustTypeIn(serverUrl: String, fingerprint: String?): Boolean {
        if (fingerprint == null) return false
        val key = pinKey(addresses.normalize(serverUrl)) ?: return false
        val wanted = store.rememberedPin(key)
        return if (wanted != null) wanted != fingerprint else !systemRoots.contains(fingerprint)
    }

    /**
     * Does adopting the code make the app trust this server for good? With no pin yet, a code's `fp` or `leaf`
     * becomes the pin without a typed fingerprint once the server shows exactly that key, so the dialog must say so.
     */
    fun newTrust(serverUrl: String, fingerprint: String?, leaf: String?): Boolean {
        if (fingerprint == null && leaf == null) return false
        val key = pinKey(addresses.normalize(serverUrl)) ?: return false
        return store.rememberedPin(key) == null
    }

    /**
     * A first contact aborts the handshake before the dialog is answered. After
     * the yes the pin applies, the request never went out: a second attempt, instead of
     * showing "no connection" and making the user scan again.
     */
    suspend fun <T> afterCertificateQuestion(
        address: String,
        leaf: String? = null,
        onDeclined: () -> Unit = {},
        fetch: suspend () -> Outcome<T>,
    ): Outcome<T> {
        val r = fetch()
        val key = pinKey(address) ?: return r
        if (r !is Outcome.Failure || question.open.value?.key != key) return r
        // The code just scanned names the server's key: the same comparison as scanning it in the
        // dialog. Only a mismatch leaves the question open, for the user to decide.
        if (leaf != null) question.confirmByLeaf(rememberedPins, leaf)
        question.open.first { it == null }
        if (store.rememberedPin(key) != null) return fetch()
        onDeclined()
        return r
    }

    /** The store's permanent pins as the question sees them; a held pin plays no part in a yes. */
    private val rememberedPins = object : PinStore {
        override fun pin(key: String): String? = store.rememberedPin(key)
        override fun rememberPin(key: String, fingerprint: String) = store.rememberPin(key, fingerprint)
    }
}
