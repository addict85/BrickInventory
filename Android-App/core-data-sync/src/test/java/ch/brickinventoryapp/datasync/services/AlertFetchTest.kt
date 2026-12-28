package ch.brickinventoryapp.datasync.services

import ch.brickinventoryapp.datasync.services.alert.AlertFetch
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.AlertFetchView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.test.runTest
import org.junit.Test
import java.time.Instant
import java.util.Locale

/**
 * What the hourly fetch DECIDES.
 *
 * ── Why this test exists ───────────────────────────────────────────────
 *
 * The worker itself only runs with Android. But the decisions inside it are
 * exactly the kind that do NOT stand out in production when they are wrong:
 *
 *   * If the marker isn't advanced, the same notification comes back
 *     every hour — and whoever dismissed it once takes the next one for
 *     a new one.
 *   * If a notification is sent on the very first run, a freshly set-up
 *     app opens with thresholds that were crossed weeks ago.
 *
 * All three are statements about a SEQUENCE of runs. In the source code
 * all you'd see is that a marker exists.
 *
 * That's why [AlertFetch.fetch] takes the query as a parameter and
 * not the BrickRepository — the reasoning is there.
 *
 * Counter-check:
 *   A  the first pass treated like every other one → red “the first pass only marks and reports nothing”
 */
class AlertFetchTest {

    private fun alert(
        sn: String = "10179-1",
        direction: AlertDirection = AlertDirection.BELOW,
        threshold: Double = 200.0,
        price: Double? = 100.0
    ) =
        PriceAlertView(
            setNumber = sn, condition = Condition.NEW, direction = direction,
            threshold = Money.from(threshold)!!, currencyCode = CurrencyCode("EUR"),
            triggered = true, lastAt = Instant.parse("2026-09-19T17:00:00.000Z"),
            lastPrice = price.asMoney(), name = null, imageLocal = null, imageUrl = null, setImgUrl = null, owns = false
        )

    private fun response(vararg a: PriceAlertView, now: String? = "2026-09-19T18:00:00.000Z") =
        Outcome.Success(AlertFetchView(alerts = a.toList(), mark = now))

    @Test
    fun `the first pass only marks and reports nothing`() = runTest {
        // Empty and null MUST behave the SAME: on a device that
        // has already written the marker once, it can be empty.
        for (without in listOf(null, "", "   ")) {
            var askedWith: String? = "nicht gefragt"
            val e = AlertFetch.fetch(without) { since ->
                askedWith = since
                response(alert())
            }
            assert(e is AlertFetch.Outcome.Marked) {
                "marker=${without?.let { "\"$it\"" }}: $e instead of Marked — a freshly " +
                    "set-up app would start with old thresholds"
            }
            assert((e as AlertFetch.Outcome.Marked).newMark == "2026-09-19T18:00:00.000Z")
            assert(askedWith == null) {
                "an empty marker was sent along as `since`: $askedWith"
            }
        }
    }

    @Test
    fun `a further pass reports and advances the mark`() = runTest {
        var askedWith: String? = null
        val e = AlertFetch.fetch("2026-09-19T17:30:00.000Z") { since ->
            askedWith = since
            response(alert(), alert(sn = "75192-1"))
        }
        assert(e is AlertFetch.Outcome.Fetched) { "$e instead of Fetched" }
        e as AlertFetch.Outcome.Fetched
        assert(e.messages.size == 2) { "${e.messages.size} messages instead of two" }
        // The new marker is the SERVER's, not the one passed in and not
        // the phone's clock. Otherwise clock drift would decide
        // whether a notification arrives twice or not at all.
        assert(e.newMark == "2026-09-19T18:00:00.000Z") { "newMark=${e.newMark}" }
        assert(askedWith == "2026-09-19T17:30:00.000Z") { "asked with $askedWith" }
    }

    @Test
    fun `an empty response is the normal case and still advances the mark`() = runTest {
        // Without this, the next run would query from the old timestamp again
        // — and the span would grow with every quiet hour.
        val e = AlertFetch.fetch("2026-09-19T17:30:00.000Z") { response() }
        assert(e is AlertFetch.Outcome.Fetched) { "$e instead of Fetched" }
        e as AlertFetch.Outcome.Fetched
        assert(e.messages.isEmpty())
        assert(e.newMark == "2026-09-19T18:00:00.000Z")
    }

    @Test
    fun `without a usable response the mark stays as it was`() = runTest {
        val broken = listOf<Pair<String, Outcome<AlertFetchView>>>(
            "Netz weg" to Outcome.Failure.Network("offline"),
            "Server sagt nein" to Outcome.Failure.Refusal(),
            // An older server version doesn't know the field. Then rather no
            // marker at all than a wrong one — it stays with mail dispatch.
            "kein Zeitpunkt" to Outcome.Success(AlertFetchView(emptyList(), mark = null)),
            "leerer Zeitpunkt" to Outcome.Success(AlertFetchView(emptyList(), mark = "")),
        )
        for ((why, r) in broken) {
            val e = AlertFetch.fetch("2026-09-19T17:30:00.000Z") { r }
            assert(e is AlertFetch.Outcome.Failed) {
                "$why: $e instead of Failed — the message would be lost"
            }
        }
    }

    @Test
    fun `the text names set, price and threshold — in the alert's currency`() {
        // Not in the current account currency: the threshold was set in
        // that currency, and 200 CHF is not 200 EUR.
        assert(
            AlertFetch.text(alert(), "faellt unter", "steigt ueber", DE_CH) ==
                "10179-1: EUR\u00a0100.00 (faellt unter EUR\u00a0200.00)"
        )
        assert(
            AlertFetch.text(
                alert(direction = AlertDirection.OVER, threshold = 300.0, price = 350.5),
                "faellt unter", "steigt ueber", DE_CH
            ) ==
                "10179-1: EUR\u00a0350.50 (steigt ueber EUR\u00a0300.00)"
        )
        // Without a known price, the statement stays the threshold — a
        // made-up price would be worse than none.
        assert(
            AlertFetch.text(alert(price = null), "faellt unter", "steigt ueber", DE_CH) ==
                "10179-1: faellt unter EUR\u00a0200.00"
        )
    }

    /**
     * Counter-check: patch alarm-amount-fixed-us (`Locale.US` again) → red
     * „the amounts are in the number format of the app language“.
     */
    @Test
    fun `the amounts are in the number format of the app language`() {
        val text = AlertFetch.text(
            alert(threshold = 1200.0, price = 999.5),
            "faellt unter",
            "steigt ueber",
            Locale.forLanguageTag("de-DE")
        )
        assert(text == "10179-1: 999,50\u00a0€ (faellt unter 1.200,00\u00a0€)") { text }
    }

    private companion object {
        val DE_CH: Locale = Locale.forLanguageTag("de-CH")
    }
}
