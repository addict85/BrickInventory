package ch.brickinventoryapp.datacollection.finances

import ch.brickinventoryapp.contract.PriceHistoryResponse
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshSingle
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataremote.api.FinancesApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.ChartPeriod
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PeriodOverview
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Prices, valuation, overview and profit/loss — via Retrofit; the common fetch logic stands in Fetch.kt.
 */
@Singleton
internal class FinancesRepositoryImpl @Inject constructor(
    private val api: FinancesApi,
    private val store: OfflineStore,
) : FinancesRepository {

    override suspend fun getSetPrice(setNumber: String): Outcome<SetPriceView> =
        safeCall { api.getSetPrice(setNumber) }.mapData { it.asView() }

    override suspend fun getSetPriceHistory(setNumber: String): Outcome<PriceHistoryView> =
        safeCall { api.getSetPriceHistory(setNumber) }.history()

    override suspend fun getPartPriceHistory(partNumber: String, colorId: Int): Outcome<PriceHistoryView> =
        safeCall { api.getPartPriceHistory(partNumber, colorId) }.history()

    override suspend fun getFigPriceHistory(figNumber: String): Outcome<PriceHistoryView> =
        safeCall { api.getFigPriceHistory(figNumber) }.history()

    override suspend fun getPartsValuation(accounts: AccountSelection?): Outcome<PartsValuationView> =
        wholeList({ it.nextCursor }, { all, page -> all.copy(parts = all.parts + page.parts) }) { cursor ->
            safeCall { api.getPartsValuation(accounts?.request, FINANCE_PAGE, cursor) }
        }.mapData { it.asView() }

    override suspend fun getMinifigsValuation(accounts: AccountSelection?): Outcome<FiguresValuationView> =
        wholeList({ it.nextCursor }, { all, page -> all.copy(figs = all.figs + page.figs) }) { cursor ->
            safeCall { api.getMinifigsValuation(accounts?.request, FINANCE_PAGE, cursor) }
        }.mapData { it.asView() }

    override suspend fun getValuation(accounts: AccountSelection?): Outcome<ValuationView> =
        wholeList({ it.nextCursor }, { all, page -> all.copy(sets = all.sets + page.sets) }) { cursor ->
            safeCall { api.getValuation(accounts?.request, FINANCE_PAGE, cursor) }
        }.mapData { it.asView() }

    override suspend fun getPnl(accounts: AccountSelection?): Outcome<ProfitView> =
        wholeList({ it.nextCursor }, { all, page -> all.copy(sets = all.sets + page.sets) }) { cursor ->
            safeCall { api.getPnl(accounts?.request, FINANCE_PAGE, cursor) }
        }.mapData { it.asView() }

    override suspend fun getOverview(period: ChartPeriod, accounts: AccountSelection?): Outcome<FinanceOverviewView> =
        safeCall { api.getFinanceOverview(period.identifier, accounts?.request) }.mapData { it.asView() }

    override suspend fun getStats(accounts: AccountSelection?): Outcome<MetricsView?> =
        safeCall { api.getStats(accounts?.request) }.mapData { it.stats?.asView() }

    // One's own scope lies in the store; the getters above stay for selected accounts, which only the server splits.
    override fun observeStats(): Flow<Local<MetricsView>> = store.observe(Slots.METRICS)
    override fun observeValuation(): Flow<Local<ValuationView>> = store.observe(Slots.VALUATION)
    override fun observePartsValuation(): Flow<Local<PartsValuationView>> = store.observe(Slots.PARTS_VALUATION)
    override fun observeFiguresValuation(): Flow<Local<FiguresValuationView>> = store.observe(Slots.FIGURES_VALUATION)
    override fun observeProfit(): Flow<Local<ProfitView>> = store.observe(Slots.PROFIT)

    override fun observeOverview(period: ChartPeriod): Flow<Local<FinanceOverviewView>> =
        store.observe(Slots.OVERVIEW).map { l ->
            Local(l.list.filter { it.period == period.identifier }.map { it.overview }, l.state, l.discarded)
        }

    override suspend fun refreshStats(): Outcome<Unit> = store.refreshSingle(Slots.METRICS) { getStats(null) }
    override suspend fun refreshValuation(): Outcome<Unit> = store.refreshSingle(Slots.VALUATION) { getValuation(null) }
    override suspend fun refreshPartsValuation(): Outcome<Unit> = store.refreshSingle(Slots.PARTS_VALUATION) { getPartsValuation(null) }
    override suspend fun refreshFiguresValuation(): Outcome<Unit> =
        store.refreshSingle(Slots.FIGURES_VALUATION) { getMinifigsValuation(null) }
    override suspend fun refreshProfit(): Outcome<Unit> = store.refreshSingle(Slots.PROFIT) { getPnl(null) }

    override suspend fun refreshOverview(period: ChartPeriod): Outcome<Unit> =
        store.refreshSingle(Slots.OVERVIEW, keepOthers = true) {
            getOverview(period, null).mapData { PeriodOverview(period.identifier, it) }
        }
}

/**
 * A finance list, page after page by cursor, as one answer: the sums on every page cover the whole list, so the
 * first page's stay. A server without cursors names no next page and is done after the first.
 */
private suspend fun <T> wholeList(
    next: (T) -> String?,
    joined: (all: T, page: T) -> T,
    fetch: suspend (cursor: String) -> Outcome<T>,
): Outcome<T> {
    val asked = mutableSetOf("")
    var all = fetch("")
    var cursor = (all as? Outcome.Success)?.data?.let(next)
    // A server that names the same cursor again would otherwise keep the fetch going for ever.
    while (cursor != null && asked.add(cursor)) {
        val page = fetch(cursor)
        all = page.mapData { joined((all as Outcome.Success).data, it) }
        cursor = (page as? Outcome.Success)?.data?.let(next)
    }
    return all
}

/** The server's largest page: a common collection fits in one request. */
private const val FINANCE_PAGE = 500

/** A history with success: false has no points that said anything. */
private fun Outcome<PriceHistoryResponse>.history(): Outcome<PriceHistoryView> =
    promised({ it.success }, { null }) { it.asView() }
