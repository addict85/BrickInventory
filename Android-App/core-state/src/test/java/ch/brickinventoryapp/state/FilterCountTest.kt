package ch.brickinventoryapp.state

import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.state.ui.FilterCount
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The number on the „Filter“ button counts what really narrows the list — not
 * what is merely remembered, and not sorting (its own menu, SortMenu).
 *
 * Counter-checks:
 *   A  in account() the check `value in possible` removed → red “an account that no longer belongs to the household does not count”
 *   B  in storage() a location missing from the loaded list counted as 0 → red “an emptied storage location still counts”
 *   C  in gallery() the theme not counted → red “every deviation counts once” (2 instead of 3)
 *   D  in parts() the category forgotten → red “for the parts spare parts, color and category count”
 */
class FilterCountTest {

    private val household = listOf(
        MemberView(id = 1, username = "brickfan", isSelf = true),
        MemberView(id = 2, username = "kind"),
    )

    @Test
    fun `without deviation no number is shown`() {
        assertEquals(0, FilterCount.gallery(household, ScopeFilter.ALL, "", ""))
        assertEquals(
            0,
            FilterCount.parts(household, ScopeFilter.ALL, "", SparePartChoice.ALL, ColorPicker.All, CategoryChoice.All)
        )
    }

    @Test
    fun `every deviation counts once`() {
        assertEquals(3, FilterCount.gallery(household, "2", "Keller", "Technic"))
        assertEquals(1, FilterCount.gallery(household, "own", "", ""))
    }

    @Test
    fun `an account that no longer belongs to the household does not count`() {
        assertEquals(0, FilterCount.account(household, "99"))
        // Without a household there's no account filter — a remembered value has no effect.
        assertEquals(0, FilterCount.account(household.take(1), "own"))
        assertEquals(1, FilterCount.account(household, "2"))
        assertEquals("not loaded yet, but filtering", 1, FilterCount.account(emptyList(), "2"))
    }

    @Test
    fun `an emptied storage location still counts`() {
        // The list is filtered by it all the same; without the count nothing would say why it is empty.
        assertEquals(1, FilterCount.gallery(household, ScopeFilter.ALL, "Garage", ""))
        assertEquals(0, FilterCount.storage(""))
    }

    @Test
    fun `for the parts spare parts, color and category count`() {
        assertEquals(
            3,
            FilterCount.parts(
                household,
                ScopeFilter.ALL,
                "",
                SparePartChoice.WITHOUT,
                ColorPicker.Color("Red"),
                CategoryChoice.Category("Bricks")
            )
        )
        assertEquals(
            5,
            FilterCount.parts(
                household,
                "own",
                "Keller",
                SparePartChoice.ONLY,
                ColorPicker.Color("Red"),
                CategoryChoice.Category("Bricks")
            )
        )
    }
}
