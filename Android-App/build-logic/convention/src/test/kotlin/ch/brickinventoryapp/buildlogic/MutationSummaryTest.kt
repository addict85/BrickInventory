package ch.brickinventoryapp.buildlogic

import org.gradle.api.GradleException
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * The pitest summary as the run reads it: a report without a single mutant is red, not a pass.
 *
 * (A passing report is not run here: summarize writes it into the CI summary.)
 *
 * Counter-check: the `all.isEmpty()` check in summarize removed → red "a report without mutants fails the run".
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
}
