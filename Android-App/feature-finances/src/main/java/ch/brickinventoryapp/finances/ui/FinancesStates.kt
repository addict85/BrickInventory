package ch.brickinventoryapp.finances.ui

import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PlaintextView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation

/** Finances: its own flow, so reloading the history for a new period redraws only this tab. */
public data class FinanceUiState(
    val valuation: ValuationView? = null,
    val partsValuation: PartsValuationView? = null,
    val figsValuation: FiguresValuationView? = null,
    /** Separate from the overview: one shared loading state let either end the other's display. */
    val valuationLoad: Load<Unit> = Load.Data(Unit),
    /** Parts and figures next to the sets: a failure leaves the sets and offers a retry. */
    val extrasLoad: Load<Unit> = Load.Data(Unit),
    /** Cards, price range and chart of [period], as the server computed them. */
    val overview: FinanceOverviewView? = null,
    val overviewLoad: Load<Unit> = Load.Data(Unit),
    /** [overview] is the stored snapshot, not one fetched now: the screen says from when. */
    val overviewStored: Boolean = false,
    val period: String = "month",
    /**
     * Row kinds shown ("sets", "parts", "figs"; empty = all): in the state, since a `remember` does not survive
     * a detail; empty for all, so adding a kind fetches nothing.
     */
    val categories: Set<String> = emptySet(),
) {
    /** Does the tab show this row kind? An empty selection means: all. */
    public fun shows(category: String): Boolean = categories.isEmpty() || category in categories

    /** Add or remove one row kind; here so the rule is testable without Android. */
    public fun withToggledCategory(category: String): FinanceUiState =
        copy(
            categories = if (category in categories) {
                categories - category
            } else {
                categories + category
            }
        )
}

/** Vouchers in the settings. Which PINs are revealed is UI state; the vouchers stay as the server sends them. */
public data class VoucherUiState(
    val vouchers: List<VoucherView> = emptyList(),
    /** An error stands in place of „keine Gutscheine“ as long as the list is empty. */
    val fetch: Load<Unit> = Load.Data(Unit),
    /** ids whose PIN is currently shown in plain text. */
    val pinVisible: Set<Int> = emptySet(),
    /** The voucher currently being edited; null = new entry. */
    val edited: Int? = null,
    // Form fields as text, the amount too: „12,“ while typing is neither a number nor an error; the server checks.
    val number: String = "",
    val pin: String = "",
    val amount: String = "",
    val currency: String = "CHF",
    /** The chosen PDF file, for as long as it has not yet been uploaded. */
    val pdfName: String? = null,
    /** The released PDF the graph opens in the viewer and acknowledges; only the graph knows the NavController. */
    val pdfTarget: VoucherPdfTarget? = null,
    /** The running step, or the open delete question; null if neither. */
    val confirmation: VoucherConfirmation? = null,
    /** Number and PIN in plain text per id while the page is open; never stored, cleared on leaving. */
    val plaintext: Map<Int, PlaintextView> = emptyMap(),
    /** What the UI should put on the clipboard; it acknowledges. */
    val copyTo: CopyJob? = null,
    /** The card just deleted, for „undo“ in the snackbar; the server keeps it a few days. */
    val deleted: Int? = null,
    val save: Operation = Operation.Done,
    /** The card whose balance is being queried: an id, so only its button shows the spinner. */
    val balanceRunning: Int? = null,
    /** The pass across all cards (progress, cancel); [balanceRunning] names the card it is on. */
    val balanceRun: BalanceRun? = null,
    /** The account's switch „remove empty vouchers“, as the server stored it. */
    val removeEmpty: Boolean = false,
    /** This server asks LEGO for no balance: then nothing on the page offers or promises it. */
    val balanceLookupOff: Boolean = false,
)

/** The sum for a SINGLE currency only (mixed currencies give a plausible wrong number), in BigDecimal. */
internal fun voucherSum(vouchers: List<VoucherView>): Pair<java.math.BigDecimal, CurrencyCode>? {
    val currency = vouchers.map { it.currency }.distinct().singleOrNull() ?: return null
    return vouchers.fold(java.math.BigDecimal.ZERO) { s, g -> s + g.amount.asBigDecimal() }
        .setScale(2, java.math.RoundingMode.HALF_UP) to currency
}

/** A pass across all cards takes minutes (one query per 30 s), so it counts along and shows the wait. */
public data class BalanceRun(
    /** How many cards are already done (successful or not). */
    val done: Int = 0,
    val total: Int = 0,
    /** The card it is currently stuck on. */
    val number: String = "",
    /** Seconds until the next attempt, or 0 while the query runs. */
    val waitSeconds: Int = 0,
)

/** A released PDF; without [id] that of all vouchers. */
public data class VoucherPdfTarget(val id: Int?, val ticket: String)

/** What only happens after the device lock. */
public enum class VoucherStep { PIN_SHOW, NUMBER_COPY, PIN_COPY, PDF, EXPORT, DELETE }

/** [step] for voucher [id] ([id] null: export of all), while it runs. */
public data class VoucherConfirmation(
    val step: VoucherStep,
    val id: Int?,
    val operation: Operation = Operation.Done,
)

public data class CopyJob(val value: String, val isNumber: Boolean)
