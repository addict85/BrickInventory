package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.CsvUploadViewModel
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.errorMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream

/**
 * The whole collection as the web's ZIP, saved from the app (AU-15): the server's bytes land unchanged in the
 * file the user picked; a failure says so and writes nothing.
 *
 * Counter-checks (run locally, each red on its own):
 *   exportData() reading the body without copying it into the stream → red "the server's ZIP lands …"
 *   exportZip() reporting success on a failure → red "a refused export says so …"
 *   exportData() opening the target before the server answered → red "a refused export says so …" (opened)
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CsvExportTest {

    private lateinit var paths: PathServer
    private lateinit var t: TestServices
    private val zip = "PK\u0003\u0004 Sets, Teile und Figuren"

    private val noFiles = object : FileReader {
        override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null
    }

    private fun vm() = t.track(CsvUploadViewModel(t.sync, testManagementRepository(t.api, Dispatchers.Main), noFiles))

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        paths = PathServer("/api/v2/settings/export/data" to zip)
        t = TestServices(paths.onTick(), io = Dispatchers.Main)
    }

    @After
    fun tearDown() {
        t.cleanUp()
        Dispatchers.resetMain()
        paths.server.shutdown()
    }

    @Test
    fun `the server's ZIP lands unchanged in the picked file`() {
        val vm = vm()
        val file = ByteArrayOutputStream()
        vm.exportZip { file }
        assertEquals(zip, file.toString(Charsets.UTF_8))
        assertEquals(Operation.Done, vm.csvUploadState.value.export)
        assertTrue("says it is saved", vm.csvUploadState.value.exported)
        assertEquals(1, paths.requestsTo("GET /api/v2/settings/export/data").size)
    }

    @Test
    fun `a refused export says so and opens no file`() {
        paths.codes["/api/v2/settings/export/data"] = 500
        val vm = vm()
        var opened = false
        vm.exportZip {
            opened = true
            ByteArrayOutputStream()
        }
        assertFalse("the file was opened", opened)
        assertNotNull(vm.csvUploadState.value.export.errorMessage)
        assertFalse(vm.csvUploadState.value.exported)
    }
}
