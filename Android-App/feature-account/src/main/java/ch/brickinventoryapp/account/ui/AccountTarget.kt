package ch.brickinventoryapp.account.ui

import ch.brickinventoryapp.ui.TabTarget
import kotlinx.serialization.Serializable

/** Settings and its subpages. */
@Serializable
public sealed interface AccountTarget {
    @Serializable public data object Settings : AccountTarget, TabTarget {
        override val rollKey: String get() = "settings"
    }

    @Serializable public data object PriceAlarms : AccountTarget

    @Serializable public data object StorageLocations : AccountTarget

    @Serializable public data object Household : AccountTarget

    @Serializable public data object CsvImport : AccountTarget

    @Serializable public data object Trash : AccountTarget

    @Serializable public data object Shares : AccountTarget

    /** Profile and password, and the way to the three pages below. */
    @Serializable public data object Account : AccountTarget

    @Serializable public data object AccountSecurity : AccountTarget

    @Serializable public data object AccountDevices : AccountTarget

    @Serializable public data object AccountDeletion : AccountTarget
}
