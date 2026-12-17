package ch.brickinventoryapp.buildlogic.text

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Table test of the quote check: each row is a resource line and whether it is a finding.
 *
 * Counter-checks (each alone, this test red on the named row):
 *   the regex without ‚‘ → "single German quotes";
 *   the regex with « » added → "Swiss quotes pass".
 */
class SwissQuotesTest {

    @Test
    fun `only German-German quotes are findings`() {
        val rows = listOf(
            "Swiss quotes pass" to ("""<string name="a">Kein Treffer für «%1${'$'}s»</string>""" to false),
            "nested Swiss quotes pass" to ("""<string name="b">«Er sagte ‹Hallo›»</string>""" to false),
            "German quotes" to ("""<string name="c">„Allgemein“ übernimmt</string>""" to true),
            "single German quotes" to ("""<string name="d">‚Set‘</string>""" to true),
            "an opening quote alone" to ("""<!-- „75192-1 -->""" to true),
        )
        val wrong = rows.mapNotNull { (name, row) ->
            val (line, finding) = row
            name.takeIf { SwissQuotes.findings(line).isNotEmpty() != finding }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun `a finding names its line`() {
        assertEquals(listOf("2: <b>„x“</b>"), SwissQuotes.findings("<a>«x»</a>\n  <b>„x“</b>\n"))
    }
}
