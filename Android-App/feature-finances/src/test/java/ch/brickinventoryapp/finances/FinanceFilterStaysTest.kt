package ch.brickinventoryapp.finances

import ch.brickinventoryapp.finances.ui.FinanceUiState
import org.junit.Test

/**
 * The category filter of finances lives in the state, not in the screen, and can be combined:
 * `remember` in the screen started over at "alle" after every trip to a detail. This half checks
 * the quantity math; that the choice survives leaving the tab is FinanceCategoryStaysTest (app).
 *
 * Counter-check (seen red): withToggledCategory() replacing the choice (`setOf(category)`) → red
 *   „the filter is additive“ („two clicks should add up …: [figs]“).
 */
class FinanceFilterStaysTest {

    @Test
    fun `an empty selection shows everything`() {
        val z = FinanceUiState()
        assert(z.shows("sets") && z.shows("parts") && z.shows("figs")) {
            "without a restriction all three row kinds must be visible"
        }
    }

    @Test
    fun `the filter is additive`() {
        val z = FinanceUiState()
            .withToggledCategory("sets")
            .withToggledCategory("figs")

        assert(z.categories == setOf("sets", "figs")) {
            "two clicks should add up, not replace each other: ${z.categories}"
        }
        assert(z.shows("sets") && z.shows("figs")) { "both chosen kinds stay visible" }
        assert(!z.shows("parts")) { "what is not chosen drops out" }
    }

    @Test
    fun `the same kind clicked twice removes it again`() {
        val z = FinanceUiState()
            .withToggledCategory("parts")
            .withToggledCategory("parts")

        assert(z.categories.isEmpty()) { "the second click clears the choice again" }
        // And the empty set again means ALL — not "nothing". A view
        // that stayed empty after deselecting would not be a filter but a
        // blank page.
        assert(z.shows("sets") && z.shows("parts") && z.shows("figs")) {
            "the empty selection must show everything again"
        }
    }
}
