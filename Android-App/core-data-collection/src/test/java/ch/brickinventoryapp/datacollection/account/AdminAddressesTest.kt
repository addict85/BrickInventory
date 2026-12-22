package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream

/**
 * The administration's calls (ManagementRepositoryImpl) against a test server: each reaches the address the web
 * app's server serves, sends what the server reads, and turns `success` and the answer's fields into the view.
 * The screens above see only the repository; a wrong path or field would show there as a silent no-op.
 *
 * Counter-checks (by hand, not run in this change):
 *   A  clearCache sends `all=false` for „prices only“ → red „every admin action reaches its address“ (body {});
 *   B  importCsv maps WANTED_LIST to the parts import → red „each import kind reaches its own address“;
 *   C  `managed` without the success check → red „a refusal is no success“;
 *   D  exportData returns Success when the target cannot be opened → red „the export writes the server's bytes …“.
 */
class AdminAddressesTest {

    private val bodies = mutableMapOf<String, String>()
    private val paths = PathServer().apply {
        priority = { _, path -> 200 to (bodies[path.substringBefore('?')] ?: """{"success":true}""") }
    }
    private val admin = testManagementRepository(paths.onTick())

    @After
    fun tearDown() {
        paths.checkReadIn()
        paths.server.shutdown()
    }

    @Test
    fun `every admin action reaches its address and arrives`() = runBlocking {
        val results = listOf(
            admin.setCacheTtl(12),
            admin.clearCache(true),
            admin.clearCache(false),
            admin.setApiLimits(100, 200, 300),
            admin.retryBricksetEntry("75192-1"),
            admin.deleteBricksetEntry("75192-1"),
            admin.redownloadMissingImages(),
            admin.requestJobCancel("job-7"),
            admin.repeatJob("job-7"),
            admin.triggerCsvSync(),
            admin.triggerPriceJob(),
            admin.setDefaultCondition(Condition.USED),
        )
        assertTrue("$results", results.all { it is Outcome.Success })
        assertEquals(
            listOf(
                "POST /api/v2/admin/cache-ttl", "POST /api/v2/admin/cache-clear", "POST /api/v2/admin/cache-clear",
                "PUT /api/v2/admin/api-limits", "POST /api/v2/admin/brickset-queue/75192-1/retry",
                "DELETE /api/v2/admin/brickset-queue/75192-1", "POST /api/v2/admin/redownload-missing-images",
                "POST /api/v2/admin/job-queue/job-7/cancel", "POST /api/v2/admin/job-queue/job-7/retry",
                "POST /api/v2/admin/trigger-csv-sync", "POST /api/v2/admin/trigger-price-job", "POST /api/v2/admin/default-condition",
            ),
            paths.requests.toList(),
        )
        assertEquals("""{"ttl":"12"}""", paths.bodyBytes[0])
        assertEquals("""{"all":true}""", paths.bodyBytes[1])
        assertEquals("prices only sends no flag", "{}", paths.bodyBytes[2])
        assertEquals("""{"rebrickable":100,"bricklink":200,"brickset":300}""", paths.bodyBytes[3])
        assertEquals("""{"condition":"U"}""", paths.bodyBytes[11])
    }

    @Test
    fun `the answers become the views`() = runBlocking {
        bodies["/api/v2/admin/cache-ttl"] = """{"success":true,"ttl":"48"}"""
        bodies["/api/v2/admin/api-limits"] = """{"success":true,"limits":{"rebrickable":5000,"bricklink":4000,"brickset":100}}"""
        bodies["/api/v2/admin/job-queue/kind/prices/now"] = """{"started":true}"""
        bodies["/api/v2/admin/job-queue/kind/prices"] = """{"removed":3}"""
        bodies["/api/v2/admin/reimport-instructions"] = """{"success":true,"enqueued":17}"""
        assertEquals(Outcome.Success("48"), admin.getCacheTtl())
        assertEquals(Outcome.Success(ApiLimitsView(5000, 4000, 100)), admin.getApiLimits())
        assertEquals(Outcome.Success(true), admin.startJobKind("prices"))
        assertEquals(Outcome.Success(3), admin.emptyJobKind("prices"))
        assertEquals(Outcome.Success(17), admin.reimportInstructions())
        // The rest reads its view from an empty answer without failing.
        val reads = listOf(
            admin.getJobs(),
            admin.getCacheStats(),
            admin.getBricksetQueue(),
            admin.getBackgroundJobs("open", null),
            admin.getStartupStatus()
        )
        assertTrue("$reads", reads.all { it is Outcome.Success })
        assertTrue(paths.requests.contains("GET /api/v2/admin/job-queue?status=open"))
    }

    @Test
    fun `each import kind reaches its own address`() = runBlocking {
        for (kind in CsvImportKind.entries) admin.importCsv(kind, "export.csv", "set_number\n75192-1\n".toByteArray())
        assertEquals(
            listOf("sets", "parts", "minifigs", "wanted", "alerts").map { "POST /api/v2/$it/import/csv" },
            paths.requests.toList(),
        )
        assertTrue(paths.bodyBytes[0], "filename=\"export.csv\"" in paths.bodyBytes[0] && "75192-1" in paths.bodyBytes[0])
    }

    @Test
    fun `a refusal is no success`() = runBlocking {
        bodies["/api/v2/admin/trigger-price-job"] = """{"success":false}"""
        assertEquals(Outcome.Failure.Refusal(), admin.triggerPriceJob())
    }

    @Test
    fun `the export writes the server's bytes and reports an unwritable target`() = runBlocking {
        bodies["/api/v2/settings/export/data"] = """{"sets":[]}"""
        val target = ByteArrayOutputStream()
        assertEquals(Outcome.Success(11L), admin.exportData { target })
        assertEquals("""{"sets":[]}""", target.toString(Charsets.UTF_8))
        assertEquals(Outcome.Failure.Unknown("target not writable"), admin.exportData { null })
    }
}
