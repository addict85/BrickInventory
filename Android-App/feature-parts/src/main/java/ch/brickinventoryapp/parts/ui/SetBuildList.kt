package ch.brickinventoryapp.parts.ui

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation

/** The BrickLink wanted list on a build list page; [files] waits for the page to save it. */
public data class WantedUiState(
    /** null: any condition. */
    val condition: Condition? = null,
    val action: Operation = Operation.Done,
    val files: WantedFiles? = null,
)

/** The build list opened from a set's detail: this one set, every row starting with what is there. */
public data class SetBuildListUiState(
    val setNumber: String = "",
    val name: String = setNumber,
    val fetch: Load<Unit> = Load.Loading,
    val groups: List<ColorGroup> = emptyList(),
    val keeping: Keeping = Keeping.SAVED,
    /** Fetching a set's parts once more, when it has none. */
    val importing: Operation = Operation.Done,
) {
    val missing: Int get() = groups.missing

    /** What becomes of a reduced row, as the page explains it. */
    public enum class Keeping {
        /** With the set, on every device. */
        SAVED,

        /** Not at all: nobody in the household owns the set. */
        FOREIGN,

        /** Not at all: the server is older than the function. */
        OLD_SERVER,

        /** Not at all: a list saved now would say that what could not be read is complete. */
        INCOMPLETE,
    }
}

/** The stored amounts as what is there. More missing than the set has today counts as nothing there. */
internal fun List<PlPart>.presentAfter(stored: MissingParts): List<PlPart> =
    map { it.copy(present = (it.quantity - stored.of(it)).coerceAtLeast(0)) }

private fun MissingParts.of(part: PlPart): Int =
    (if (part.isFig) minifigs[part.partNumber] else parts[PartialKey(part.partNumber, part.colorId)]) ?: 0

/**
 * The whole list as it is stored. A row Rebrickable gives no color to (negative number) is left out: the server
 * takes none, and would refuse the list with it.
 */
internal fun List<PlPart>.asMissing(): MissingParts {
    val (figures, parts) = filter { it.missing > 0 }.partition { it.isFig }
    return MissingParts(
        parts.filter { it.colorId >= 0 }.associate { PartialKey(it.partNumber, it.colorId) to it.missing },
        figures.associate { it.partNumber to it.missing }
    )
}
