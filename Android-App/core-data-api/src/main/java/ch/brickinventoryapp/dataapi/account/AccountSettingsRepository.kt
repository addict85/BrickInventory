package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.AccountSettings
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.DesignState
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * What the account has chosen: currency, price condition, design, empty vouchers. The
 * session reads these on every start and the settings screen writes them; neither needs
 * the profile or the sign-in routes.
 */
interface AccountSettingsRepository {
    suspend fun getSettings(): Outcome<AccountSettings>

    suspend fun getAppTheme(): Outcome<DesignState>

    suspend fun setOwnDesign(theme: Design?): Outcome<DesignState>

    suspend fun updateSettings(currency: CurrencyCode, condition: Condition): Outcome<Unit>

    /** The account's switch „remove empty vouchers“; the server applies it after each balance query. */
    suspend fun setRemoveEmptyVouchers(on: Boolean): Outcome<Unit>

    suspend fun getDefaultCondition(): Outcome<Condition>

    /** null: back to the server's default. */
    suspend fun setUserDefaultCondition(condition: Condition?): Outcome<Unit>
}
