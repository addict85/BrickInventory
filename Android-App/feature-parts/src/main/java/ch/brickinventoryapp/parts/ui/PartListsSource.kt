package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.outcome.Outcome

/** A set's rows; not [complete] when its minifigures could not be asked for: then nothing may be derived from what is absent. */
public data class ResolvedSet(val name: String, val parts: List<PlPart>, val complete: Boolean = true)

/** Where the parts list gets its rows from; a double without network in the ViewModel test. */
public interface PartListsSource {
    public suspend fun resolveSetAt(setNumber: String, serverUrl: String): Outcome<ResolvedSet>
    public suspend fun withInventory(parts: List<PlPart>, looseOnly: Boolean, withSubAccounts: Boolean): List<PlPart>?

    /** As in the web app and PDF: by color, then by part number (BrickLink number, where there is one). */
    public fun sorted(parts: Collection<PlPart>): List<PlPart>
}
