package ch.brickinventoryapp.parts.ui.viewmodel

import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.FigureOrder
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.NO_COLOR
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.parts.ui.PartsFilter
import ch.brickinventoryapp.parts.ui.SetItemUiState
import ch.brickinventoryapp.state.ui.viewmodel.FilterChoice
import ch.brickinventoryapp.uistate.ListView
import kotlinx.coroutines.flow.StateFlow

/**
 * What the screens can trigger. They know only these interfaces, not the
 * ViewModels: this way they can be shown with a fixed state and a stub,
 * without Hilt and without a server.
 */
internal interface SetItemActions {
    /** [colorId] only counts for parts; a figure opens its own ViewModel. */
    fun openSetItem(number: String, colorId: Int = NO_COLOR)
    fun closeSetItem()
    fun setPartLocation(number: String, color: Int, location: String)
}

/** A ViewModel with the detail "which sets is this in", as the list and detail read it. */
internal interface WithSetItem : SetItemActions, FilterChoice {
    val setItemState: StateFlow<SetItemUiState>
}

internal interface PartsActions : SetItemActions, PartsFilterActions, PartEditActions {
    /** Fetch the list anew (pull-to-refresh, „Erneut versuchen“); the whole stock arrives at once. */
    fun loadParts()
    fun loadPartsColors()

    /** Key figures, filter lists and colors again, after one of them failed. */
    fun retryExtras()
    fun loadLocationStock(owner: List<Int>)
}

/** Search, view, order and the filters of the parts list. */
internal interface PartsFilterActions {
    fun setPartsQuery(q: String)
    fun setPartsSpare(value: SparePartChoice)
    fun setPartsView(value: ListView)
    fun setPartsOrder(value: PartsFilter.Order)
    fun setPartsColorFilter(value: ColorPicker)
    fun setPartsCategoryFilter(value: CategoryChoice)
    fun setScope(view: ScopeFilter.View, value: String)
    fun setStorageFilter(view: ScopeFilter.View, value: String)
}

/** Adding, changing and deleting one part. */
internal interface PartEditActions {
    fun addPart(entry: PartEntry)

    /** The form has taken up the refused entry. */
    fun returnedTaken()
    fun updatePart(
        partNumber: String,
        colorId: Int,
        quantity: Int,
        unitPrice: Money?,
        condition: Condition? = null,
        owner: Int? = null
    )

    /** Delete with "Rückgängig": the part goes only once the snackbar ends without it. */
    fun markPartForDeletion(partNumber: String, colorId: Int, owner: Int?, name: String)
    fun setPartColor(
        partNumber: String,
        colorId: Int,
        newColor: Int,
        colorName: String? = null,
        colorHex: String? = null,
        owner: Int? = null,
        onDone: (Int) -> Unit = {}
    )
}

internal interface FiguresActions : SetItemActions {
    fun loadMinifigs(debounce: Boolean = false)
    fun retryMetrics()
    fun setMinifigsQuery(q: String)
    fun setMinifigsView(value: ListView)
    fun setScope(view: ScopeFilter.View, value: String)

    fun addMinifig(entry: FigureEntry)

    /** The form has taken up the refused entry. */
    fun returnedTaken()
    fun updateMinifig(
        figNumber: String,
        quantity: Int,
        unitPrice: Money?,
        blFigNumber: String? = null,
        condition: Condition? = null,
        owner: Int? = null
    )

    /** Delete with "Rückgängig": the figure goes only once the snackbar ends without it. */
    fun markMinifigForDeletion(figNumber: String, owner: Int?, name: String)
    fun setMinifigsOrder(value: FigureOrder) = Unit

    /** Figures have no storage location of their own: they are kept in their set. */
    override fun setPartLocation(number: String, color: Int, location: String) = Unit
}
