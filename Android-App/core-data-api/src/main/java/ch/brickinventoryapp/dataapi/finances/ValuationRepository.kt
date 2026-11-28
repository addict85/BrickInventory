package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.AccountSelection
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * What the stock is worth, for sets, parts and figures. Like the other finance views:
 * one's own scope from the store, shown at once and replaced on a successful refresh;
 * the get… ask the server alone (selected accounts).
 */
interface ValuationRepository {
    suspend fun getValuation(accounts: AccountSelection? = null): Outcome<ValuationView>

    suspend fun getPartsValuation(accounts: AccountSelection? = null): Outcome<PartsValuationView>

    suspend fun getMinifigsValuation(accounts: AccountSelection? = null): Outcome<FiguresValuationView>

    fun observeValuation(): Flow<Local<ValuationView>>
    fun observePartsValuation(): Flow<Local<PartsValuationView>>
    fun observeFiguresValuation(): Flow<Local<FiguresValuationView>>

    suspend fun refreshValuation(): Outcome<Unit>
    suspend fun refreshPartsValuation(): Outcome<Unit>
    suspend fun refreshFiguresValuation(): Outcome<Unit>
}
