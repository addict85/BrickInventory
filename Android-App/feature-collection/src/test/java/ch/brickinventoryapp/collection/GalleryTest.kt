package ch.brickinventoryapp.collection

import ch.brickinventoryapp.collection.ui.GalleryDisplay
import ch.brickinventoryapp.collection.ui.GalleryFilters
import ch.brickinventoryapp.collection.ui.GalleryUiState
import ch.brickinventoryapp.collection.ui.galleryDisplay
import ch.brickinventoryapp.collection.ui.galleryState
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.state.ui.viewmodel.Revalidated
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.errorMessage
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The gallery's state from its inputs — without a ViewModel or network. How the source is
 * followed and refreshed is RevalidatedTest's; here: what the screen makes of it.
 *
 * Counter-checks (measured red as patches, :feature-collection:testDebugUnitTest):
 *   gallery-themes-from-filtered   the themes come from the filtered list too → red
 *                                  „a filter keeps the themes of the unfiltered list“
 *   gallery-never-loaded-shows     the rows of a never loaded source are shown → red
 *                                  „a never loaded source shows no tiles“
 *   gallery-offline-without-timestamp  the offline mark not taken over → red
 *                                  „without network the stored list shows, with its time“
 *   E  in galleryDisplay() the branches ERROR and EMPTY swapped → red
 *      “a loading error …” and “an empty collection …”
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GalleryTest {

    private fun set(nr: Int, theme: String? = null) = SetView(setNumber = "$nr-1", theme = theme)

    private val stored = Local(listOf(set(1, "Castle"), set(2, "Star Wars")), 1L)

    @Test
    fun `a filter keeps the themes of the unfiltered list`() = runTest {
        val filters = MutableStateFlow(GalleryFilters())
        val listing = MutableStateFlow(Revalidated(stored, Load.Data(Unit)))
        val seen = mutableListOf<GalleryUiState>()
        backgroundScope.launch { galleryState(filters, listing, flowOf(null)).collect { seen += it } }
        runCurrent()
        assertEquals(listOf("Castle", "Star Wars"), seen.last().galleryThemes)
        filters.value = GalleryFilters(theme = "Castle")
        listing.value = Revalidated(Local(listOf(set(1, "Castle")), 1L), Load.Data(Unit))
        runCurrent()
        assertEquals(listOf("1-1"), seen.last().sets.map { it.setNumber })
        assertEquals(listOf("Castle", "Star Wars"), seen.last().galleryThemes)
    }

    @Test
    fun `a never loaded source shows no tiles`() = runTest {
        val sets = flowOf(Revalidated(Local(listOf(set(7)), null), Load.Loading))
        val st = galleryState(flowOf(GalleryFilters()), sets, flowOf(null)).first()
        assertEquals(emptyList<SetView>(), st.sets)
        assertEquals(GalleryDisplay.LOADING, galleryDisplay(st, filtered = false))
    }

    @Test
    fun `without network the stored list shows, with its time`() = runTest {
        val st = galleryState(
            flowOf(GalleryFilters()),
            flowOf(Revalidated(Local(listOf(set(7)), 5L), Load.Data(Unit, 5L))),
            flowOf(null)
        ).first()
        assertEquals(listOf("7-1"), st.sets.map { it.setNumber })
        assertNull("no error without a network", st.fetch.errorMessage)
        assertEquals(5L, st.offlineStatus)
    }

    @Test
    fun `a loading error becomes the error display with a reason`() = runTest {
        val error = Load.Failure(ErrorClass.SERVER, Message.Text("Zeitüberschreitung"))
        val st = galleryState(flowOf(GalleryFilters()), flowOf(Revalidated(Local(emptyList(), null), error)), flowOf(null))
            .take(1).toList().single()
        assertEquals(Message.Text("Zeitüberschreitung"), st.fetch.errorMessage)
        assertEquals(GalleryDisplay.ERROR, galleryDisplay(st, filtered = false))
    }

    @Test
    fun `an empty collection is not an error`() {
        assertEquals(GalleryDisplay.EMPTY, galleryDisplay(GalleryUiState(), filtered = false))
        assertEquals(GalleryDisplay.NO_HITS, galleryDisplay(GalleryUiState(), filtered = true))
        assertEquals(GalleryDisplay.LOADING, galleryDisplay(GalleryUiState(fetch = Load.Loading), filtered = false))
    }

    @Test
    fun `loaded sets stay even if reloading fails`() {
        val st = GalleryUiState(sets = listOf(set(1)), fetch = Load.Failure(ErrorClass.OFFLINE, Message.Text("Netz")))
        assertEquals(GalleryDisplay.LIST, galleryDisplay(st, filtered = false))
    }
}
