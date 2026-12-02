package ch.brickinventoryapp.management.ui

import kotlinx.serialization.Serializable

/** Die Verwalterseite. */
@Serializable
public sealed interface ManagementTarget {
    @Serializable public data object Monitoring : ManagementTarget
}
