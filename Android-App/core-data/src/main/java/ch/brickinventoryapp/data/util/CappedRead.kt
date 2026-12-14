package ch.brickinventoryapp.data.util

import java.io.ByteArrayOutputStream
import java.io.InputStream

/**
 * Reads [input] into memory, or null once it passes [limit]. A chunked response names no length, so a check of
 * Content-Length alone lets a hostile server stream until the app runs out of memory; this stops at the limit.
 */
internal fun readAtMost(input: InputStream, limit: Long): ByteArray? {
    val content = ByteArrayOutputStream()
    val piece = ByteArray(PIECE_BYTES)
    while (true) {
        val n = input.read(piece)
        if (n < 0) return content.toByteArray()
        if (content.size() + n > limit) return null
        content.write(piece, 0, n)
    }
}

private const val PIECE_BYTES = 16 * 1024
