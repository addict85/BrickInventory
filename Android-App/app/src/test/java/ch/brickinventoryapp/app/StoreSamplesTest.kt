package ch.brickinventoryapp.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The store screenshots show no real product or brand: every answer of [StoreSamples] is free of the sample
 * world's set names, themes and LEGO set numbers, and the gallery holds 10 to 12 invented sets.
 *
 * Counter-checks:
 *   (a) the line `"Star Wars" to "Space"` removed from RENAMED → red “no real product or brand …”
 *   (b) MORE emptied → red “the gallery shows 10 to 12 sets” (3)
 */
class StoreSamplesTest {

    private val real = listOf(
        "Millennium Falcon", "Titanic", "Star Wars", "Lamborghini", "Lion Knights", "\"Icons\"", "\"Ideas\"",
        "75192", "10294", "21318", "10305", "42115", "LEGO", "Han Solo", "Skywalker", "sw000",
    )

    @Test
    fun `no real product or brand in any answer`() {
        val found = StoreSamples.responses().flatMap { (path, body) ->
            real.filter { it in path || it in body }.map { "$path: $it" }
        }
        assertEquals(emptyList<String>(), found)
    }

    @Test
    fun `the gallery shows 10 to 12 sets`() {
        val sets = StoreSamples.responses().single { it.first == "/api/v2/sets" }.second
        val count = Regex("\"set_number\"").findAll(sets).count()
        assertTrue("$count sets", count in 10..12)
        assertTrue(StoreSamples.responses().any { (path, body) -> StoreSamples.SET in path || StoreSamples.SET in body })
    }
}
