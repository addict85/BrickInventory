package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.mapping.historyView
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedCatalogFacts
import ch.brickinventoryapp.dataapi.share.SharedValues
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort

/** The guest's wanted list, finances and valuations of a share. */
internal class SharedValuesReader(private val reads: ShareReads) : SharedValues {
    override suspend fun wanted(
        id: String,
        search: String,
        condition: Condition?,
        sort: WantedSort,
        page: Int,
    ): ShareResult<SharePage<WantedItemView>> = reads.read(id) { auth ->
        ask { getShareWanted(auth, search.orNull(), condition?.identifier, sort.identifier, page, PAGE_ROWS) }.then { r ->
            SharePage(r.items.map { it.asView(r.currency) }, r.total, CurrencyCode(r.currency))
        }
    }

    override suspend fun wantedItem(id: String, setNumber: String): ShareResult<SharedWantedDetail> = reads.read(id) { auth ->
        ask { getShareWantedItem(auth, setNumber) }.then { r ->
            SharedWantedDetail(
                items = r.items.map { it.asView(r.currency) },
                history = r.historyView(),
                catalog = r.catalog?.let {
                    SharedCatalogFacts(it.themeName, it.numParts, it.minifigs, it.bricklinkUrl, it.priceComparisonUrl)
                },
            )
        }
    }

    override suspend fun financeOverview(id: String, period: String): ShareResult<FinanceOverviewView> = reads.read(id) { auth ->
        ask { getShareFinanceOverview(auth, period) }.then { it.asView() }
    }

    override suspend fun valuedSets(id: String, search: String, sort: String): ShareResult<ValuationView> = reads.read(id) { auth ->
        ask { getShareValuationSets(auth, search.orNull(), sort) }.then { it.asView() }
    }

    override suspend fun valuedParts(id: String, search: String, sort: String): ShareResult<PartsValuationView> = reads.read(id) { auth ->
        ask { getShareValuationParts(auth, search.orNull(), sort) }.then { it.asView() }
    }

    override suspend fun valuedMinifigs(id: String, search: String, sort: String): ShareResult<FiguresValuationView> =
        reads.read(id) { auth ->
            ask { getShareValuationMinifigs(auth, search.orNull(), sort) }.then { it.asView() }
        }
}
