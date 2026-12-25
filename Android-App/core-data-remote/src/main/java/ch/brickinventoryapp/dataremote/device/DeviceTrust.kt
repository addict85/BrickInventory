package ch.brickinventoryapp.dataremote.device

import android.content.SharedPreferences
import androidx.core.content.edit
import ch.brickinventoryapp.dataremote.LegacyNames
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.TrustCipher
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import javax.inject.Inject
import javax.inject.Singleton

private const val ENABLED_MARKER = LegacyNames.ENABLED_MARKER

/**
 * Whom this device trusts: remembered pins, pins held from a scanned code and the switch for user CAs. In the
 * synchronous trust file of [DeviceMirror], because every connection setup asks. One instance per process: the pins held from a
 * code live only in memory. The key of the entries works locked, so the set also carries a seal under a key that
 * works only unlocked ([TRUST_SEAL]): checked at the first unlocked access, a broken seal drops every entry. What
 * cannot be sealed right now is therefore held in memory and never touches the file ([sealHeld]).
 */
@Singleton
public class DeviceTrust @Inject constructor(
    mirror: DeviceMirror,
    private val trustCipher: TrustCipher,
) : NetworkTrust {
    public companion object {
        /** Plaintext of older versions; read only for the one-time takeover. */
        public const val USER_CA: String = LegacyNames.USER_CA
        public const val USER_CA_SECRET: String = LegacyNames.USER_CA_SECRET

        /** Set as soon as the default „user CAs off“ has been applied once. */
        public const val USER_CA_FROM_APPLIED: String = LegacyNames.USER_CA_OFF_APPLIED

        /** Plaintext of older versions, like [USER_CA]; at the same time the binding of the ciphertext. */
        public const val PIN_PREFIX: String = "pin:"

        /** Older versions: host and port in the name. Read only until the takeover ([PIN_NAME_PREFIX]). */
        public const val PIN_SECRET_PREFIX: String = LegacyNames.PIN_SECRET_PREFIX

        /** The name from TrustCipher.name(): whoever reads the file does not learn the server. */
        public const val PIN_NAME_PREFIX: String = "pin_n:"

        /** Set after the takeover: plaintext that appears afterwards is only deleted. */
        public const val TRUST_ADOPTED: String = LegacyNames.TRUST_ADOPTED

        /** TrustCipher.seal over every trust entry; missing or wrong, the entries count as planted. */
        public const val TRUST_SEAL: String = LegacyNames.TRUST_SEAL
    }

    private val designMirror by mirror.prefs

    // Opening the trust file moves what older versions kept in the design mirror, before anything reads it.
    private val trustStore: SharedPreferences by lazy { mirror.trust.value.also { moveTrustEntries(designMirror, it) } }

    private val userCaListener = CopyOnWriteArrayList<() -> Unit>()
    private val retained = ConcurrentHashMap<String, String>()
    private val retainedLeaf = ConcurrentHashMap<String, String>()

    /** Pins that count but are not in the file yet: the device is locked, or the keystore refuses. */
    private val unsecured = ConcurrentHashMap<String, String>()

    /** User CAs are off although the file may still say on; like [unsecured], waiting for the seal key. */
    @Volatile private var userCaWithdrawn = false

    /**
     * Once before the first connection setup (TokenStore waits for it): user CAs off even if an older version had
     * them on (asked again on the first TLS error, CertificateQuestion), plaintext taken over, pins of older versions
     * moved from host-and-port names to derived names (unnameable ones stay and apply until the next start), the
     * abolished cleartext switch removed.
     */
    @Synchronized
    internal fun prepare() {
        checkSeal()
        if (!trustStore.getBoolean(USER_CA_FROM_APPLIED, false)) {
            userCaWithdrawn = true
            sealHeld()
        }
        trustAdoptPlaintext()
        val oldNames = trustStore.all.filterKeys { it.startsWith(PIN_SECRET_PREFIX) }
        val moved = oldNames.keys.mapNotNull { k -> pinEntry(k.removePrefix(PIN_SECRET_PREFIX))?.let { k to it } }.toMap()
        if (moved.isNotEmpty()) {
            write(
                put = moved.filterValues { !trustStore.contains(it) }.map { (k, entry) -> entry to oldNames[k].toString() }.toMap(),
                remove = moved.keys,
            )
        }
        designMirror.edit { PlaintextRemainder.MIRROR.forEach { remove(it) } }
    }

    /** After switching the user CAs and before a pin from the code: new TLS context, open connections gone (client/ServerClient). */
    override fun onUserCaSwitch(listener: () -> Unit) { userCaListener += listener }

    /**
     * Do the clients of the own server also trust user-installed CAs
     * (util/ServerTrust.kt)? Per device and synchronous: asked on every
     * connection setup.
     */
    override fun userCaAllowed(): Boolean {
        checkSeal()
        trustAdoptPlaintext()
        if (userCaWithdrawn) return false
        val secret = trustStore.getString(USER_CA_SECRET, null) ?: return false
        return trustCipher.decrypt(secret, USER_CA) == ENABLED_MARKER
    }

    // If „on“ cannot be encrypted and sealed, the switch stays off: better to ask again
    // than to store a permission nobody can check.
    override fun setUserCa(on: Boolean) {
        synchronized(this) {
            checkSeal()
            trustAdoptPlaintext()
            val secret = if (on) trustCipher.encrypt(ENABLED_MARKER, USER_CA) else null
            userCaWithdrawn = secret == null || !write(put = mapOf(USER_CA_SECRET to secret))
            sealHeld()
        }
        userCaListener.forEach { it() }
    }

    @Volatile private var trustChecked = false

    /**
     * Take over plaintext pins and switches of older versions once, encrypted, and delete them. Afterwards
     * the mark shows: plaintext that appears later was not written by the app and is discarded, not taken
     * over. If encrypting or sealing fails, the plaintext stays and does not count — the next read attempts it again.
     */
    @Synchronized
    private fun trustAdoptPlaintext() {
        if (trustChecked) return
        val old = trustStore.all.filterKeys { it == USER_CA || it.startsWith(PIN_PREFIX) }
        val newValue: Map<String, String> = if (trustStore.getBoolean(TRUST_ADOPTED, false)) {
            emptyMap()
        } else {
            trustCipher.encryptedLegacyStock(old) ?: return
        }
        if (!write(put = newValue, remove = old.keys, mark = TRUST_ADOPTED)) return
        trustChecked = true
    }

    /** Where the pin for [key] lies; null if the pins' key is not working right now. */
    internal fun pinEntry(key: String): String? = trustCipher.pinEntry(key)

    // Pins per host and port (util/ServerTrust.kt); the held one (holdBefore) goes first.
    // An unreadable ciphertext is no pin: the connection counts as first contact, the
    // user confirms anew. A pin that cannot be encrypted or sealed applies from memory
    // ([unsecured]), never in plaintext or unsealed on disk.
    override fun pin(key: String): String? = retained[key] ?: rememberedPin(key)
    public fun rememberedPin(key: String): String? {
        checkSeal()
        trustAdoptPlaintext()
        unsecured[key]?.let { return it }
        val secret = pinEntry(key)?.let { trustStore.getString(it, null) }
            ?: trustStore.getString(PIN_SECRET_PREFIX + key, null) ?: return null
        return trustCipher.decrypt(secret, PIN_PREFIX + key)
    }

    // Checked before the pin is held, or a broken seal found just then would take the new pin along.
    @Synchronized
    override fun rememberPin(key: String, fingerprint: String) {
        checkSeal()
        trustAdoptPlaintext()
        unsecured[key] = fingerprint
        sealHeld()
        retained.remove(key)
    }

    @Volatile private var sealChecked = false

    /**
     * Once per process, at the first access the seal key works for (unlocked): a set that does not match its seal
     * was written by whoever holds only the locked key, so every pin and the user-CA switch go and the user confirms
     * anew. Locked, the entries apply unchecked until then: TLS cannot wait for an unlock.
     */
    @Synchronized
    private fun checkSeal() {
        if (!sealChecked) {
            val fits = trustStore.sealFits(trustCipher) ?: return
            sealChecked = true
            if (!fits) {
                AppLog.warning("Trust", "Pins and user-CA switch do not match their seal; they are dropped")
                trustStore.edit {
                    trustStore.trustEntries().keys.forEach { remove(it) }
                    remove(TRUST_SEAL)
                    putBoolean(TRUST_ADOPTED, true)
                }
                // A leaf recorded meanwhile may have come over a connection only a planted pin let through.
                unsecured.clear()
                userCaListener.forEach { it() }
            }
        }
        sealHeld()
    }

    /**
     * Writes what is held in memory, once the seal key works. Locked it stays there: a file changed without its
     * seal counts as planted, and one leaf a background job recorded would cost every pin at the next start.
     */
    private fun sealHeld() {
        val held = unsecured.toMap()
        val withdrawn = userCaWithdrawn
        if (held.isEmpty() && !withdrawn) return
        val put = held.entries.associate { (key, fingerprint) ->
            val entry = pinEntry(key) ?: return
            entry to (trustCipher.encrypt(fingerprint, PIN_PREFIX + key) ?: return)
        }
        val remove = held.keys.map { PIN_SECRET_PREFIX + it } + if (withdrawn) listOf(USER_CA, USER_CA_SECRET) else emptyList()
        if (!write(put, remove.toSet(), mark = if (withdrawn) USER_CA_FROM_APPLIED else null)) return
        held.forEach { (key, fingerprint) -> unsecured.remove(key, fingerprint) }
        userCaWithdrawn = false
    }

    /**
     * The only write of trust entries after [checkSeal]: entries and seal in one edit, so a process killed in
     * between leaves the old set or the new one. False and nothing written while the seal cannot be made, nor over
     * a set not checked yet: a device unlocked in just this moment must not get a planted entry sealed.
     */
    private fun write(put: Map<String, String>, remove: Set<String> = emptySet(), mark: String? = null): Boolean {
        val before = trustStore.trustEntries()
        val after = before - remove + put
        if (after != before && !sealChecked) return false
        val seal = if (after == before) null else trustCipher.seal(after) ?: return false
        trustStore.edit {
            remove.forEach { remove(it) }
            put.forEach { (k, v) -> putString(k, v) }
            if (mark != null) putBoolean(mark, true)
            if (seal != null) putString(TRUST_SEAL, seal)
        }
        return true
    }

    // New TLS context, empty connection pool: a reused or
    // resumed connection never checked the pin from the code.
    public fun holdBefore(key: String, fingerprint: String) {
        retained[key] = fingerprint
        userCaListener.forEach { it() }
    }
    override fun fromCode(key: String): Boolean = retained.containsKey(key)

    // Like holdBefore: a resumed connection would never show the leaf to the comparison.
    public fun holdLeafBefore(key: String, leaf: String) {
        retainedLeaf[key] = leaf
        userCaListener.forEach { it() }
    }
    override fun codeLeaf(key: String): String? = retainedLeaf[key]
    public fun forgetRetained(key: String) {
        retained.remove(key)
        retainedLeaf.remove(key)
    }
}

/** Where the pin for [key] lies; null if the pins' key is not working right now. */
private fun TrustCipher.pinEntry(key: String): String? =
    name(DeviceTrust.PIN_PREFIX + key)?.let { DeviceTrust.PIN_NAME_PREFIX + it }

/** The encrypted entries for an older version's plaintext; null as soon as one cannot be encrypted. */
private fun TrustCipher.encryptedLegacyStock(old: Map<String, *>): Map<String, String>? {
    val newValue = mutableMapOf<String, String>()
    for ((k, v) in old) {
        when {
            k == DeviceTrust.USER_CA && v == true ->
                newValue[DeviceTrust.USER_CA_SECRET] = encrypt(ENABLED_MARKER, DeviceTrust.USER_CA) ?: return null
            k.startsWith(DeviceTrust.PIN_PREFIX) && v is String ->
                newValue[pinEntry(k.removePrefix(DeviceTrust.PIN_PREFIX)) ?: return null] = encrypt(v, k) ?: return null
        }
    }
    return newValue
}

/**
 * Moves every trust key from the design mirror into the trust file: as is, so the seal stays valid. The target
 * is written first and an entry already there wins, so a stop between the two writes only repeats the move.
 */
internal fun moveTrustEntries(from: SharedPreferences, to: SharedPreferences) {
    val moving = from.all.filterKeys(::isTrustKey)
    if (moving.isEmpty()) return
    to.edit(commit = true) {
        for ((k, v) in moving) {
            if (to.contains(k)) continue
            when (v) {
                is String -> putString(k, v)
                is Boolean -> putBoolean(k, v)
            }
        }
    }
    from.edit(commit = true) { moving.keys.forEach { remove(it) } }
}

private fun isTrustKey(key: String): Boolean =
    key in setOf(
        DeviceTrust.USER_CA,
        DeviceTrust.USER_CA_SECRET,
        DeviceTrust.USER_CA_FROM_APPLIED,
        DeviceTrust.TRUST_ADOPTED,
        DeviceTrust.TRUST_SEAL,
    ) ||
        key.startsWith(DeviceTrust.PIN_PREFIX) ||
        key.startsWith(DeviceTrust.PIN_SECRET_PREFIX) ||
        key.startsWith(DeviceTrust.PIN_NAME_PREFIX)

/** Every entry that grants trust, in any format an earlier version wrote. */
internal fun SharedPreferences.trustEntries(): Map<String, String> = all
    .filterKeys {
        it == DeviceTrust.USER_CA || it == DeviceTrust.USER_CA_SECRET || it.startsWith(DeviceTrust.PIN_PREFIX) ||
            it.startsWith(DeviceTrust.PIN_SECRET_PREFIX) || it.startsWith(DeviceTrust.PIN_NAME_PREFIX)
    }
    .mapValues { it.value.toString() }

/** Whether the seal covers exactly these entries (none need no seal); null while the seal key does not work. */
private fun SharedPreferences.sealFits(cipher: TrustCipher): Boolean? {
    val entries = trustEntries()
    if (entries.isEmpty()) return true
    val expected = cipher.seal(entries) ?: return null
    val stored = getString(DeviceTrust.TRUST_SEAL, null) ?: return false
    return MessageDigest.isEqual(expected.toByteArray(), stored.toByteArray())
}
