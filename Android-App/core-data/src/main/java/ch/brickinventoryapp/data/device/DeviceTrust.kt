package ch.brickinventoryapp.data.device

import android.content.SharedPreferences
import androidx.core.content.edit
import ch.brickinventoryapp.data.device.DevicesStore.Companion.PIN_NAME_PREFIX
import ch.brickinventoryapp.data.device.DevicesStore.Companion.PIN_PREFIX
import ch.brickinventoryapp.data.device.DevicesStore.Companion.PIN_SECRET_PREFIX
import ch.brickinventoryapp.data.device.DevicesStore.Companion.TRUST_ADOPTED
import ch.brickinventoryapp.data.device.DevicesStore.Companion.USER_CA
import ch.brickinventoryapp.data.device.DevicesStore.Companion.USER_CA_FROM_APPLIED
import ch.brickinventoryapp.data.device.DevicesStore.Companion.USER_CA_SECRET
import ch.brickinventoryapp.security.TrustCipher
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

// A stored value: installs before the English rename wrote "an", so the marker keeps it.
private const val ENABLED_MARKER = "an"

/**
 * Whom this device trusts: remembered pins, pins held from a scanned code and the switch for user CAs. In the
 * DevicesStore's synchronous mirror, because every connection setup asks; its own class because the takeover
 * of older plaintext and the in-memory pins concern only trust, not display or widget.
 */
internal class DeviceTrust(
    mirror: Lazy<SharedPreferences>,
    private val trustCipher: TrustCipher,
) : NetworkTrust {
    private val designMirror by mirror

    private val userCaListener = CopyOnWriteArrayList<() -> Unit>()
    private val retained = ConcurrentHashMap<String, String>()
    private val retainedLeaf = ConcurrentHashMap<String, String>()
    private val unsecured = ConcurrentHashMap<String, String>()

    /** Once before the first connection setup: user CAs off, plaintext and old pin names taken over. */
    fun prepare() {
        adoptOldCaStatus()
        trustAdoptPlaintext()
        adoptPinNames()
    }

    /** After switching the user CAs and before a pin from the code: new TLS context, open connections gone (client/ServerClient). */
    override fun onUserCaSwitch(listener: () -> Unit) { userCaListener += listener }

    /**
     * Do the clients of the own server also trust user-installed CAs
     * (util/ServerTrust.kt)? Per device and synchronous: asked on every
     * connection setup.
     */
    override fun userCaAllowed(): Boolean {
        trustAdoptPlaintext()
        val secret = designMirror.getString(USER_CA_SECRET, null) ?: return false
        return trustCipher.decrypt(secret, USER_CA) == ENABLED_MARKER
    }

    // If „on“ cannot be encrypted, the switch stays off: better to ask again
    // than to store a permission nobody can check.
    override fun setUserCa(on: Boolean) {
        trustAdoptPlaintext()
        val secret = if (on) trustCipher.encrypt(ENABLED_MARKER, USER_CA) else null
        designMirror.edit { if (secret != null) putString(USER_CA_SECRET, secret) else remove(USER_CA_SECRET) }
        userCaListener.forEach { it() }
    }

    /**
     * Once before the first connection setup (the latch waits for it): user CAs off, even if they were on
     * before. Whoever needs them is asked on the first TLS error (CertificateQuestion) — a silent permission
     * from an older version should not keep applying.
     */
    private fun adoptOldCaStatus() {
        if (designMirror.getBoolean(USER_CA_FROM_APPLIED, false)) return
        designMirror.edit {
            remove(USER_CA)
            remove(USER_CA_SECRET)
            putBoolean(USER_CA_FROM_APPLIED, true)
        }
    }

    @Volatile private var trustChecked = false

    /**
     * Take over plaintext pins and switches of older versions once, encrypted, and delete them. Afterwards
     * the mark shows: plaintext that appears later was not written by the app and is discarded, not taken
     * over. If encrypting fails, the plaintext stays and does not count — the next read attempts it again.
     */
    @Synchronized
    private fun trustAdoptPlaintext() {
        if (trustChecked) return
        val old = designMirror.all.filterKeys { it == USER_CA || it.startsWith(PIN_PREFIX) }
        val newValue: Map<String, String> = if (designMirror.getBoolean(TRUST_ADOPTED, false)) {
            emptyMap()
        } else {
            encryptedLegacyStock(old) ?: return
        }
        designMirror.edit {
            newValue.forEach { (k, v) -> putString(k, v) }
            old.keys.forEach { remove(it) }
            putBoolean(TRUST_ADOPTED, true)
        }
        trustChecked = true
    }

    /** The new entries for the plaintext; null as soon as one cannot be encrypted. */
    private fun encryptedLegacyStock(old: Map<String, *>): Map<String, String>? {
        val newValue = mutableMapOf<String, String>()
        for ((k, v) in old) {
            when {
                k == USER_CA && v == true -> newValue[USER_CA_SECRET] = trustCipher.encrypt(ENABLED_MARKER, USER_CA) ?: return null
                k.startsWith(PIN_PREFIX) && v is String ->
                    newValue[pinEntry(k.removePrefix(PIN_PREFIX)) ?: return null] = trustCipher.encrypt(v, k) ?: return null
            }
        }
        return newValue
    }

    /** Where the pin for [key] lies; null if the pins' key is not working right now. */
    fun pinEntry(key: String): String? =
        trustCipher.name(PIN_PREFIX + key)?.let { PIN_NAME_PREFIX + it }

    /**
     * Pins of older versions carry host and port in the name. The same ciphertext (its binding
     * is the host, not the name) goes under the derived name; what cannot be named
     * stays until the next start and keeps applying until then (rememberedPin).
     */
    @Synchronized
    private fun adoptPinNames() {
        val old = designMirror.all.filterKeys { it.startsWith(PIN_SECRET_PREFIX) }
        if (old.isEmpty()) return
        designMirror.edit {
            for ((k, v) in old) {
                val entry = pinEntry(k.removePrefix(PIN_SECRET_PREFIX)) ?: continue
                if (v is String && !designMirror.contains(entry)) putString(entry, v)
                remove(k)
            }
        }
    }

    // Pins per host and port (util/ServerTrust.kt); the held one (holdBefore) goes first.
    // An unreadable ciphertext is no pin: the connection counts as first contact, the
    // user confirms anew. A pin that cannot be encrypted applies only until the process ends
    // ([unsecured]), never in plaintext on disk.
    override fun pin(key: String): String? = retained[key] ?: rememberedPin(key)
    fun rememberedPin(key: String): String? {
        trustAdoptPlaintext()
        unsecured[key]?.let { return it }
        val secret = pinEntry(key)?.let { designMirror.getString(it, null) }
            ?: designMirror.getString(PIN_SECRET_PREFIX + key, null) ?: return null
        return trustCipher.decrypt(secret, PIN_PREFIX + key)
    }
    override fun rememberPin(key: String, fingerprint: String) {
        trustAdoptPlaintext()
        val entry = pinEntry(key)
        val secret = trustCipher.encrypt(fingerprint, PIN_PREFIX + key)
        if (entry != null && secret != null) {
            designMirror.edit {
                putString(entry, secret)
                remove(PIN_SECRET_PREFIX + key)
            }
            unsecured.remove(key)
        } else {
            unsecured[key] = fingerprint
        }
        retained.remove(key)
    }

    // New TLS context, empty connection pool: a reused or
    // resumed connection never checked the pin from the code.
    fun holdBefore(key: String, fingerprint: String) {
        retained[key] = fingerprint
        userCaListener.forEach { it() }
    }
    override fun fromCode(key: String): Boolean = retained.containsKey(key)

    // Like holdBefore: a resumed connection would never show the leaf to the comparison.
    fun holdLeafBefore(key: String, leaf: String) {
        retainedLeaf[key] = leaf
        userCaListener.forEach { it() }
    }
    override fun codeLeaf(key: String): String? = retainedLeaf[key]
    fun forgetRetained(key: String) {
        retained.remove(key)
        retainedLeaf.remove(key)
    }
}
