package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.SelectionField
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * The currency sent with the purchase price: none without a price, and none when it is the
 * account's own, so that the request stays the one older servers know.
 */
internal fun purchaseCurrency(withPrice: Boolean, paidIn: String, account: CurrencyCode): CurrencyCode? =
    CurrencyCode(paidIn).takeIf { withPrice && it != account }

internal fun dayOrNull(day: String?): LocalDate? = day?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

/** Whether anything about the purchase was entered: then cancelling asks first. */
internal fun purchaseChanged(price: String, paidIn: String, account: CurrencyCode, day: String?) =
    price.isNotEmpty() || paidIn != account.code || day != null

private fun dayStart(day: String): Instant? = dayOrNull(day)?.atStartOfDay(ZoneOffset.UTC)?.toInstant()

/** Currency and day of the purchase, as in the web app's add dialog; without a day the server takes today. */
@Composable
internal fun PaidInAndDay(paidIn: String, onPaidIn: (String) -> Unit, day: String?, onDay: (String) -> Unit) {
    var picking by rememberSaveable { mutableStateOf(false) }
    SelectionField(stringResource(R.string.gallery_purchase_currency),
        CurrencyCode.SELECTABLE.map { it.code to it.code }, chosen = paidIn, onChoice = onPaidIn,
        modifier = Modifier.fillMaxWidth())
    PurchaseDate(day?.let(::dayStart), stringResource(R.string.gallery_purchase_today)) { picking = true }
    if (picking) PurchaseDatePicker(day?.let(::dayStart), onDismiss = { picking = false }, onPick = onDay)
}
