package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.model.domain.LogRowView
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
 * Counter-checks (not measured):
 *   A  clearCache sends `all=false` for „prices only“ → red „every admin action reaches its address“ (body {});
 *   B  importCsv maps WANTED_LIST to the parts import → red „each import kind reaches its own address“;
 *   C  `managed` without the success check → red „a refusal is no success“;
 *   D  exportData returns Success when the target cannot be opened → red „the export writes the server's bytes …“.
 *   E  setJobSchedule sending `time` under `minutes` → red „schedules, catalog images, the design and the log …“;
 *   F  setAppTheme without `managed` (mapData) → red „a refused design, schedule or import is no success“.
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
            admin.setApiLimits(ApiLimitsView(100, 200, 300)),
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
    fun `the Brick Owl limit goes out where the server has one`() = runBlocking {
        assertTrue(admin.setApiLimits(ApiLimitsView(100, 200, 300, 400)) is Outcome.Success)
        assertEquals("""{"rebrickable":100,"bricklink":200,"brickset":300,"brickowl":400}""", paths.bodyBytes[0])
    }

    @Test
    fun `the answers become the views`() = runBlocking {
        bodies["/api/v2/admin/cache-ttl"] = """{"success":true,"ttl":"48"}"""
        bodies["/api/v2/admin/api-limits"] = """{"success":true,"limits":{"rebrickable":5000,"bricklink":4000,"brickset":100,"brickowl":5000}}"""
        bodies["/api/v2/admin/job-queue/kind/prices/now"] = """{"started":true}"""
        bodies["/api/v2/admin/job-queue/kind/prices"] = """{"removed":3}"""
        bodies["/api/v2/admin/reimport-instructions"] = """{"success":true,"enqueued":17}"""
        assertEquals(Outcome.Success("48"), admin.getCacheTtl())
        assertEquals(Outcome.Success(ApiLimitsView(5000, 4000, 100, 5000)), admin.getApiLimits())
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
    fun `schedules, catalog images, the design and the log reach their addresses`() = runBlocking {
        bodies["/api/v2/admin/logs"] = """{"success":true,"minutes":30,"count":1,"logs":[{"id":4,"level":"warn","message":"langsam"}]}"""
        bodies["/api/v2/sets/import/csv"] = """{"success":true,"total":3,"added":2,"updated":1}"""
        assertEquals(Outcome.Success(Unit), admin.setJobSchedule("csvSync", "03:15", null))
        assertEquals(Outcome.Success(Unit), admin.setJobSchedule("priceJob", null, 90))
        assertEquals(Outcome.Success(Unit), admin.queueCatalogImages())
        assertEquals(Outcome.Success(Unit), admin.setAppTheme(Design.BRICK))
        assertEquals(Outcome.Success(listOf(LogRowView(4, "warn", "langsam", null))), admin.getLog(30))
        assertEquals(Outcome.Success(CsvResultView(3, 2, 1, 0)), admin.importCsv(CsvImportKind.SETS, "a.csv", ByteArray(1)))
        assertEquals(
            listOf(
                "POST /api/v2/admin/job-schedule",
                "POST /api/v2/admin/job-schedule",
                "POST /api/v2/admin/catalog-images",
                "POST /api/v2/settings/admin/theme",
                "GET /api/v2/admin/logs?minutes=30",
                "POST /api/v2/sets/import/csv",
            ),
            paths.requests.toList(),
        )
        assertEquals("""{"name":"csvSync","time":"03:15"}""", paths.bodyBytes[0])
        assertEquals("""{"name":"priceJob","minutes":90}""", paths.bodyBytes[1])
        assertEquals("""{"theme":"brick"}""", paths.bodyBytes[3])
    }

    @Test
    fun `a refused design, schedule or import is no success`() = runBlocking {
        val refused = """{"success":false,"total":0}"""
        listOf("/api/v2/settings/admin/theme", "/api/v2/admin/job-schedule", "/api/v2/admin/catalog-images", "/api/v2/parts/import/csv")
            .forEach { bodies[it] = refused }
        assertEquals(Outcome.Failure.Refusal(), admin.setAppTheme(Design.CLASSIC))
        assertEquals(Outcome.Failure.Refusal(), admin.setJobSchedule("csvSync", "03:15", null))
        assertEquals(Outcome.Failure.Refusal(), admin.queueCatalogImages())
        assertEquals(Outcome.Failure.Refusal(), admin.importCsv(CsvImportKind.PARTS, "a.csv", ByteArray(1)))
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
