package ch.brickinventoryapp.collection

import ch.brickinventoryapp.collection.ui.screens.setNumberCandidates
import org.json.JSONObject
import org.junit.Test

/**
 * Which number in a recognized text is the set number? The cases with their reasons stand in
 * `set-number-corpus.json` (test resources), so that a new one needs no code. The minimum counts at the
 * end keep the loop from passing over an empty or one-sided file.
 *
 * Counter-check: QUANTITY_WORD no longer sorts out → red "every case of the corpus …" (a part count wins).
 */
class SetNumberCorpusTest {

    private val corpus by lazy {
        JSONObject(checkNotNull(javaClass.getResource("/set-number-corpus.json")).readText())
            .getJSONArray("cases")
    }

    @Test
    fun `every case of the corpus delivers its first candidate`() {
        var withExpectation = 0
        var withoutCandidate = 0
        var threeDigit = 0
        for (i in 0 until corpus.length()) {
            val item = corpus.getJSONObject(i)
            val text = item.getString("text")
            val expected = if (item.isNull("expected")) null else item.getString("expected")
            val why = item.getString("why")
            val k = setNumberCandidates(text)
            val actual = k.firstOrNull()
            assert(actual == expected) {
                "Corpus case $i: ${text.replace("\n", "\\n")}\n" +
                    "  expected: $expected\n  got: $actual  (all: $k)\n  why: $why"
            }
            if (expected == null) withoutCandidate++ else withExpectation++
            if (expected != null && expected.length == 3) threeDigit++
        }

        // Self-proof 1: the corpus was really read and is not empty.
        assert(corpus.length() >= 15) {
            "Only ${corpus.length()} cases in the corpus — file shrunk or wrong path?"
        }
        // Self-proof 2: both directions are represented. Without this the
        // corpus could degrade into nothing but misses and still be green.
        assert(withExpectation >= 10) { "only $withExpectation cases with an expected number" }
        assert(withoutCandidate >= 2) { "only $withoutCandidate cases that must deliver nothing at all" }
        // Self-proof 3: three-digit legacy sets are covered.
        assert(threeDigit >= 2) { "only $threeDigit three-digit set numbers in the corpus" }
    }
}
