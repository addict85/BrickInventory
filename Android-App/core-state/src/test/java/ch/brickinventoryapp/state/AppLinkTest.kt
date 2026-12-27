package ch.brickinventoryapp.state

import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.state.ui.LinkInbox
import ch.brickinventoryapp.state.ui.setNumberFromMessage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Targets from outside: only set numbers, only the documented link forms, and only once.
 *
 * Counter-checks:
 *   A  SET_NUMBER relaxed to `.+` → red „what is not a set number opens nothing“
 *      and „a link with more than the documented form opens nothing“ (set/75192-1?x)
 *   B  pickUp() with get() instead of getAndSet(null) → red „it is picked up once“
 *   C  put() stores null (`target.set(link)` before the check) → red
 *      „no target does not overwrite a valid one“
 *   D  parse() without the rawQuery/rawFragment check → red „a link with more than the documented form …“
 *   E  parse() without the scheme check → red „a link with more than the documented form …“ (https://set/…)
 */
class AppLinkTest {

    @Test
    fun `set numbers as in the stock count`() {
        for (sn in listOf("75192-1", "10497-1", "col23-1", "LLCA30-1", "6895"))
            assertEquals(sn, setNumberFromMessage(sn))
    }

    @Test
    fun `what is not a set number opens nothing`() {
        // Path, query and control characters would become part of the navigation route.
        for (raw in listOf(
            null, "", " ", "75192-1/../settings", "75192-1?x=1", "a b", "75192-1\n",
            "x".repeat(21), "%2e%2e", "set_detail/1", "ä-1"
        ))
            assertNull("“$raw” counts as a set number", setNumberFromMessage(raw))
        assertNull(AppLink.setDetail("../admin"))
    }

    @Test
    fun `the documented link forms`() {
        val forms = mapOf(
            "brickinventory://set/75192-1" to AppLink.SetDetail("75192-1"),
            "BrickInventory://SET/col23-1" to AppLink.SetDetail("col23-1"),
            "brickinventory://set/75192-1/" to AppLink.SetDetail("75192-1"),
            "brickinventory://scan" to AppLink.Scan,
            "brickinventory://add" to AppLink.AddSet,
            "brickinventory://wanted/" to AppLink.Wanted,
            "brickinventory://finance" to AppLink.Finance,
        )
        for ((raw, link) in forms) assertEquals(raw, link, AppLink.parse(raw))
    }

    @Test
    fun `a link with more than the documented form opens nothing`() {
        for (raw in listOf(
            null, "", "brickinventory:", "brickinventory://", "brickinventory://set", "brickinventory://set/",
            "brickinventory://set/75192-1?x=1", "brickinventory://set/75192-1#t", "brickinventory://set/a/b",
            "brickinventory://set/%2e%2e", "brickinventory://set/..", "brickinventory://scan/now",
            "brickinventory://wanted?x", "brickinventory://user@set/75192-1", "brickinventory://set:80/75192-1",
            "brickinventory://settings", "https://set/75192-1", "intent://set/75192-1", "brickinventory://set/a b",
        ))
            assertNull("“$raw” opens something", AppLink.parse(raw))
    }

    @Test
    fun `it is picked up once`() {
        val e = LinkInbox()
        assertTrue(e.put(AppLink.Scan))
        assertEquals(AppLink.Scan, e.pickUp())
        assertNull("a second start does not open the target again", e.pickUp())
    }

    @Test
    fun `no target does not overwrite a valid one`() {
        val e = LinkInbox()
        e.put(AppLink.setDetail("10497-1"))
        assertFalse(e.put(AppLink.setDetail("10497-1?x")))
        assertEquals(AppLink.SetDetail("10497-1"), e.pickUp())
    }
}
