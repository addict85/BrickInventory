package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.util.PinOutcome
import java.io.File
import java.io.IOException
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * An optional app PIN for devices without a screen lock: there the Keystore key works for anyone holding the phone
 * (TokenVault falls back without the unlocked condition). A key derived from the PIN (PBKDF2) wraps the store key a
 * second time ([PinVault]); wrong tries are counted on disk, slowed down, and the last one erases the local data.
 */
public class AppPin(
    /** Salt, iterations and a check value sealed under the PIN key; present means „on“. */
    private val file: File,
    /** Monotonic milliseconds since the device started; the wall clock can be set forward to skip a wait. */
    uptime: () -> Long,
    /** BOOT_COUNT, because [uptime] starts over with the device; null where the system does not say. */
    devicesStart: () -> Int?,
    attemptsFile: File = File(file.parentFile, file.name + "_attempts"),
    private val iterations: Int = ITERATIONS,
) {
    @Volatile private var key: ByteArray? = null
    private val attempts = PinAttempts(attemptsFile, uptime, devicesStart)

    private val currentKey: ByteArray get() = key?.copyOf() ?: throw IOException(VAULT_NOT_READY)

    /** While [turnOff] re-wraps, new wrappings carry no PIN layer although the PIN file is still there. */
    @Volatile private var unwrapping = false

    public fun enabled(): Boolean = file.isFile

    internal val wraps: Boolean get() = enabled() && !unwrapping

    /** The last try failed, but the erase has not finished ([forget]); then no PIN opens any more. */
    public fun exhausted(): Boolean = enabled() && attempts.failures() >= MAX_ATTEMPTS

    /** On, and the PIN not entered since the app last left the front. */
    public fun locked(): Boolean = enabled() && key == null

    /** Drops the PIN key from memory; the stores close with it (LockWipe). */
    public fun dropKey() {
        key?.fill(0)
        key = null
    }

    /**
     * Opens the store key's outer wrapping for this process. After [PinOutcome.Exhausted] the caller erases what the
     * PIN protected and only then calls [forget]: until that is done the app stays locked, over a process end too.
     */
    @Synchronized
    public fun unlock(pin: String): PinOutcome {
        if (!enabled()) return PinOutcome.Ok
        if (exhausted()) return PinOutcome.Exhausted
        attempts.waitSeconds()?.let { return PinOutcome.Wait(it) }
        val derived = check(file.readText(), pin) ?: return attempts.failed()
        attempts.clear()
        dropKey()
        key = derived
        return PinOutcome.Ok
    }

    /** Sets [pin] and wraps [store] under it; on failure the PIN stays off. */
    @Synchronized
    public fun turnOn(pin: String, repeated: String, store: StoreKey): PinOutcome {
        if (enabled()) return PinOutcome.Ok
        if (!valid(pin) || pin != repeated) return PinOutcome.Invalid
        val salt = ByteArray(SALT_BYTES).also(SecureRandom()::nextBytes)
        val derived = derive(pin, salt, iterations)
        file.parentFile?.mkdirs()
        file.replaceText(listOf(VERSION, b64(salt), iterations.toString(), sealWith(derived.copyOf(), CHECK)).joinToString(";"))
        key = derived
        try {
            store.rewrap()
        } catch (e: IOException) {
            file.delete()
            dropKey()
            throw e
        }
        return PinOutcome.Ok
    }

    /**
     * Needs the right [pin] (counted like [unlock]). The file holds the salt, so it goes only once [store] is written
     * without the PIN: a process end in between leaves a PIN that still opens, never a store nobody can open.
     */
    @Synchronized
    public fun turnOff(pin: String, store: StoreKey): PinOutcome {
        if (!enabled()) return PinOutcome.Ok
        val outcome = unlock(pin)
        if (outcome != PinOutcome.Ok) return outcome
        unwrapping = true
        try {
            store.rewrap()
            forget()
        } finally {
            unwrapping = false
        }
        return PinOutcome.Ok
    }

    /** After [turnOff], or once everything the PIN protected is erased. */
    @Synchronized
    public fun forget() {
        file.delete()
        attempts.clear()
        dropKey()
    }

    internal fun seal(inner: String): String = PREFIX + sealWith(currentKey, inner)

    /** The inner wrapping, null if it was not sealed under this PIN; [IOException] while locked. */
    internal fun open(saved: String): String? = openWith(currentKey, saved.removePrefix(PREFIX))

    public companion object {
        /** Six digits at least: four leave 10 000 tries, fewer than the PBKDF2 cost makes slow. */
        public const val MIN_LENGTH: Int = 6
        public const val MAX_LENGTH: Int = 12

        /** After this many wrong tries in a row the local data is erased. */
        public const val MAX_ATTEMPTS: Int = 10

        /** Wrong tries without a wait; typos should not cost time. */
        public const val FREE_ATTEMPTS: Int = 3

        /** OWASP's PBKDF2-HMAC-SHA256 figure, rounded down for older phones (about a second on API 30). */
        internal const val ITERATIONS = 310_000
        internal const val PREFIX = "p1:"
        private const val VERSION = "1"
        private const val FIELDS = 4
        private const val CHECK = "brickinventory-pin"
        private const val SALT_BYTES = 16
        private const val KEY_BITS = 256
        private const val IV_LENGTH = 12
        private const val TAG_BITS = 128
        private const val FIRST_DELAY_MILLIS = 30_000L
        private const val MAX_DELAY_MILLIS = 15 * 60_000L

        public fun valid(pin: String): Boolean = pin.length in MIN_LENGTH..MAX_LENGTH && pin.all { it in '0'..'9' }

        /** 30 s after the first counted failure, doubling, at most 15 min. */
        internal fun delayMillis(failures: Int): Long {
            if (failures < FREE_ATTEMPTS) return 0
            val doublings = (failures - FREE_ATTEMPTS).coerceAtMost(MAX_SHIFT)
            return (FIRST_DELAY_MILLIS shl doublings).coerceAtMost(MAX_DELAY_MILLIS)
        }

        private const val MAX_SHIFT = 10

        private fun derive(pin: String, salt: ByteArray, iterations: Int): ByteArray {
            val chars = pin.toCharArray()
            val spec = PBEKeySpec(chars, salt, iterations, KEY_BITS)
            try {
                return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
            } finally {
                spec.clearPassword()
                chars.fill('\u0000')
            }
        }

        /** The derived key if [pin] opens the check value in [saved], else null. */
        private fun check(saved: String, pin: String): ByteArray? {
            val parts = saved.split(';')
            if (parts.size != FIELDS || parts[0] != VERSION) return null
            val derived = derive(pin, Base64.getDecoder().decode(parts[1]), parts[2].toInt())
            return if (openWith(derived.copyOf(), parts[3]) == CHECK) derived else null.also { derived.fill(0) }
        }

        private fun b64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

        /** [key] is a copy and is zeroed here. */
        private fun sealWith(key: ByteArray, plaintext: String): String {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            try {
                c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"))
            } finally {
                key.fill(0)
            }
            c.updateAAD(AAD)
            return b64(c.iv + c.doFinal(plaintext.toByteArray(Charsets.UTF_8)))
        }

        /** [key] is a copy and is zeroed here; null if the tag does not match. */
        private fun openWith(key: ByteArray, sealed: String): String? {
            val raw = runCatching { Base64.getDecoder().decode(sealed) }.getOrNull() ?: return null.also { key.fill(0) }
            if (raw.size <= IV_LENGTH) return null.also { key.fill(0) }
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            try {
                c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, raw, 0, IV_LENGTH))
            } finally {
                key.fill(0)
            }
            c.updateAAD(AAD)
            return try {
                String(c.doFinal(raw, IV_LENGTH, raw.size - IV_LENGTH), Charsets.UTF_8)
            } catch (_: AEADBadTagException) {
                null
            }
        }

        private val AAD = "app-pin".toByteArray(Charsets.UTF_8)
    }
}

/** Wrong tries in a row and when the last one came, on disk so that a restart does not reset the wait. */
internal class PinAttempts(
    private val file: File,
    private val uptime: () -> Long,
    private val devicesStart: () -> Int?,
) {
    fun failures(): Int = file.takeIf { it.isFile }?.readText()?.substringBefore(';')?.toIntOrNull() ?: 0

    /** Counts one more wrong try and says what it means for the next. */
    fun failed(): PinOutcome {
        val count = failures() + 1
        record(count)
        if (count >= AppPin.MAX_ATTEMPTS) return PinOutcome.Exhausted
        return waitSeconds()?.let { PinOutcome.Wait(it) } ?: PinOutcome.Wrong(AppPin.MAX_ATTEMPTS - count)
    }

    // In one step: a kill in the middle of a write in place would leave an empty file, and with it a count of zero.
    fun record(count: Int) = file.replaceText("$count;${uptime()};${start()}")

    private fun start(): Int = devicesStart() ?: UNKNOWN_START

    fun clear() {
        file.delete()
    }

    /** Seconds until the next try counts, or null if it counts now. */
    fun waitSeconds(): Long? {
        val count = failures()
        if (count < AppPin.FREE_ATTEMPTS) return null
        val fields = file.readText().split(';')
        val now = uptime()
        var since = fields.getOrNull(1)?.toLongOrNull()
        // The device started anew (or an older version stored the wall clock): how long that took is open, so the
        // whole wait counts from here.
        if (since == null || since > now || fields.getOrNull(2)?.toIntOrNull() != start()) {
            record(count)
            since = now
        }
        val left = since + AppPin.delayMillis(count) - now
        return if (left > 0) (left + MILLIS - 1) / MILLIS else null
    }

    private companion object {
        const val MILLIS = 1000L
        const val UNKNOWN_START = -1
    }
}

/** [inner] with the PIN layer on top while [AppPin.enabled]; a wrapping in the other mode counts as stale. */
public class PinVault(
    private val inner: TokenEncryption,
    private val pin: AppPin,
) : TokenEncryption {
    override fun encrypt(plaintext: String): String = layer(inner.encrypt(plaintext))

    override fun encryptBytes(plaintext: ByteArray): String = layer(inner.encryptBytes(plaintext))

    private fun layer(wrapped: String): String = if (pin.wraps) pin.seal(wrapped) else wrapped

    override fun decrypt(saved: String): String? = (open(saved) as? VaultFinding.Readable)?.plaintext

    override fun open(saved: String): VaultFinding {
        if (!saved.startsWith(AppPin.PREFIX)) return inner.open(saved)
        val unwrapped = try {
            pin.open(saved)
        } catch (_: IOException) {
            return VaultFinding.LockedState
        }
        return unwrapped?.let(inner::open) ?: VaultFinding.Gone
    }

    // Locked throws (IOException) instead of null: StoreKey would read null as „gone“ and make a new key.
    override fun openBytes(saved: String): ByteArray? {
        if (!saved.startsWith(AppPin.PREFIX)) return inner.openBytes(saved)
        return pin.open(saved)?.let(inner::openBytes)
    }

    override fun stale(saved: String): Boolean {
        val sealed = saved.startsWith(AppPin.PREFIX)
        if (sealed != pin.wraps) return true
        if (!sealed) return inner.stale(saved)
        return runCatching { pin.open(saved) }.getOrNull()?.let(inner::stale) ?: false
    }

    override fun forgetLegacyStock(): Unit = inner.forgetLegacyStock()

    override fun forgetNow(): Unit = inner.forgetNow()
}
