package ch.brickinventoryapp.contract

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.model.domain.CsvFailedRowView
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The import result lists the rows to read in again: every row that was not saved, with the
 * server's sentence or else its code. A timeout or an interrupted run is only a warning, but its
 * row was not saved either, so it belongs in the list (as on the web).
 *
 * Counter-check (measured red here): the filter with `&& !it.isWarning` → red, the timeout row
 * is missing.
 */
class CsvFailedRowsTest {

    @Test
    fun `every row not saved counts as failed, with the sentence or else the code`() {
        val result = CsvImportResult(
            success = true,
            total = 4,
            results = listOf(
                CsvImportRow(setNumber = "75192-1", row = 2, success = true),
                CsvImportRow(setNumber = "10294-1", row = 3, isWarning = true, error = "Timeout"),
                CsvImportRow(setNumber = "99999-1", row = 4, error = "Set unbekannt"),
                CsvImportRow(setNumber = "x", row = 5, code = "INVALID_NUMBER"),
            ),
        )
        assertEquals(
            listOf(
                CsvFailedRowView(3, "10294-1", "Timeout"),
                CsvFailedRowView(4, "99999-1", "Set unbekannt"),
                CsvFailedRowView(5, "x", "INVALID_NUMBER")
            ),
            result.asView().failed,
        )
    }
}
