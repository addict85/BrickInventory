package ch.brickinventoryapp.security

import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Two keys that survive sign-out. [key] works locked, because pins decide on every TLS connection (error = not trusted);
 * [info] only unlocked, since address and name reveal the account, hence three outcomes ([openDetail]). [info] also
 * seals the pin set ([seal]): what the locked key can write, only the unlocked one can vouch for.
 * Both hand out a fresh array per call, zeroed after use.
 */
public class TrustCipher(
    info: (() -> ByteArray)? = null,
    key: () -> ByteArray,
) {
    private val cipher = StoreCipher(key)
    private val trust = key
    private val info: () -> ByteArray = info ?: key

    public fun encrypt(value: String, binding: String): String? = runCatching {
        Base64.getEncoder().encodeToString(cipher.encrypt(value.toByteArray(Charsets.UTF_8), PURPOSE + binding))
    }.getOrNull()

    public fun decrypt(saved: String, binding: String): String? = runCatching {
        cipher.decrypt(Base64.getDecoder().decode(saved), PURPOSE + binding)?.toString(Charsets.UTF_8)
    }.getOrNull()

    /**
     * A name for an entry that reveals nothing about [binding] (e.g. host and port of a
     * pin). HMAC under a dedicated, derived key; null if the Keystore can't do it.
     */
    public fun name(binding: String): String? = runCatching {
        val base = trust()
        val nameKey = try { hmac(base, NAMES) } finally { base.fill(0) }
        try {
            Base64.getUrlEncoder().withoutPadding().encodeToString(hmac(nameKey, binding)).take(NAME_LENGTH)
        } finally {
            nameKey.fill(0)
        }
    }.getOrNull()

    /** null if the key isn't working right now (locked): then nothing is stored. */
    public fun encryptDetail(value: String, binding: String): String? = runCatching {
        val k = info()
        Base64.getEncoder().encodeToString(StoreCipher { k }.encrypt(value.toByteArray(Charsets.UTF_8), INFO + binding))
    }.getOrNull()

    /** Readable, gone (altered, bound to something else, different key), or locked (try again later). */
    public fun openDetail(saved: String, binding: String): VaultFinding {
        // The key outside the check: if it just can't work right now, the value isn't gone.
        val k = runCatching { info() }.getOrElse { return VaultFinding.LockedState }
        val raw = runCatching { Base64.getDecoder().decode(saved) }.getOrElse { return VaultFinding.Gone }
        return StoreCipher { k }.decrypt(raw, INFO + binding)
            ?.let { VaultFinding.Readable(it.toString(Charsets.UTF_8)) } ?: VaultFinding.Gone
    }

    /**
     * HMAC over the whole set of trust entries under a key derived from [info]; null while that key does not work
     * (locked). Length-prefixed and sorted, so no two different sets give the same text.
     */
    public fun seal(entries: Map<String, String>): String? = runCatching {
        val base = info()
        val sealKey = try { hmac(base, SEAL) } finally { base.fill(0) }
        try {
            val text = entries.toSortedMap().entries.joinToString("\n") { (k, v) -> "${k.length}:$k=${v.length}:$v" }
            Base64.getEncoder().encodeToString(hmac(sealKey, text))
        } finally {
            sealKey.fill(0)
        }
    }.getOrNull()

    private companion object {
        const val PURPOSE = LegacyNames.TRUST_BINDING
        const val SEAL = LegacyNames.SEAL_BINDING
        const val INFO = LegacyNames.DETAIL_BINDING
        const val NAMES = LegacyNames.NAME_BINDING

        /** 22 Base64url characters are 132 bits: enough that two servers never get the same name. */
        const val NAME_LENGTH = 22

        fun hmac(key: ByteArray, text: String): ByteArray = Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(key, "HmacSHA256"))
            doFinal(text.toByteArray(Charsets.UTF_8))
        }
    }
}
