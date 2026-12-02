package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.VoucherPlaintext
import ch.brickinventoryapp.model.domain.PlaintextView

public fun VoucherPlaintext.asView(): PlaintextView = PlaintextView(id, number, pin)
