package ch.brickinventoryapp.collection.ui.viewmodel

import ch.brickinventoryapp.collection.ui.TilePrice
import ch.brickinventoryapp.collection.ui.tilePrices
import ch.brickinventoryapp.dataapi.finances.FinancesRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.viewmodel.refreshingOn
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.onStart
import javax.inject.Inject

/**
 * The figures the server computes over the gallery's stock: key figures and the tiles' price
 * and P&L. Both go stale with every change in the store, so they follow it here; the list itself
 * stays with the ViewModel. A failure stays silent: the list carries the tab's error.
 */
@OptIn(ExperimentalCoroutinesApi::class)
public class GalleryFigures @Inject constructor(
    private val finances: FinancesRepository,
    private val changes: StockReconciliation,
) {
    /** One's own scope from the store, selected accounts from the server; anew on [due] and on a stock change. */
    internal fun stats(account: Flow<AccountSelection?>, due: Flow<Any>): Flow<MetricsView?> {
        val figuresDue = merge(due, changes.inventoryChanged())
        return account.flatMapLatest { a ->
            if (a == null) {
                finances.observeStats().map { it.single }.refreshingOn(figuresDue) { finances.refreshStats() }
            } else {
                figuresDue.onStart { emit(Unit) }.mapLatest {
                    when (val r = finances.getStats(a)) {
                        is Outcome.Success -> r.data
                        is Outcome.Failure -> null
                    }
                }
            }
        }
    }

    /** If the fetch fails, the old values remain and the tile falls back to the purchase price. */
    internal fun tilePrices(account: Flow<AccountSelection?>, due: Flow<Any>): Flow<Map<String, TilePrice>> {
        val figuresDue = merge(due, changes.inventoryChanged())
        return account.flatMapLatest { a ->
            if (a == null) {
                finances.observeProfit().map { tilePrices(it.single?.sets.orEmpty()) }.refreshingOn(figuresDue) { finances.refreshProfit() }
            } else {
                figuresDue.onStart { emit(Unit) }.mapNotNull {
                    when (val r = finances.getPnl(a)) {
                        is Outcome.Success -> tilePrices(r.data.sets)
                        is Outcome.Failure -> null
                    }
                }
            }
        }
    }
}
