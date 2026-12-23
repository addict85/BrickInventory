package ch.brickinventoryapp.buildlogic

import org.gradle.api.GradleException
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * The pitest summary as the run reads it: a report without a single mutant is red, not a pass.
 *
 * (A passing report is not run here: summarize writes it into the CI summary.)
 *
 * Counter-check: the `all.isEmpty()` check in summarize removed → red "a report without mutants fails the run".
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  the call of requireAllKilled in summarize removed → red "one surviving mutant in a fully killed file fails the run"
 *
 * Counter-checks (planned, verify in test phase):
 *   B  the `own.isEmpty()` check in requireAllKilled removed → red "a fully killed file without mutants fails the run"
 */
class MutationSummaryTest {
    @get:Rule val folder = TemporaryFolder()

    private fun report(mutations: String) = folder.newFile().apply {
        writeText("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<mutations>$mutations</mutations>")
    }

    @Test
    fun `a report without mutants fails the run`() {
        assertThrows(GradleException::class.java) { summarize("core-x", report("")) }
    }

    private fun mutant(source: String, detected: Boolean) =
        "<mutation detected='$detected' status='${if (detected) "KILLED" else "SURVIVED"}'>" +
            "<sourceFile>$source</sourceFile><lineNumber>7</lineNumber><description>negated conditional</description></mutation>"

    @Test
    fun `one surviving mutant in a fully killed file fails the run`() {
        val xml = mutant("TrustDecision.kt", true) + mutant("TrustDecision.kt", false) + mutant("Other.kt", true)
        val error = assertThrows(GradleException::class.java) { summarize("core-x", report(xml), listOf("TrustDecision.kt")) }
        assertTrue(error.message!!, error.message!!.contains("TrustDecision.kt:7"))
    }

    @Test
    fun `a fully killed file without mutants fails the run`() {
        val xml = mutant("Other.kt", true)
        assertThrows(GradleException::class.java) { summarize("core-x", report(xml), listOf("TrustDecision.kt")) }
    }
}
