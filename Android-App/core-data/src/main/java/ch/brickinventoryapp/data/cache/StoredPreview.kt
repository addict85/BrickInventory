package ch.brickinventoryapp.data.cache

/** A stored thumbnail, and the server's ETag of it for a conditional request. */
internal class StoredPreview(val bytes: ByteArray, val tag: String?) {
    /** The content of the file, before it is encrypted. */
    fun toFile(): ByteArray {
        val t = tag?.toByteArray()?.takeIf { it.isNotEmpty() && it.size <= MAX_TAG } ?: return bytes
        return TAGGED + t.size.toByte() + t + bytes
    }

    companion object {
        /**
         * Starts a thumbnail that has an ETag, followed by its length in one byte and the ETag itself. No image format
         * starts like this, so files without it (older versions, servers without ETag) stay readable.
         */
        private val TAGGED = "BIM-ETAG".toByteArray()
        private const val MAX_TAG = 255

        fun from(raw: ByteArray): StoredPreview {
            val start = TAGGED.size + 1
            if (raw.size < start || !raw.copyOf(TAGGED.size).contentEquals(TAGGED)) return StoredPreview(raw, null)
            val end = start + raw[TAGGED.size].toUByte().toInt()
            return StoredPreview(raw.copyOfRange(end, raw.size), String(raw, start, end - start))
        }
    }
}
