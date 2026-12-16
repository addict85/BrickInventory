package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.ChartPeriod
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
public interface FinancesRepository : ValuationRepository, PriceHistoryRepository {
    public suspend fun getPnl(accounts: AccountSelection? = null): Outcome<ProfitView>

    /** Cards, price range and chart for [period] from one server snapshot. */
    public suspend fun getOverview(period: ChartPeriod, accounts: AccountSelection? = null): Outcome<FinanceOverviewView>

    public suspend fun getStats(accounts: AccountSelection? = null): Outcome<MetricsView?>

    /*
     * One's own scope from the store, shown at once; each refresh… replaces its row on success
     * and leaves it on an error. The get… above ask the server alone (selected accounts).
     */
    public fun observeStats(): Flow<Local<MetricsView>>
    public fun observeProfit(): Flow<Local<ProfitView>>
    public fun observeOverview(period: ChartPeriod): Flow<Local<FinanceOverviewView>>

    public suspend fun refreshStats(): Outcome<Unit>
    public suspend fun refreshProfit(): Outcome<Unit>
    public suspend fun refreshOverview(period: ChartPeriod): Outcome<Unit>
}
