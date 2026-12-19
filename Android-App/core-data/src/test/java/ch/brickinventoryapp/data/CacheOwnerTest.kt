package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.cache.areaName
import ch.brickinventoryapp.data.cache.cleanOldResponseStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Whom the offline store belongs to, below the repositories: the area name hides address and token,
 * and the response store of older versions disappears. How the repositories keep accounts apart
 * is checked in core-data-collection (CacheAreaTest).
 *
 * Counter-checks (measured red as a patch):
 *   legacy-store-stays             cleanOldResponseStore() clears nothing → red “the old storage location …”
 */
class CacheOwnerTest {

    private val root = File(System.getProperty("java.io.tmpdir"), "bim-bereich-${System.nanoTime()}").apply { mkdirs() }

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    @Test
    fun `the old storage location is cleared, other things stay`() {
        val noBackup = File(root, "nobackup")
        val cache = File(root, "cache")
        val old = listOf(File(noBackup, "api-4/abc"), File(noBackup, "api-3"), File(cache, "api-1"))
        old.forEach { File(it.apply { mkdirs() }, "sets.json").writeText("{}") }
        val foreign = File(noBackup, "bestand.db").apply {
            parentFile!!.mkdirs()
            writeText("x")
        }
        cleanOldResponseStore(noBackup, cache)
        assertEquals("The old response store is still there", emptyList<File>(), old.filter { it.exists() })
        assertTrue("What does not belong stays", foreign.exists())
    }

    @Test
    fun `the area name reveals neither address nor token`() {
        val name = areaName("http://heim:3000\ntoken-a")
        assertEquals(32, name.length)
        assertFalse(name.contains("heim") || name.contains("token"))
        assertFalse(name == areaName("http://heim:3000\ntoken-b"))
    }
}
