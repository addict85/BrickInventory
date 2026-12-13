package ch.brickinventoryapp.dataapi.collection

import ch.brickinventoryapp.model.domain.CsvImportStatusView
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/** The state of a CSV import, also one from the web app. */
public interface CsvImportRepository {
    /**
     * Every state as long as someone collects. If the stream breaks, it queries once
     * and reconnects with growing delay; if the server closes cleanly, immediately.
     */
    public fun observe(): Flow<CsvImportStatusView>

    /** „No further from here“; sets already created stay. */
    public suspend fun cancel(): Outcome<Unit>
}

/** Background follow-up of a running CSV import; a counter in the test. */
public interface CsvImportRunner {
    public fun start()
    public fun stop()
}
