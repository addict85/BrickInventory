package ch.brickinventoryapp.catalog

import android.content.Context
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.catalog.ui.CatalogUiState
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailActions
import ch.brickinventoryapp.catalog.ui.screens.CatalogDetailScreen
import ch.brickinventoryapp.catalog.ui.screens.CatalogScreen
import ch.brickinventoryapp.catalog.ui.viewmodel.CatalogActions
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.CatalogSort
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uistate.Load
import coil3.ImageLoader
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * UX review 24: a catalog card adds a set without reading its detail first. The plus on the card
 * names its set for TalkBack and hands its number on; the detail opened that way has the existing
 * add dialog open, and „Hinzufügen“ there sends the entry for this set.
 *
 * Counter-checks (measured red here): CatalogScreen without passing onAddClick to the card → red
 * „the plus on a card …“ (no node); CatalogDetailScreen ignoring startAdding → red
 * „a detail opened by the plus …“ (no „Hinzufügen“ to press).
 */
@RunWith(RobolectricTestRunner::class)
class CatalogQuickAddTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    private object NoActions : CatalogActions {
        override fun loadCatalogMeta() = Unit
        override fun loadCatalogSets() = Unit
        override fun catalogVisible(firstPage: Int, lastPage: Int) = Unit
        override fun scrollCatalogTo(number: Int) = Unit
        override fun catalogScrollConsumed() = Unit
        override fun setCatalogQuery(q: String) = Unit
        override fun setCatalogTheme(themeId: Int?) = Unit
        override fun setCatalogYear(year: Int?) = Unit
        override fun setCatalogSort(sort: CatalogSort) = Unit
    }

    private val add get() = ctx.getString(R.string.catalog_add_to_gallery)

    @Test
    fun `the plus on a card names its set and hands its number on`() {
        val sets = listOf(
            CatalogSetView(setNumber = "10305-1", name = "Lion Knights' Castle", year = 2022),
            CatalogSetView(setNumber = "75192-1", name = "Millennium Falcon", year = 2017),
        )
        val added = mutableListOf<String>()
        val images = ImageLoader.Builder(ctx).build()
        compose.setContent {
            BrickInventoryManagerTheme {
                CatalogScreen(
                    CatalogUiState(loadedPages = mapOf(1 to sets), total = sets.size),
                    "",
                    NoActions,
                    images,
                    onSetClick = {},
                    onAddClick = { added += it }
                )
            }
        }
        compose.onNodeWithContentDescription(ctx.getString(R.string.action_for, add, "Lion Knights' Castle")).performClick()
        assertEquals(listOf("10305-1"), added)
    }

    @Test
    fun `a detail opened by the plus has the add dialog open and adds this set`() {
        val sent = mutableListOf<EntryRequest>()
        val detail = CatalogDetailView(setNumber = "10305-1", name = "Lion Knights' Castle", year = 2022)
        compose.setContent {
            BrickInventoryManagerTheme {
                CatalogDetailScreen(
                    setNumber = "10305-1",
                    loaded = Load.Data(detail),
                    imageLoader = ImageLoader.Builder(ctx).build(),
                    serverUrl = "",
                    startAdding = true,
                    actions = object : CatalogDetailActions { override fun addToGallery(request: EntryRequest) { sent += request } },
                    addresses = NetworkAddressRules
                )
            }
        }
        compose.onNodeWithText(ctx.getString(R.string.catalog_add_confirm)).performClick()
        compose.waitForIdle()
        assertEquals(listOf("10305-1"), sent.map { it.setNumber })
    }
}
