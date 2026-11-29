package ch.brickinventoryapp.model.domain

import java.time.Instant

/** „No color“ for the UI — the same value as in the server model, one name. */
const val WITHOUT_COLOR: Int = NO_COLOR

/**
 * What the CSV import offers. An own enumeration, so that the choice in the
 * UI does not hang on the server model; [asData] translates when uploading.
 */
enum class CsvImportKind { SETS, PARTS, MINIFIGS, WANTED_LIST, PRICE_ALARMS }

/** Startup state of the server; [share] is already calculated (0..1), null without a total. */
data class StartStateView(
    val ready: Boolean,
    val step: String?,
    val undercut: String?,
    val progress: Double,
    val total: Int,
) {
    val share: Float? get() = if (total > 0) (progress / total).toFloat().coerceIn(0f, 1f) else null
}

data class ColorView(val id: Int, val name: String, val hex: String?)

/** A voucher; [pin] null means „none“ or „not stored offline“. */
data class VoucherView(
    val id: Int,
    val number: String,
    val pin: String?,
    val amount: Money,
    val currency: CurrencyCode,
    val hasPdf: Boolean,
    val createdAt: Instant?,
    val balanceCheckedAt: Instant?,
)

/** A price alert; [below] is the direction as a boolean instead of a word. */
data class PriceAlertView(
    val setNumber: String,
    val condition: Condition,
    val direction: AlarmDirection,
    val threshold: Money,
    val currencyCode: CurrencyCode,
    val triggered: Boolean,
    val lastlyAt: Instant?,
    val lastlyPrice: Money?,
    val name: String?,
    val imageLocal: String?,
    val imageUrl: String?,
    val setImgUrl: String?,
    val owns: Boolean,
) {
    val below: Boolean get() = direction == AlarmDirection.BELOW
}

/** What has triggered since the last mark; [brand] is the server's time for the next question. */
data class AlarmFetchView(val alerts: List<PriceAlertView>, val brand: String?)
