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
public interface ValuationRepository {
    public suspend fun getValuation(accounts: AccountSelection? = null): Outcome<ValuationView>

    public suspend fun getPartsValuation(accounts: AccountSelection? = null): Outcome<PartsValuationView>

    public suspend fun getMinifigsValuation(accounts: AccountSelection? = null): Outcome<FiguresValuationView>

    public fun observeValuation(): Flow<Local<ValuationView>>
    public fun observePartsValuation(): Flow<Local<PartsValuationView>>
    public fun observeFiguresValuation(): Flow<Local<FiguresValuationView>>

    public suspend fun refreshValuation(): Outcome<Unit>
    public suspend fun refreshPartsValuation(): Outcome<Unit>
    public suspend fun refreshFiguresValuation(): Outcome<Unit>
}
