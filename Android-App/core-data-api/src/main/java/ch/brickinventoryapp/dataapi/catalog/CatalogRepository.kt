package ch.brickinventoryapp.dataapi.catalog

import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.CatalogMetaView
import ch.brickinventoryapp.model.domain.CatalogPageView
import ch.brickinventoryapp.model.domain.CatalogSort
import ch.brickinventoryapp.model.domain.YearCountView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * The server's set catalog.
 * An interface so that ViewModels and tests do not depend on the implementation with
 * Retrofit and store (CatalogRepositoryImpl).
 */
public interface CatalogRepository {
    /** Themes and year range for the filters, from the store; [refreshCatalogMeta] replaces them. */
    public fun observeCatalogMeta(): Flow<Local<CatalogMetaView>>

    public suspend fun refreshCatalogMeta(): Outcome<Unit>

    public suspend fun getCatalogSets(
        q: String? = null,
        themeId: Int? = null,
        yearFrom: Int? = null,
        yearTo: Int? = null,
        sort: CatalogSort = CatalogSort.DEFAULT,
        page: Int = 1,
        limit: Int = CATALOG_PAGE_SIZE
    ): Outcome<CatalogPageView>

    public suspend fun getCatalogSetDetail(setNumber: String): Outcome<CatalogDetailView?>

    public suspend fun getCatalogYearDistribution(
        q: String? = null,
        themeId: Int? = null,
        sort: CatalogSort = CatalogSort.DEFAULT
    ): Outcome<List<YearCountView>>
}

/**
 * Page size of the catalog. Must match the server's calculation: the
 * year jump delivers `page` for exactly this size, and from `offset` the
 * view derives the page itself.
 */
public const val CATALOG_PAGE_SIZE: Int = 60
