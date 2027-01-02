package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.QuantityStepper
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.ui.util.fmtInput
import ch.brickinventoryapp.uiinventory.ui.ConditionRow
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uiinventory.ui.PurchasePriceField
import ch.brickinventoryapp.uiinventory.ui.StorageLocationEntry

/** What the fields start from: the account's defaults, its currency, the household and the storage locations. */
internal class EntryDefaults(
    val members: List<MemberView>,
    val condition: Condition,
    /** The preselected storage location; empty means none. */
    val storageLocation: String,
    val storageLocations: List<String>,
    currency: CurrencyCode,
) {
    // As in the web app: a price paid in euros abroad goes in as euros and the server converts it.
    val currency: CurrencyCode = currency.takeIf { it.known } ?: CurrencyCode.DEFAULT

    // One's own account: whoever chooses nothing enters for themself.
    val owner: Int? = members.firstOrNull { it.isSelf }?.id
}

/**
 * What someone enters about a copy: one group for „Set hinzufügen“ and the scan's dialog, so that both ask for the
 * same things, check them alike and notice alike that something would be lost.
 */
@Stable
internal class EntryForm(start: EntryDefaults) {
    private var defaults by mutableStateOf(start)
    var quantity by mutableIntStateOf(1)
    var price by mutableStateOf("")
    var paidIn by mutableStateOf(defaults.currency.code)

    /** null: today, decided by the server; the field shows today's date for it. */
    var day by mutableStateOf<String?>(null)
    var condition by mutableStateOf(defaults.condition)
    var owner by mutableStateOf(defaults.owner)
    var storageLocation by mutableStateOf(defaults.storageLocation)

    val changed: Boolean
        get() = quantity != 1 || condition != defaults.condition || storageLocation != defaults.storageLocation ||
            purchaseChanged(price, paidIn, defaults.currency, day)

    /** Household, currency or default location arrived after the dialog opened: they fill what nobody has touched. */
    fun take(late: EntryDefaults) {
        if (owner == defaults.owner) owner = late.owner
        if (paidIn == defaults.currency.code) paidIn = late.currency.code
        if (condition == defaults.condition) condition = late.condition
        if (storageLocation == defaults.storageLocation) storageLocation = late.storageLocation
        defaults = late
    }

    /** A refused entry again as it was typed. One without a condition never was in this form (a scan's number). */
    fun fill(entry: EntryRequest) {
        condition = entry.condition ?: return
        quantity = entry.quantity
        price = entry.purchasePrice?.let { fmtInput(it) }.orEmpty()
        paidIn = (entry.currency ?: defaults.currency).code
        day = entry.purchaseDate?.toString()
        owner = entry.owner ?: defaults.owner
        storageLocation = entry.storageLocation.orEmpty()
    }

    /** The entry for [setNumber]; null on an unreadable price: the field shows the error, nothing is sent. */
    fun request(setNumber: String): EntryRequest? {
        if (NumericInput.priceInvalid(price)) return null
        val amount = NumericInput.readMoney(price)
        return EntryRequest(
            setNumber = setNumber,
            quantity = quantity,
            purchasePrice = amount,
            condition = condition,
            // Without a household, send nothing at all: the server then stays on one's own account.
            owner = owner.takeIf { defaults.members.size > 1 },
            storageLocation = storageLocation.trim().takeIf { it.isNotEmpty() },
            currency = purchaseCurrency(amount != null, paidIn, defaults.currency),
            purchaseDate = dayOrNull(day),
        )
    }

    companion object {
        fun saver(defaults: EntryDefaults): Saver<EntryForm, Any> = Saver(
            save = { arrayListOf(it.quantity, it.price, it.paidIn, it.day, it.condition, it.owner, it.storageLocation) },
            restore = { saved ->
                val v = saved as List<*>
                EntryForm(defaults).apply {
                    quantity = v[0] as Int
                    price = v[1] as String
                    paidIn = v[2] as String
                    day = v[3] as String?
                    condition = v[4] as Condition
                    owner = v[5] as Int?
                    storageLocation = v[6] as String
                }
            },
        )
    }
}

/** Survives a rotation; new for each [scanned] set. [start]: an entry that came back, as it was typed. */
@Composable
internal fun rememberEntryForm(defaults: EntryDefaults, scanned: String? = null, start: EntryRequest? = null): EntryForm {
    val form = rememberSaveable(scanned, saver = EntryForm.saver(defaults)) { EntryForm(defaults).apply { start?.let(::fill) } }
    LaunchedEffect(form, defaults.members, defaults.currency, defaults.condition, defaults.storageLocation) { form.take(defaults) }
    return form
}

/** The fields after the set itself; the owner stands before it ([EntryOwner]), as in the web dialog. */
@Composable
internal fun ColumnScope.EntryFields(form: EntryForm, defaults: EntryDefaults, onDone: () -> Unit) {
    QuantityStepper(form.quantity, onFewer = { form.quantity = (form.quantity - 1).coerceAtLeast(1) }, onMore = { form.quantity++ })
    PurchasePriceField(
        form.price,
        { form.price = it },
        stringResource(R.string.gallery_purchase_price),
        CurrencyCode(form.paidIn),
        onDone = onDone,
        onCurrency = { form.paidIn = it.code }
    )
    PurchaseDay(form.day) { form.day = it }
    ConditionRow(condition = form.condition, onConditionChange = { form.condition = it })
    // The STOCK of locations, not the occupied ones: an empty shelf is an option too.
    StorageLocationEntry(form.storageLocation, defaults.storageLocations, { form.storageLocation = it })
}

/** Hides itself without a household. */
@Composable
internal fun EntryOwner(form: EntryForm, defaults: EntryDefaults): Unit =
    OwnerPicker(defaults.members, form.owner, { form.owner = it })
