package ch.brickinventoryapp.data.cache

import android.content.Context
import ch.brickinventoryapp.data.LegacyNames
import ch.brickinventoryapp.dataapi.device.PreviewStore
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.StoreKey
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Persistent store of the thumbnails — so that the tables stand without network.
 * Under filesDir instead of cacheDir: Android may empty the cache, and as an LRU paging through
 * the catalog displaced one's own collection.
 */
@Singleton
public class PreviewMemory(
    /** The store folder; a function so that `context` is only asked on first access. */
    private val root: () -> File,
    private val cipher: StoreCipher,
    /** Key of the file names; without it one could compute the name from a known address. */
    private val names: () -> ByteArray,
) : PreviewStore {
    @Inject public constructor(@ApplicationContext context: Context, store: StoreKey) :
        this(
            { File(context.filesDir, LegacyNames.PREVIEW_FOLDER) },
            StoreCipher { store.forTarget(LegacyNames.PREVIEW_PURPOSE) },
            { store.forTarget(LegacyNames.FILE_NAMES_PURPOSE) },
        )

    public companion object {
        /**
         * Upper limit of the store: nobody but us cleans up `filesDir`. 150 MB hold
         * over ten thousand images at about 15 kB per thumbnail.
         */
        public const val MAX_BYTES: Long = 150L * 1024 * 1024

        /**
         * When cleaning up, go down to four fifths instead of working just at the limit
         * every time.
         */
        private const val TARGET_SHARE = 0.8

        /**
         * This is how far warming may fill the store: 80 %. Not the same as
         * [TARGET_SHARE] (how deep cleaning up goes): the last fifth stays for what
         * someone really views, otherwise every real call would trigger a cleanup.
         */
        public const val LIMIT_WARM_UP: Long = MAX_BYTES / 5 * 4

        /**
         * Timestamp for speculatively fetched images, shortly after the epoch: cleanup removes the oldest
         * first, and a warmed image should go before one that was really viewed. It is never fresh: viewed
         * later, it is renewed behind the screen (PreviewRefresh) and so gets a real stamp.
         */
        private const val SPECULATIVE_TIME = 1000L

        /**
         * How long a stored thumbnail is shown without asking the server (PreviewCacheInterceptor). A day: older
         * ones are shown too, but renewed behind it, so an image changed on the server shows on the view after.
         */
        public const val FRESH_MS: Long = 24L * 60 * 60 * 1000

        /** Only thumbnails. The full resolution does not belong here — see [isPreview]. */
        private const val PREVIEW_FEATURE = "thumb"

        /** Subfolder of the store with hashed names; everything else next to it comes from older versions. */
        private const val ENCRYPTED = "v3"
    }

    private val folder: File by lazy {
        val folder = root()
        // A cache: plaintext (files) and v2 (names as SHA-256 of the address) are discarded.
        runCatching { folder.listFiles()?.filter { it.name != ENCRYPTED }?.forEach { it.deleteRecursively() } }
        File(folder, ENCRYPTED).also { it.mkdirs() }
    }

    /**
     * Bytes on disk, counted once on first use and then kept by every write and delete: listing ten thousand files
     * per stored image cost more than the image. Cleanup recounts when it runs, so drift cannot last.
     */
    private val size: AtomicLong by lazy { AtomicLong(runCatching { folder.listFiles()?.sumOf { it.length() } ?: 0L }.getOrDefault(0L)) }

    /**
     * Thumbnails only (proxy with `&thumb=1`, or a stored `_thumb` file): the full resolution is viewed one at a
     * time in the detail and would only crowd the cache for tables.
     */
    public fun isPreview(address: String): Boolean =
        address.contains("${PREVIEW_FEATURE}=1") || address.contains("_$PREVIEW_FEATURE.")

    /**
     * The file name for an address: HMAC-SHA256 with [names], not the bare hash —
     * otherwise a name would reveal whether a known set image lies here.
     */
    private fun key(address: String): String =
        Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(names(), "HmacSHA256")) }
            .doFinal(address.toByteArray()).joinToString("") { "%02x".format(it) }

    private fun file(address: String) = File(folder, key(address))

    /**
     * Does this address already lie here? For warming, without reading the bytes —
     * the only question is whether it needs the network.
     */
    public fun has(address: String): Boolean = file(address).let { it.isFile && it.length() > 0 }

    /** Written (or really viewed, not prewarmed) within [FRESH_MS] before [now]. */
    public fun fresh(address: String, now: Long): Boolean =
        file(address).let { it.isFile && it.length() > 0 && now - it.lastModified() in 0 until FRESH_MS }

    /**
     * The stored bytes — or null if they do not exist. An unreadable file
     * (different key, changed) is deleted, otherwise it would count as present when warming.
     */
    internal fun read(address: String): StoredPreview? {
        val f = file(address)
        if (!f.isFile || f.length() == 0L) return null
        val raw = runCatching { f.readBytes() }.getOrNull() ?: return null
        return cipher.decrypt(raw, binding(f))?.let(StoredPreview::from) ?: run {
            remove(address)
            null
        }
    }

    /** The server says the stored bytes still apply: they count as written now. */
    internal fun confirmed(address: String, now: Long) {
        file(address).takeIf { it.isFile }?.setLastModified(now)
    }

    /** The server no longer has this image, or its file cannot be read. */
    internal fun remove(address: String) {
        val f = file(address)
        // Counted before the delete: a first count afterwards would subtract the file twice.
        val counter = size
        val gone = f.length()
        if (f.delete()) counter.addAndGet(-gone)
    }

    /**
     * Store bytes: first into a side file, then rename — otherwise after an
     * abort a half file would lie there that looks like an image.
     */
    public fun write(address: String, bytes: ByteArray, speculative: Boolean = false, tag: String? = null) {
        if (bytes.isEmpty()) return
        runCatching {
            val counter = size
            val target = file(address)
            val temp = File(folder, "${target.name}.tmp")
            temp.writeBytes(cipher.encrypt(StoredPreview(bytes, tag).toFile(), binding(target)))
            val before = target.length()
            if (!temp.renameTo(target)) {
                temp.delete()
                return@runCatching
            }
            counter.addAndGet(target.length() - before)
            // Prewarmed entries age at once; the reason is at SPECULATIVE_TIME.
            if (speculative) target.setLastModified(SPECULATIVE_TIME)
        }
        if (size.get() > MAX_BYTES) cleanup()
    }

    /** How much lies here? For the settings and the prewarmer's limit, without touching the disk. */
    override fun occupied(): Long = size.get()

    /** Throw everything away — for the button in the settings. */
    override fun clearAll() {
        runCatching { folder.listFiles()?.forEach { it.delete() } }
        size.set(runCatching { folder.listFiles()?.sumOf { it.length() } ?: 0L }.getOrDefault(0L))
    }

    /**
     * Over the limit: throw away the oldest — by the last modification, because many file systems no longer keep
     * the access time. The only place that lists the folder after the first count; it also recounts.
     */
    @Synchronized
    private fun cleanup() {
        runCatching {
            val files = folder.listFiles()?.toList() ?: return
            var sum = files.sumOf { it.length() }
            if (sum > MAX_BYTES) {
                val target = (MAX_BYTES * TARGET_SHARE).toLong()
                for (f in files.sortedBy { it.lastModified() }) {
                    if (sum <= target) break
                    val large = f.length()
                    if (f.delete()) sum -= large
                }
            }
            size.set(sum)
        }
    }
}

/** Purpose and file name as AAD: a file under a foreign name does not count as this image. */
private fun binding(file: File) = "vorschau/${file.name}"
