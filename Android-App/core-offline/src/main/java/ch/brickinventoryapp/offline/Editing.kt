package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.FigureEntry
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.domain.WantedRequest
import ch.brickinventoryapp.model.local.StockKind

/**
 * A change that waits in the outbox without connection, in domain values; the request from it
 * is built only by core-data when sending. Quantities of sets go as a step, so that two devices
 * together give +2. On disk it lies as [InitialForm].
 */
public sealed class Editing : OfflineStore.Effect {
    /** Which local list the change concerns. */
    public abstract val kind: StockKind

    override val kinds: Set<StockKind> get() = setOf(kind)

    /** What the change applies to (set, part or figure number) — for the hint. */
    public abstract val target: String

    /**
     * The server's version of the entry the user edited, sent as If-Match; null: none known (an older
     * list, an entry only created offline) or an edit that adds up anyway. Only edits that overwrite carry it.
     */
    public open val base: String? get() = null

    /** The same edit on another version: after an own edit went through, or to apply it over a newer one. */
    public open fun rebased(version: String?): Editing = this

    /** Which server entry the version belongs to; edits of one entry share it. */
    public open val entryKey: String? get() = null

    /** What it replaces whole: only the newest edit of one such key still waits, the older ones would be undone by it. */
    public open val replaces: String? get() = null

    /** Whether a stored list shows the edit; if not, neither applying nor losing it touches that list. */
    public open val inList: Boolean get() = true

    public data class SetQuantity(val setNumber: String, val step: Int) : Editing() {
        override val kind: StockKind get() = StockKind.SETS
        override val target: String get() = setNumber
    }

    public data class RecordSet(val request: EntryRequest) : Editing() {
        override val kind: StockKind get() = StockKind.SETS
        override val target: String get() = request.setNumber
    }

    /** The whole list of what a set lacks. No gallery row carries it, so it changes none (see [MissingParts]). */
    public data class SetMissing(val setNumber: String, val missing: MissingParts) : Editing() {
        override val kind: StockKind get() = StockKind.SETS
        override val target: String get() = setNumber
        override val replaces: String get() = "missing/$setNumber"
        override val inList: Boolean get() = false
    }

    public data class CreateWantedItem(val request: WantedRequest) : Editing() {
        override val kind: StockKind get() = StockKind.WANTED_LIST
        override val target: String get() = request.setNumber
    }

    public data class DeleteWantedItem(val setNumber: String, val condition: Condition, val owner: Int?) : Editing() {
        override val kind: StockKind get() = StockKind.WANTED_LIST
        override val target: String get() = setNumber
    }

    public data class RecordPart(val entry: PartEntry) : Editing() {
        override val kind: StockKind get() = StockKind.MANUAL_PARTS
        override val target: String get() = entry.number
    }

    /** The change carries the new quantity and, if the previous one was known, the step there. */
    public data class EditPart(
        val partNumber: String,
        val colorId: Int,
        val change: QuantityChange,
        val owner: Int?,
        override val base: String? = null
    ) : Editing() {
        override val kind: StockKind get() = StockKind.MANUAL_PARTS
        override val target: String get() = partNumber
        override val entryKey: String get() = partEntry(partNumber, colorId, owner)
        override fun rebased(version: String?): Editing = copy(base = version)

        /** Whether [p] is the row this edit means; without an owner the own one, first in the list. */
        public fun matches(p: ManualPartView): Boolean = samePart(p, partNumber, colorId, owner)
    }

    /** Deleting waits like every change; what the server no longer knows counts as deleted. */
    public data class DeletePart(
        val partNumber: String,
        val colorId: Int,
        val owner: Int?,
        override val base: String? = null
    ) : Editing() {
        override val kind: StockKind get() = StockKind.MANUAL_PARTS
        override val target: String get() = partNumber
        override val entryKey: String get() = partEntry(partNumber, colorId, owner)
        override fun rebased(version: String?): Editing = copy(base = version)
        internal fun matches(p: ManualPartView): Boolean = samePart(p, partNumber, colorId, owner)
    }

    public data class RecordFigure(val entry: FigureEntry) : Editing() {
        override val kind: StockKind get() = StockKind.MANUAL_FIGURES
        override val target: String get() = entry.number
    }

    public data class EditFigure(
        val figNumber: String,
        val change: QuantityChange,
        val owner: Int?,
        override val base: String? = null
    ) : Editing() {
        override val kind: StockKind get() = StockKind.MANUAL_FIGURES
        override val target: String get() = figNumber
        override val entryKey: String get() = figureEntry(figNumber, owner)
        override fun rebased(version: String?): Editing = copy(base = version)

        /** Whether [f] is the row this edit means; without an owner the own one, first in the list. */
        public fun matches(f: ManualMinifigView): Boolean = sameFigure(f, figNumber, owner)
    }

    public data class DeleteFigure(val figNumber: String, val owner: Int?, override val base: String? = null) : Editing() {
        override val kind: StockKind get() = StockKind.MANUAL_FIGURES
        override val target: String get() = figNumber
        override val entryKey: String get() = figureEntry(figNumber, owner)
        override fun rebased(version: String?): Editing = copy(base = version)
        internal fun matches(f: ManualMinifigView): Boolean = sameFigure(f, figNumber, owner)
    }
}

/** Whether [p] is the row an edit names; without an [owner] any account's. */
internal fun samePart(p: ManualPartView, number: String, colorId: Int, owner: Int?): Boolean =
    p.partNumber == number && p.colorId == colorId && (owner == null || p.userId == owner)

internal fun sameFigure(f: ManualMinifigView, number: String, owner: Int?): Boolean =
    f.figNumber == number && (owner == null || f.userId == owner)

private fun partEntry(number: String, colorId: Int, owner: Int?) = "part/$number/$colorId/${owner ?: ""}"

private fun figureEntry(number: String, owner: Int?) = "figure/$number/${owner ?: ""}"
