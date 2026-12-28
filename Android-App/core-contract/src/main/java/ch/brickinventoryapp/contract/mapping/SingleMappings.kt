package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.BrickColor
import ch.brickinventoryapp.contract.CsvKind
import ch.brickinventoryapp.contract.PriceAlert
import ch.brickinventoryapp.contract.StartupStatus
import ch.brickinventoryapp.contract.Voucher
import ch.brickinventoryapp.model.domain.ColorView
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.parseInstant

public fun CsvImportKind.asData(): CsvKind = when (this) {
    CsvImportKind.SETS -> CsvKind.SETS
    CsvImportKind.PARTS -> CsvKind.PARTS
    CsvImportKind.MINIFIGS -> CsvKind.MINIFIGS
    CsvImportKind.WANTED_LIST -> CsvKind.WANTED_LIST
    CsvImportKind.PRICE_ALERTS -> CsvKind.PRICE_ALERTS
}

public fun CsvKind.asView(): CsvImportKind = CsvImportKind.valueOf(name)

public fun StartupStatus.asView(): StartStateView = StartStateView(
    ready = ready,
    step = stepParts.map { it.asView() },
    stepDetail = sub,
    progress = progress,
    total = total
)

public fun BrickColor.asView(): ColorView = ColorView(id, name, hex)

public fun Voucher.asView(): VoucherView = VoucherView(
    id,
    number,
    pin,
    amount.asMoneyRequired(),
    currency,
    hasPdf,
    parseInstant(createdAt),
    parseInstant(balanceCheckedAt)
)

public fun PriceAlert.asView(): PriceAlertView = PriceAlertView(
    setNumber, condition, direction, threshold.asMoneyRequired(), currencyCode,
    triggered, parseInstant(lastTriggeredAt), lastPrice.asMoney(), name, imageLocal, imageUrl, setImgUrl, owns
)
