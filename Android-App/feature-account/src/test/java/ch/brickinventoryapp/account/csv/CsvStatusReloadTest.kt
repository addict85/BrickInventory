package ch.brickinventoryapp.account.csv

import ch.brickinventoryapp.model.domain.RunStatus
import org.junit.Test

/**
 * A finished CSV import reloads the data EXACTLY ONCE. [csvSequence] holds the decision without a
 * `Context`, so the test runs the whole transition table; the order in CsvImportCoordinator (decide,
 * then overwrite the state) and the reload itself are checked by CsvImportViewModelTest.
 *
 * Counter-checks:
 *   A  csvSequence() returns RELOAD for a finished status regardless of `wasBeforeActive` → red
 *      “an import finished hours ago does not reload” (only that one: “only the transition reloads”
 *      expects exactly this answer)
 */
class CsvStatusReloadTest {

    @Test
    fun `only the transition reloads`() {
        assert(csvSequence(wasBeforeActive = true, status = RunStatus.DONE) == CsvSequence.RELOAD) {
            "An import that has just finished must reload the data — " +
                "otherwise the old list stays after the import."
        }
    }

    @Test
    fun `an import finished hours ago does not reload`() {
        // The jump back: the stream keeps reporting „done“ without anything
        // having run before.
        for (status in listOf("done", "cancelled", "finished")) {
            assert(csvSequence(wasBeforeActive = false, status = RunStatus.from(status)) == CsvSequence.NOTHING) {
                "Status message \"$status\" without a previous run triggers a reload. " +
                    "The SSE stream sends them every few seconds — the gallery then " +
                    "keeps falling back to page 1."
            }
        }
    }

    @Test
    fun `a running import starts the service exactly once`() {
        for (status in listOf("running", "pending")) {
            assert(csvSequence(wasBeforeActive = false, status = RunStatus.from(status)) == CsvSequence.SERVICE_START) {
                "On starting up (\"$status\") the background follow-up must start"
            }
            assert(csvSequence(wasBeforeActive = true, status = RunStatus.from(status)) == CsvSequence.NOTHING) {
                "Every progress row starts the service again — the same pattern " +
                    "as the jump back, only at another place."
            }
        }
    }

    @Test
    fun `pending counts as running`() {
        // Otherwise the app seems frozen between job acceptance and the first line:
        // no banner, no service.
        assert(importRunning(RunStatus.WAITING)) { "pending no longer counts as running" }
        assert(importRunning(RunStatus.RUNNING)) { "running no longer counts as running" }
        assert(!importRunning(RunStatus.DONE)) { "done counts as running" }
        assert(!importRunning(null)) { "a message without a state counts as running" }
    }

    @Test
    fun `an error does not reload`() {
        // A failed import has delivered nothing worth reloading
        // — and would reset the list anyway.
        assert(csvSequence(wasBeforeActive = true, status = RunStatus.ERROR) == CsvSequence.ERROR_CLEAN_UP)
        assert(csvSequence(wasBeforeActive = false, status = RunStatus.ERROR) == CsvSequence.ERROR_CLEAN_UP)
    }

    @Test
    fun `a message without state triggers nothing`() {
        // status == null does not mean „finished“ but „incomplete message“.
        assert(csvSequence(wasBeforeActive = true, status = null) == CsvSequence.NOTHING)
        assert(csvSequence(wasBeforeActive = false, status = null) == CsvSequence.NOTHING)
    }
}
