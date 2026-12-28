package ch.brickinventoryapp.account.ui.viewmodel

import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.LocationEntryView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceAlertView

/** What settings and its subpages change on the account; the cards only know this interface. */
@Suppress("TooManyFunctions") // What one screen triggers; the app's UI tests implement it, so a split would add public API to every area.
public interface SettingsActions {
    public fun saveSettings(currency: CurrencyCode, condition: Condition)
    public fun saveUserDefaultCondition(condition: Condition?)
    public fun loadAlertOverview()
    public fun changeAlertThreshold(setNumber: String, condition: Condition, direction: AlertDirection, threshold: Money)
    public fun setAlertThreshold(setNumber: String, condition: Condition, direction: AlertDirection, raw: String)
    public fun deleteAlert(setNumber: String, condition: Condition)

    /** Delete with "Undo"; without a page that offers it, delete right away. */
    public fun markAlertForDeletion(alert: PriceAlertView): Unit = deleteAlert(alert.setNumber, alert.condition)

    /** Create an alert as in the web app: set number, condition, direction and threshold (raw). */
    public fun createAlert(setNumber: String, condition: Condition, direction: AlertDirection, raw: String)
    public fun loadOwnLocations()
    public fun createLocation(name: String)
    public fun renameLocation(id: Int, name: String)
    public fun switchLocationDefault(id: Int, isDefault: Boolean)
    public fun deleteLocation(id: Int)

    /** Delete with "Undo"; without a page that offers it, delete right away. */
    public fun markLocationForDeletion(location: LocationEntryView): Unit = deleteLocation(location.id)
}
