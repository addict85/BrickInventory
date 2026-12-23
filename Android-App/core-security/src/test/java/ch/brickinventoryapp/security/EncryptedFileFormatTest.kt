package ch.brickinventoryapp.security

import okio.Buffer
import okio.FileSystem
import okio.Path.Companion.toOkioPath
import okio.buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.EOFException
import java.io.File
import java.io.IOException
import kotlin.random.Random

/**
 * The file format of the encrypted caches below OkHttp and the instruction store: sections of 64 KiB, each bound to
 * name and position, an end marker after every flush. ImageCacheTest and InstructionStoreTest (core-data) check the
 * caches as a whole; this test checks the format at its edges: section boundaries, appending behind them, a broken
 * length, a locked key and random access.
 *
 * Counter-checks (by hand, not run in this change):
 *   A  in Outbox.write the loop `while (buffer.size >= SECTION)` → `if` → red „a file of several sections …“
 *      (a write larger than two sections keeps the rest in memory and the marker lands mid-file);
 *   B  appendingSink starts at 0 instead of the size on disk → red „appending behind a section boundary …“;
 *   C  in Inbox.next the length check removed → red „a broken section length …“ (OutOfMemory or EOF instead);
 *   D  encrypt() without the IOException wrap → red „a locked key fails as IOException …“;
 *   E  jittered() hashes names that carry JITTERED again → red „the listed name points at the file“.
 */
class EncryptedFileFormatTest {

    private val folder = File(System.getProperty("java.io.tmpdir"), "bim-format-${System.nanoTime()}").apply { mkdirs() }
    private val root = folder.toOkioPath()
    private var locked: Exception? = null
    private val cipher = StoreCipher { locked?.let { throw it } ?: ByteArray(32) { 7 } }
    private val fs = EncryptedFileSystem(FileSystem.SYSTEM, cipher, "format")

    @After
    fun tearDown() {
        folder.deleteRecursively()
    }

    /** One write of the whole content, as a caller with its own buffer does: no 8 KiB segments in between. */
    private fun write(name: String, bytes: ByteArray) = fs.sink(root / name).use { it.write(Buffer().write(bytes), bytes.size.toLong()) }

    private fun read(name: String): ByteArray = fs.source(root / name).buffer().use { it.readByteArray() }

    @Test
    fun `a file of several sections reads back whole and lies encrypted`() {
        val content = Random(1).nextBytes(150 * 1024)
        write("large", content)
        assertArrayEquals(content, read("large"))
        val raw = File(folder, "large").readBytes()
        val sample = String(content.copyOfRange(70_000, 70_032), Charsets.ISO_8859_1)
        assertFalse("plaintext on disk", sample in String(raw, Charsets.ISO_8859_1))
    }

    @Test
    fun `appending behind a section boundary continues the file`() {
        val first = Random(2).nextBytes(70 * 1024)
        val second = "the rest".toByteArray()
        write("journal", first)
        fs.appendingSink(root / "journal", mustExist = true).buffer().use { it.write(second) }
        assertArrayEquals(first + second, read("journal"))
    }

    @Test
    fun `a broken section length is refused`() {
        write("broken", "content".toByteArray())
        val raw = File(folder, "broken").readBytes()
        for (length in listOf(0, -1, Int.MAX_VALUE)) {
            File(folder, "broken").writeBytes(Buffer().writeInt(length).write(raw.copyOfRange(4, raw.size)).readByteArray())
            val error = runCatching { read("broken") }.exceptionOrNull()
            // Refused by the check, not by running out of bytes (EOFException) after trusting the length.
            assertTrue("length $length: $error", error is IOException && error !is EOFException)
        }
    }

    @Test
    fun `a locked key fails as IOException so OkHttp drops the entry instead of crashing`() {
        locked = IllegalStateException("Keystore locked")
        val wrapped = runCatching { write("locked", "x".toByteArray()) }.exceptionOrNull()
        assertTrue("$wrapped", wrapped is IOException && wrapped.cause is IllegalStateException)
        locked = IOException("Keystore busy")
        val passed = runCatching { write("busy", "x".toByteArray()) }.exceptionOrNull()
        assertEquals("an IOException passes as it is", "Keystore busy", passed?.message)
    }

    @Test
    fun `random access is refused`() {
        write("plain", "x".toByteArray())
        assertTrue(runCatching { fs.openReadOnly(root / "plain") }.exceptionOrNull() is IOException)
        assertTrue(runCatching { fs.openReadWrite(root / "plain") }.exceptionOrNull() is IOException)
    }

    @Test
    fun `a listed name is not hashed again and a subfolder keeps its names`() {
        val jittered = EncryptedFileSystem(FileSystem.SYSTEM, cipher, "format", EncryptedFileSystem.Jitter(root) { ByteArray(32) { 3 } })
        jittered.sink(root / "entry.0").buffer().use { it.writeUtf8("image") }
        val listed = jittered.list(root).single()
        assertTrue(listed.name, listed.name.startsWith(EncryptedFileSystem.JITTERED) && "entry" !in listed.name)
        // The cache cleans up by listed names; hashed once more, they would point nowhere.
        assertTrue("the listed name points at the file", jittered.exists(listed))
        assertEquals("image", jittered.source(root / "entry.0").buffer().use { it.readUtf8() })
        FileSystem.SYSTEM.createDirectory(root / "sub")
        jittered.sink(root / "sub" / "entry.1").buffer().use { it.writeUtf8("deeper") }
        assertTrue(File(folder, "sub/entry.1").isFile)
    }
}
