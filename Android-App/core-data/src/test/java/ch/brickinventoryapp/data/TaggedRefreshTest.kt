package ch.brickinventoryapp.data

import ch.brickinventoryapp.data.repository.refreshTagged
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import kotlinx.coroutines.runBlocking
import okhttp3.Headers.Companion.headersOf
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Response

/**
 * A list fetched conditionally: the pages go out with the tags the stored list came from; every page 304 leaves
 * the rows untouched and only moves the time, a changed page fetches the list whole without conditions.
 *
 * Counter-checks (A and B seen red; the others: not measured):
 *   A  refreshTagged() sending no tags (always null) → red “an unchanged list is confirmed …” (rows rewritten, two full pages)
 *   B  confirmUnchanged() not moving the state → red there (the time stays 1)
 *   C  takeOver() not comparing the write count → red “a list fetched before a change …” (the old location and version)
 *   a changed page 2 continuing from page 2 instead of starting over → red “a changed later page …” (page 1 missing)
 *   adopt() keeping old tags on an untagged answer → red “an answer without tags …” (the old tags stay)
 */
class TaggedRefreshTest {

    private class Page(val members: List<MemberView>, val total: Int)

    private var now = 1L
    private val stock = StorageInventory()
    private val store = testOfflineStore(stock, OutboxStorage(), { "a" }, clock = { now })
    private val asked = mutableListOf<Pair<Int, String?>>()

    /** The server: two pages of one member each, tagged by content; [changed] renames the member on [changedPage]. */
    private var changed = false
    private var changedPage = 1
    private var withTags = true

    /** While this page is on its way the person changes something online; the page does not hold it yet. */
    private var writeOn: Int? = null

    private fun serverPage(number: Int): Page {
        val name = if (changed && number == changedPage) "neu$number" else "alt$number"
        return Page(listOf(MemberView(number, name)), total = 2)
    }

    private fun answer(number: Int, tag: String?): Response<Page> {
        asked += number to tag
        val page = serverPage(number)
        val own = "\"${page.members.single().username}\""
        if (tag == own) {
            val raw = okhttp3.Response.Builder().code(304).message("Not Modified").protocol(Protocol.HTTP_1_1)
                .request(Request.Builder().url("https://h/api/v2/x").build()).build()
            return Response.error("".toResponseBody(), raw)
        }
        return if (withTags) Response.success(page, headersOf("ETag", own)) else Response.success(page)
    }

    private fun refresh() = runBlocking {
        store.refreshTagged(Slots.HOUSEHOLD_MEMBERS, { p: Page -> p.members }, { it.total }, RetryPolicy.ONCE) { n, tag -> answer(n, tag) }
    }

    private fun refreshParts() = runBlocking {
        store.refreshTagged(Slots.MANUAL_PARTS, { p: List<ManualPartView> -> p }, { it.size }, RetryPolicy.ONCE) { n, tag ->
            asked += n to tag
            val page = serverParts
            if (writeOn == n) {
                writeOn = null
                serverParts = page.map { it.copy(storage = "neu", version = "2") }
                store.applyChange(OfflineStore.FollowUp.PartLocation("3001", 5, "neu"), "a")
            }
            Response.success(page, headersOf("ETag", "\"${page.first().version}\""))
        }
    }

    private var serverParts = listOf(ManualPartView(partNumber = "3001", colorId = 5, storage = "alt", version = "1"))

    private fun names() = runBlocking { store.read(Slots.HOUSEHOLD_MEMBERS)!!.list.map { it.username } }

    @Test
    fun `an unchanged list is confirmed without writing a row`() = runBlocking {
        assertEquals(Outcome.Success(Unit), refresh())
        assertEquals(listOf(1 to null, 2 to null), asked)
        val stored = stock.read("a", Slots.HOUSEHOLD_MEMBERS.kind).list
        asked.clear()
        now = 5L
        assertEquals(Outcome.Success(Unit), refresh())
        assertEquals("both pages asked with their tags", listOf(1 to "\"alt1\"", 2 to "\"alt2\""), asked)
        assertTrue("the rows are the same objects", stored === stock.read("a", Slots.HOUSEHOLD_MEMBERS.kind).list)
        assertEquals(5L, store.read(Slots.HOUSEHOLD_MEMBERS)!!.state)
    }

    @Test
    fun `a list fetched before a change does not take the change back`() = runBlocking {
        refreshParts()
        stock.rememberTags("a", Slots.MANUAL_PARTS.kind, null)
        asked.clear()
        writeOn = 1
        assertEquals(Outcome.Success(Unit), refreshParts())
        assertEquals("fetched a second time", listOf<Pair<Int, String?>>(1 to null, 1 to null), asked)
        val row = store.read(Slots.MANUAL_PARTS)!!.list.single()
        assertEquals("neu" to "2", row.storage to row.version)
    }

    @Test
    fun `a changed later page fetches the list whole`() {
        refresh()
        asked.clear()
        changed = true
        changedPage = 2
        refresh()
        assertEquals(listOf(1 to "\"alt1\"", 2 to "\"alt2\"", 1 to null, 2 to null), asked)
        assertEquals(listOf("alt1", "neu2"), names())
    }

    @Test
    fun `a changed first page goes on from there`() {
        refresh()
        asked.clear()
        changed = true
        refresh()
        assertEquals(listOf(1 to "\"alt1\"", 2 to null), asked)
        assertEquals(listOf("neu1", "alt2"), names())
    }

    @Test
    fun `an answer without tags leaves none, the next refresh asks without a condition`() {
        refresh()
        withTags = false
        changed = true
        refresh()
        asked.clear()
        refresh()
        assertEquals(listOf(1 to null, 2 to null), asked)
    }
}
