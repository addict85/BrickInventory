package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.ValueHistoryView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * Key figures, profit/loss and the value history here; valuation and single prices through
 * the narrower interfaces it joins. An interface so that ViewModels and tests do not depend
 * on the implementation with Retrofit and store (FinancesRepositoryImpl).
 */
interface FinancesRepository : ValuationRepository, PriceHistoryRepository {
    suspend fun getPnl(accounts: AccountSelection? = null): Outcome<ProfitView>

    suspend fun getPortfolioHistory(period: String = "week", accounts: AccountSelection? = null): Outcome<ValueHistoryView>

    suspend fun getStats(accounts: AccountSelection? = null): Outcome<MetricsView?>

    /*
     * One's own scope from the store, shown at once; each refresh… replaces its row on success
     * and leaves it on an error. The get… above ask the server alone (selected accounts).
     */
    fun observeStats(): Flow<Local<MetricsView>>
    fun observeProfit(): Flow<Local<ProfitView>>
    fun observeHistory(period: String): Flow<Local<ValueHistoryView>>

    suspend fun refreshStats(): Outcome<Unit>
    suspend fun refreshProfit(): Outcome<Unit>
    suspend fun refreshHistory(period: String): Outcome<Unit>
}
