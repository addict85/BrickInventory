package ch.brickinventoryapp.model.domain

import java.math.BigDecimal
import java.math.RoundingMode

/**
 * An amount in ten-thousandths, as the server holds it (NUMERIC(12,4), `Web-App/src/infra/money.ts`):
 * integral, so that comparisons do not hang on binary fractions. No sums or products: totals, values
 * and gains come from the server, so the app cannot compute a figure of its own. The currency stands on
 * account or response; a field next to it carries it where the server names it.
 */
@JvmInline
public value class Money(public val tenThousandths: Long) : Comparable<Money> {
    public val positive: Boolean get() = tenThousandths > 0

    override fun compareTo(other: Money): Int = tenThousandths.compareTo(other.tenThousandths)

    public fun asBigDecimal(): BigDecimal = BigDecimal.valueOf(tenThousandths, PLACES)

    /** To cents, halves away from zero like the server's toCents(). */
    public fun toCents(): BigDecimal = asBigDecimal().setScale(2, RoundingMode.HALF_UP)

    /** For the wire format and for chart heights; calculation uses [tenThousandths]. */
    public fun asDouble(): Double = tenThousandths / FACTOR.toDouble()

    override fun toString(): String = asBigDecimal().toPlainString()

    public companion object {
        private const val PLACES = 4
        private const val FACTOR = 10_000L
        public val NULL: Money = Money(0)

        /** Like the server's inTenThousandths(); what is not a finite number is not an amount. */
        public fun from(amount: Double): Money? = if (amount.isFinite()) Money(Math.round(amount * FACTOR)) else null

        public fun from(amount: BigDecimal): Money = Money(amount.setScale(PLACES, RoundingMode.HALF_UP).unscaledValue().toLong())

        /** An amount as the server's text („12.50“); unreadable means no amount. */
        public fun fromText(text: String?): Money? = text?.trim()?.toBigDecimalOrNull()?.let { from(it) }
    }
}

public fun Double?.asMoney(): Money? = this?.let { Money.from(it) }

/** For required fields: what is not a finite number counts as null instead of discarding the whole response. */
public fun Double.asMoneyRequired(): Money = Money.from(this) ?: Money.NULL
