package ch.brickinventoryapp.data.util

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.InputStream

/**
 * A body without a length (chunked) is read only up to the limit: a hostile share server streaming forever
 * must not fill the app's memory (AS-5).
 *
 * Counter-check (seen red 13.12.2026): readAtMost() as `input.readBytes().takeIf { it.size <= limit }` → red
 * „an endless body stops at the limit“ (the stream reports reading far past the limit).
 */
class CappedReadTest {

    /** Bytes forever; fails the test once someone reads far beyond what the limit allows. */
    private class Endless(private val allowed: Long) : InputStream() {
        private var read = 0L
        override fun read(): Int = if (++read > allowed) throw AssertionError("read $read bytes, past the limit") else 1
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (read + len > allowed) throw AssertionError("read ${read + len} bytes, past the limit")
            read += len
            return len
        }
    }

    @Test
    fun `an endless body stops at the limit`() {
        assertNull(readAtMost(Endless(allowed = 1024L * 1024), limit = 1000L * 1000))
    }

    @Test
    fun `a body within the limit comes back whole, one past it not at all`() {
        val body = ByteArray(40_000) { it.toByte() }
        assertArrayEquals(body, readAtMost(ByteArrayInputStream(body), limit = 40_000))
        assertNull(readAtMost(ByteArrayInputStream(body), limit = 39_999))
    }
}
