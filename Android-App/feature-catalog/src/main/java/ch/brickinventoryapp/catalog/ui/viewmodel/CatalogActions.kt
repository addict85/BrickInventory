package ch.brickinventoryapp.catalog.ui.viewmodel

import ch.brickinventoryapp.model.domain.CatalogSort
/** What the catalog tab triggers; the screen only knows this interface. */
public interface CatalogActions {
    public fun loadCatalogMeta()
    public fun loadCatalogSets()
    public fun catalogVisible(firstPage: Int, lastPage: Int)
    public fun scrollCatalogTo(number: Int)
    public fun catalogScrollConsumed()
    public fun setCatalogQuery(q: String)
    public fun setCatalogTheme(themeId: Int?)
    public fun setCatalogYear(year: Int?)
    public fun setCatalogSort(sort: CatalogSort)
}
