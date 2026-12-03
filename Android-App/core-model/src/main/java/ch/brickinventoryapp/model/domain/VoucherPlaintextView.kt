package ch.brickinventoryapp.model.domain

/** Number and PIN in plaintext for display; the screen does not know the server model. */
public data class PlaintextView(val id: Int, val number: String, val pin: String?)

/** The server's mask for the PIN, for display. */
public const val PIN_MASK_DISPLAY: String = VOUCHER_PIN_MASK

public fun isMaskedNumber(number: String): Boolean = isVoucherMask(number)
