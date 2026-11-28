package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * Key figures, profit/loss and the finance overview here; valuation and single prices through
 * the narrower interfaces it joins. An interface so that ViewModels and tests do not depend
 * on the implementation with Retrofit and store (FinancesRepositoryImpl).
 */
interface FinancesRepository : ValuationRepository, PriceHistoryRepository {
    suspend fun getPnl(accounts: AccountSelection? = null): Outcome<ProfitView>

    /** Cards, price range and chart for [period] from one server snapshot. */
    suspend fun getOverview(period: String, accounts: AccountSelection? = null): Outcome<FinanceOverviewView>

    suspend fun getStats(accounts: AccountSelection? = null): Outcome<MetricsView?>

    /*
     * One's own scope from the store, shown at once; each refresh… replaces its row on success
     * and leaves it on an error. The get… above ask the server alone (selected accounts).
     */
    fun observeStats(): Flow<Local<MetricsView>>
    fun observeProfit(): Flow<Local<ProfitView>>
    fun observeOverview(period: String): Flow<Local<FinanceOverviewView>>

    suspend fun refreshStats(): Outcome<Unit>
    suspend fun refreshProfit(): Outcome<Unit>
    suspend fun refreshOverview(period: String): Outcome<Unit>
}
