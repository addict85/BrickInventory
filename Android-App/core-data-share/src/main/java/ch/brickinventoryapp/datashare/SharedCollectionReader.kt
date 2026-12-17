package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.contract.mapping.asTilePrice
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.mapping.priceView
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedCollection
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView

/** The guest's gallery of a share: counts, sets, one set with its prices and purchases. */
internal class SharedCollectionReader(private val reads: ShareReads) : SharedCollection {
    override suspend fun stats(id: String): ShareResult<MetricsView> = reads.read(id) { auth ->
        ask { getShareStats(auth) }.then { it.stats.asView() }
    }

    override suspend fun sets(id: String, query: SharedSetsQuery, page: Int): ShareResult<SharedSetsPage> = reads.read(id) { auth ->
        ask { getShareSets(auth, query.search.orNull(), query.theme.orNull(), query.sort.identifier, page, PAGE_ROWS) }.then { r ->
            SharedSetsPage(
                sets = r.sets.map { it.asView() },
                prices = r.sets.associate { it.setNumber to it.asTilePrice() },
                total = r.total,
                themes = r.themes,
                currency = CurrencyCode(r.currency),
            )
        }
    }

    override suspend fun set(id: String, setNumber: String): ShareResult<SharedSetDetail> = reads.read(id) { auth ->
        ask { getShareSet(auth, setNumber) }.then { r ->
            SharedSetDetail(
                set = r.set.asView(),
                price = r.priceView(),
                pnlPercent = r.set.pnlPercent,
                instructions = r.instructions.map { SharedInstruction(it.id, it.description, it.url, it.hasFile, it.manual) },
            )
        }
    }

    override suspend fun setPriceHistory(id: String, setNumber: String): ShareResult<PriceHistoryView> = reads.read(id) { auth ->
        ask { getShareSetPriceHistory(auth, setNumber) }.then { it.asView() }
    }

    override suspend fun setPurchases(id: String, setNumber: String): ShareResult<List<PurchaseView>> = reads.read(id) { auth ->
        ask { getShareSetAcquisitions(auth, setNumber) }.then { r -> r.acquisitions.mapIndexed { i, a -> a.asView(i) } }
    }
}
