package ch.brickinventoryapp.finances

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.data.util.InstructionStore
import ch.brickinventoryapp.dataapi.instructions.InstructionRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.finances.ui.pdf.InstructionLoader
import ch.brickinventoryapp.finances.ui.pdf.PdfHolder
import ch.brickinventoryapp.finances.ui.pdf.PdfRenderConnection
import ch.brickinventoryapp.finances.ui.viewmodel.voucherPdfAddress
import ch.brickinventoryapp.security.StoreCipher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

/**
 * The viewer's loader takes a voucher PDF only into memory and gives it no file, while an
 * instruction is downloaded into the cache. The network is a recorder that stops after the
 * call; what follows (memfd, renderer) needs a device.
 *
 * Counter-checks (local, Robolectric):
 *   `pdfStore(…, confidential)` → `pdfStore(…, false)` in the loader → red “a voucher PDF …” (a file)
 *   the memory branch downloads into a cache file instead           → red “a voucher PDF …” (download to disk)
 *   (14.12.2026) loadShared() through network.loadInTheStorage()    → red “a share's instruction …” (the account's
 *      client was asked, the share not)
 */
@RunWith(RobolectricTestRunner::class)
class InstructionLoaderTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private class Stop : RuntimeException("stopped after the network")

    private class Recorder : InstructionRepository {
        val calls = mutableListOf<String>()
        val targets = mutableListOf<File>()
        override suspend fun load(url: String, target: File, once: Boolean, progress: (Long, Long) -> Unit) {
            calls += "file"
            targets += target
            throw Stop()
        }
        override suspend fun loadInTheStorage(url: String, progress: (Long, Long) -> Unit): ByteArray {
            calls += "memory"
            throw Stop()
        }
    }

    /** A share's server that records what was asked and stops there. */
    private class Share : SharedContent {
        val asked = mutableListOf<SharedPdf>()
        override suspend fun instructionPdf(pdf: SharedPdf, progress: (Long, Long) -> Unit): ByteArray {
            asked += pdf
            throw Stop()
        }
        override suspend fun sets(id: String, search: String, page: Int) = error("not asked")
        override suspend fun parts(id: String, search: String, page: Int) = error("not asked")
        override suspend fun minifigs(id: String, search: String, page: Int) = error("not asked")
        override suspend fun wanted(id: String, search: String, page: Int) = error("not asked")
        override suspend fun finances(id: String) = error("not asked")
        override suspend fun set(id: String, setNumber: String) = error("not asked")
        override suspend fun image(id: String, address: String) = error("not asked")
    }

    private fun loader(network: Recorder, share: Share = Share()) = InstructionLoader(
        ctx,
        network,
        InstructionStore(StoreCipher { ByteArray(32) { 3 } }),
        Dispatchers.Unconfined,
        PdfRenderConnection(ctx),
        share,
    )

    private fun stops(block: suspend () -> Unit) = runCatching { runBlocking { block() } }
        .onSuccess { error("the recorder stops every load") }
        .onFailure { assertTrue("unexpected: $it", it is Stop) }

    private fun load(address: String): Recorder {
        val network = Recorder()
        stops { loader(network).load(address, PdfHolder()) {} }
        return network
    }

    private fun files() = ctx.cacheDir.walkTopDown().filter { it.isFile }.toList()

    @Test
    fun `a voucher PDF goes only into memory and gets no file`() {
        val before = files()
        val network = load(voucherPdfAddress("https://brick.example", 7))
        assertEquals(listOf("memory"), network.calls)
        assertEquals(before, files())
    }

    @Test
    fun `a share's instruction comes from the share, not the account, and gets no file`() {
        val before = files()
        val network = Recorder()
        val share = Share()
        val pdf = SharedPdf("s1", "75001-1", 7)
        stops { loader(network, share).loadShared(pdf, PdfHolder()) {} }
        assertEquals(listOf(pdf), share.asked)
        assertEquals(emptyList<String>(), network.calls)
        assertEquals(before, files())
    }

    @Test
    fun `an instruction is downloaded into the cache`() {
        val network = load("https://brick.example/api/v2/instructions/42/file")
        assertEquals(listOf("file"), network.calls)
        assertEquals(ctx.cacheDir, network.targets.single().parentFile)
    }
}
