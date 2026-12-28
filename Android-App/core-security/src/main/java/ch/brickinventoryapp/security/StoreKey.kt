package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The key of the local stores (inventory, response cache, widget): 32 random bytes, wrapped on disk only by the
 * Keystore ([vault], its own alias). One Keystore call per process instead of one per file; encryption itself happens
 * in software with a key that is only readable in the app's memory. One derived key per purpose ([forTarget]).
 */
public class StoreKey(private val file: File, private val vault: TokenEncryption) {
    @Volatile private var known: ByteArray? = null

    /** Just newly created: whatever was encrypted with an earlier key is no longer readable. */
    @Volatile public var newCreated: Boolean = false
        private set

    // Callers get a copy: forgetInMemory() overwrites the cached bytes, and an encryption
    // running at that moment must not end up under an all-zero key. Whoever takes it
    // zeroes it after use, or the master key lingers on the heap until GC.
    @Synchronized
    public fun fetch(): ByteArray = (known ?: load()).copyOf()

    private fun load(): ByteArray {
        if (file.isFile) {
            val wrapped = file.readText().trim()
            // Hex only as a byte buffer that is zeroed here: a String could never be wiped.
            val hex = vault.openBytes(wrapped)
            if (hex != null) {
                try {
                    hexToBytes(hex)?.let {
                        if (vault.stale(wrapped)) wrapNew(hex)
                        known = it
                        return it
                    }
                } finally {
                    hex.fill(0)
                }
            }
            // Gone: create anew. Locked threw above; that must not tear down the database with the outbox.
        }
        val newValue = ByteArray(LENGTH).also(SecureRandom()::nextBytes)
        val hex = bytesToHex(newValue)
        // Same as when reading: a Keystore that doesn't encrypt while locked means „later“.
        val wrapped = try {
            catchUnlessCancelled { vault.encryptBytes(hex) }.getOrElse { throw IOException(VAULT_NOT_READY, it) }
        } finally {
            hex.fill(0)
        }
        write(wrapped)
        newCreated = true
        known = newValue
        return newValue
    }

    private fun write(wrapped: String) {
        file.parentFile?.mkdirs()
        file.replaceText(wrapped)
    }

    /**
     * A key under the weaker vault of earlier versions is moved, on the first readable access, under the one
     * that only works unlocked. The same key, just wrapped differently: the stores stay readable. If that
     * fails (locked), on the next access. The old alias only goes once the new wrapping is on disk.
     */
    private fun wrapNew(hex: ByteArray) {
        catchUnlessCancelled { write(vault.encryptBytes(hex)) }
            .onSuccess { catchUnlessCancelled { vault.forgetLegacyStock() } }
            .onFailure { AppLog.warning("Store", "Store key not re-wrapped", it) }
    }

    /**
     * Wraps the same key anew under the vault's current mode (StrictLock); unlike [wrapNew] a failure
     * reaches the caller, who switched the mode and must switch it back. Without a key file there is nothing to move.
     */
    @Synchronized
    public fun rewrap() {
        if (!file.isFile) return
        val hex = vault.openBytes(file.readText().trim()) ?: throw IOException("Store key unreadable")
        try {
            val wrapped = catchUnlessCancelled { vault.encryptBytes(hex) }.getOrElse { throw IOException(VAULT_NOT_READY, it) }
            write(wrapped)
        } finally {
            hex.fill(0)
        }
    }

    /**
     * Device locked: drop the key from memory. The next access reads it from disk again,
     * which the Keystore only allows unlocked (onlyUnlocked); until then it throws IOException
     * like any locked access. An open database keeps its own copy until it is closed.
     */
    @Synchronized
    public fun forgetInMemory() {
        known?.fill(0)
        known = null
    }

    /** Counts the renewals; whoever holds a derived key notices this way that it has gone stale. */
    @Volatile public var state: Long = 0
        private set

    private val beforeRenewal = CopyOnWriteArrayList<() -> Unit>()

    /** For stores that hold the key longer than one access (the database): close it and drop it. */
    public fun beforeRenewal(listener: () -> Unit) { beforeRenewal += listener }

    /**
     * Crypto-shredding on sign-out: a new key makes everything unreadable that was
     * encrypted with the old one, including deleted remnants on flash. Under the lock, so that
     * nobody reopens with the old key in between.
     */
    @Synchronized
    public fun renew() {
        beforeRenewal.forEach { it() }
        file.delete()
        runCatching { vault.forgetNow() }
        known?.fill(0)
        known = null
        state++
        // Locked, the new one is only created on the next access: a sign-out in the background
        // should not fail just because the device isn't letting anything be encrypted right now.
        catchUnlessCancelled { fetch().fill(0) }
    }

    /** Derived with HMAC-SHA256: database and files don't share a key. */
    public fun forTarget(purpose: String): ByteArray = derive(fetch(), purpose)

    private companion object {
        const val LENGTH = 32
        private const val DIGITS = "0123456789abcdef"

        /** ASCII hex as stored by every earlier version; parsed without an intermediate String. */
        fun hexToBytes(hex: ByteArray): ByteArray? {
            if (hex.size != LENGTH * 2) return null
            val nibbles = IntArray(hex.size) { DIGITS.indexOf(hex[it].toInt().toChar()) }
            if (nibbles.any { it < 0 }) return null.also { nibbles.fill(0) }
            return ByteArray(LENGTH) { (nibbles[it * 2] shl 4 or nibbles[it * 2 + 1]).toByte() }.also { nibbles.fill(0) }
        }

        fun bytesToHex(key: ByteArray): ByteArray = ByteArray(key.size * 2) {
            val b = key[it / 2].toInt()
            DIGITS[if (it % 2 == 0) b shr 4 and 0xf else b and 0xf].code.toByte()
        }
    }
}

/**
 * Replaces the content in one step: a process or device that ends in between leaves the old content or the new one,
 * never half of it. Synced before the rename, or the file system may keep the new name over empty blocks.
 */
internal fun File.replaceText(text: String) {
    val tmp = File(parentFile, "$name.tmp")
    FileOutputStream(tmp).use {
        it.write(text.toByteArray(Charsets.UTF_8))
        it.fd.sync()
    }
    if (!tmp.renameTo(this)) throw IOException("$name not written")
}

/** HMAC of [purpose] under [key]; [key] is a copy from [StoreKey.fetch] and is zeroed here. */
internal fun derive(key: ByteArray, purpose: String): ByteArray = try {
    // SecretKeySpec keeps its own clone, so zeroing ours does not break the MAC.
    Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(key, "HmacSHA256"))
        doFinal(purpose.toByteArray(Charsets.UTF_8))
    }
} finally {
    key.fill(0)
}

/**
 * AES-256-GCM for the app's files. Format: marker ‖ IV ‖ ciphertext including tag. The binding (purpose and
 * file name) goes in as AAD: a file under a foreign name fails the check instead of being read as the other
 * one. Without a marker a file counts as legacy plaintext; the caller discards it.
 */
public class StoreCipher(
    /** Hands out a fresh array per call: it is zeroed once the cipher holds its own copy. */
    private val key: () -> ByteArray,
) {

    public fun encrypt(plaintext: ByteArray, binding: String): ByteArray {
        val iv = ByteArray(IV_LENGTH).also(SecureRandom()::nextBytes)
        val c = Cipher.getInstance(TRANSFORMATION)
        c.init(Cipher.ENCRYPT_MODE, spec(), GCMParameterSpec(TAG_BITS, iv))
        c.updateAAD(binding.toByteArray(Charsets.UTF_8))
        return ID + iv + c.doFinal(plaintext)
    }

    /** null if the data doesn't originate from here, has been altered, bound differently, or is under a different key. */
    public fun decrypt(data: ByteArray, binding: String): ByteArray? = open(data, ID, binding)

    /**
     * Only for a one-time takeover: the version without binding (marker 1). Whoever
     * reads it this way immediately stores the data newly bound, so no legacy data remains.
     */
    public fun decryptUnbound(data: ByteArray): ByteArray? = open(data, ID_UNBOUND, null)

    // The key outside of runCatching: a locked Keystore (IOException) is not an
    // unreadable ciphertext; read as null, callers would delete the file.
    private fun open(data: ByteArray, identifier: ByteArray, binding: String?): ByteArray? {
        if (data.size <= identifier.size + IV_LENGTH || !data.copyOfRange(0, identifier.size).contentEquals(identifier)) return null
        val k = spec()
        return runCatching {
            val c = Cipher.getInstance(TRANSFORMATION)
            c.init(
                Cipher.DECRYPT_MODE,
                k,
                GCMParameterSpec(TAG_BITS, data, identifier.size, IV_LENGTH)
            )
            if (binding != null) c.updateAAD(binding.toByteArray(Charsets.UTF_8))
            c.doFinal(data, identifier.size + IV_LENGTH, data.size - identifier.size - IV_LENGTH)
        }.getOrNull()
    }

    /** SecretKeySpec clones the bytes; the raw copy goes right away. */
    private fun spec(): SecretKeySpec {
        val raw = key()
        try {
            return SecretKeySpec(raw, "AES")
        } finally {
            raw.fill(0)
        }
    }

    public companion object {
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val IV_LENGTH = 12
        private const val TAG_BITS = 128
        private val ID = byteArrayOf('B'.code.toByte(), 'I'.code.toByte(), 'A'.code.toByte(), 2)
        private val ID_UNBOUND = byteArrayOf('B'.code.toByte(), 'I'.code.toByte(), 'A'.code.toByte(), 1)

        /** Bytes the first read needs to tell a bound ciphertext ([plaintextLength]). */
        public val HEADER_LENGTH: Int = ID.size

        /**
         * The plaintext's length from the ciphertext's [header] and [total] length, without the key: GCM adds a
         * fixed overhead. Unauthenticated, so only for a size hint; null if it is no bound ciphertext.
         */
        public fun plaintextLength(header: ByteArray, total: Long): Long? {
            val overhead = ID.size + IV_LENGTH + TAG_BITS / Byte.SIZE_BITS
            if (header.size < ID.size || !header.copyOfRange(0, ID.size).contentEquals(ID)) return null
            return (total - overhead).takeIf { it >= 0 }
        }
    }
}
