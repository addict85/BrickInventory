package ch.brickinventoryapp.data

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.data.file.AppFileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.file.Read
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * A file the user picks comes through a content provider the app does not control: the size it names decides
 * early, but it may be missing or lie, so the bytes are still read only up to the limit. A provider that cannot
 * open the file yields nothing instead of a crash.
 *
 * Counter-checks:
 *   A  readAtMost() ignoring the named size → red „a file named larger than the limit is never opened“
 *   B  readAtMost() trusting the named size (reading the whole stream) → red „a size that lies is still cut at the limit“
 */
@RunWith(RobolectricTestRunner::class)
class AppFileReaderTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    /** One file per name; [sizes] is what the provider claims, null leaves the column empty. */
    class Files : ContentProvider() {
        val content = mutableMapOf<String, ByteArray>()
        val sizes = mutableMapOf<String, Long?>()
        val opened = mutableListOf<String>()

        override fun onCreate() = true
        override fun getType(uri: Uri) = "application/pdf"
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
            val name = uri.lastPathSegment.orEmpty()
            val cursor = MatrixCursor(arrayOf(OpenableColumns.SIZE, OpenableColumns.DISPLAY_NAME))
            cursor.addRow(arrayOf<Any?>(sizes[name], "$name.pdf"))
            return cursor
        }

        override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
            val name = uri.lastPathSegment.orEmpty()
            opened += name
            val bytes = content[name] ?: return null
            val file = File.createTempFile("pick", ".bin").apply {
                writeBytes(bytes)
                deleteOnExit()
            }
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        }

        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    private val files = Robolectric.buildContentProvider(Files::class.java).create(AUTHORITY).get()
    private val reader = AppFileReader(ctx, Dispatchers.Unconfined)

    private fun ref(name: String) = FileRef("content://$AUTHORITY/$name")

    @Test
    fun `a file within the limit comes with its type and name`() = runBlocking {
        files.content["plan"] = ByteArray(10) { it.toByte() }
        files.sizes["plan"] = 10L
        val read = reader.readAtMost(ref("plan"), 10)
        assertTrue("content: $read", read is Read.Content)
        read as Read.Content
        assertEquals("application/pdf", read.type)
        assertArrayEquals(ByteArray(10) { it.toByte() }, read.bytes)
        assertEquals("plan.pdf", reader.name(ref("plan")))
        assertEquals("application/pdf" to 10, reader.read(ref("plan"))?.let { it.first to it.second.size })
    }

    @Test
    fun `a file named larger than the limit is never opened`() = runBlocking {
        files.content["big"] = ByteArray(5)
        files.sizes["big"] = 11L
        assertEquals(Read.TooLarge, reader.readAtMost(ref("big"), 10))
        assertFalse("opened: ${files.opened}", "big" in files.opened)
    }

    @Test
    fun `a size that lies is still cut at the limit`() = runBlocking {
        files.content["liar"] = ByteArray(11)
        files.sizes["liar"] = 3L
        assertEquals(Read.TooLarge, reader.readAtMost(ref("liar"), 10))
        files.content["quiet"] = ByteArray(11)
        files.sizes["quiet"] = null
        assertEquals("without a size the bytes decide", Read.TooLarge, reader.readAtMost(ref("quiet"), 10))
    }

    @Test
    fun `a file the provider cannot open yields nothing`() = runBlocking {
        files.sizes["gone"] = 1L
        assertNull(reader.readAtMost(ref("gone"), 10))
        assertNull(reader.read(ref("gone")))
    }

    private companion object {
        const val AUTHORITY = "ch.brickinventoryapp.test.files"
    }
}
