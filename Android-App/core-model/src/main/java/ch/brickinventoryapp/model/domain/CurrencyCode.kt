package ch.brickinventoryapp.model.domain

import kotlinx.serialization.Serializable

/**
 * A currency as ISO code. On the wire a mere text (value class), so that nothing changes in the contract; in
 * code an own type, so that no set name or amount accidentally passes as a currency. The code is only checked
 * by the display: an unknown one it shows as text before the amount instead of discarding the response.
 */
@Serializable
@JvmInline
public value class CurrencyCode(public val code: String) {
    /** Empty means: the server named none. */
    public val known: Boolean get() = code.isNotBlank()

    override fun toString(): String = code

    public companion object {
        public val EUR: CurrencyCode = CurrencyCode("EUR")
        public val CHF: CurrencyCode = CurrencyCode("CHF")
        public val NONE: CurrencyCode = CurrencyCode("")

        /** Before the server names the account's currency: the app is made for Swiss collections. */
        public val DEFAULT: CurrencyCode = CHF

        /**
         * Every currency the server accepts (Web-App `CURRENCIES`), CHF first. One list for
         * settings, purchases and vouchers: a code offered in one place but refused in another
         * only shows up as an error after saving.
         */
        public val SELECTABLE: List<CurrencyCode> = listOf("CHF", "EUR", "USD", "GBP", "SEK", "NOK", "AUD", "CAD", "DKK").map(
            ::CurrencyCode
        )
    }
}
