package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.ProfitView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.ValueHistoryView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow
/**
 * Prices, valuation, history and profit/loss.
 * An interface so that ViewModels and tests do not depend on the implementation with
 * Retrofit and store (FinancesRepositoryImpl).
 */
@Suppress("TooManyFunctions") // One interface per server area, as its routes are grouped; splitting it is still open.
interface FinancesRepository {
    suspend fun getSetPrice(setNumber: String): Outcome<SetPriceView>

    suspend fun getSetPriceHistory(setNumber: String): Outcome<PriceHistoryView>

    suspend fun getPartPriceHistory(partNumber: String, colorId: Int): Outcome<PriceHistoryView>

    suspend fun getFigPriceHistory(figNumber: String): Outcome<PriceHistoryView>

    suspend fun getPartsValuation(accounts: AccountSelection? = null): Outcome<PartsValuationView>

    suspend fun getMinifigsValuation(accounts: AccountSelection? = null): Outcome<FiguresValuationView>

    suspend fun getValuation(accounts: AccountSelection? = null): Outcome<ValuationView>

    suspend fun getPnl(accounts: AccountSelection? = null): Outcome<ProfitView>

    suspend fun getPortfolioHistory(period: String = "week", accounts: AccountSelection? = null): Outcome<ValueHistoryView>

    suspend fun getStats(accounts: AccountSelection? = null): Outcome<MetricsView?>

    /*
     * One's own scope from the store, shown at once; each refresh… replaces its row on success
     * and leaves it on an error. The get… above ask the server alone (selected accounts).
     */
    fun observeStats(): Flow<Local<MetricsView>>
    fun observeValuation(): Flow<Local<ValuationView>>
    fun observePartsValuation(): Flow<Local<PartsValuationView>>
    fun observeFiguresValuation(): Flow<Local<FiguresValuationView>>
    fun observeProfit(): Flow<Local<ProfitView>>
    fun observeHistory(period: String): Flow<Local<ValueHistoryView>>

    suspend fun refreshStats(): Outcome<Unit>
    suspend fun refreshValuation(): Outcome<Unit>
    suspend fun refreshPartsValuation(): Outcome<Unit>
    suspend fun refreshFiguresValuation(): Outcome<Unit>
    suspend fun refreshProfit(): Outcome<Unit>
    suspend fun refreshHistory(period: String): Outcome<Unit>
}
