package ch.brickinventoryapp.data.stream

import ch.brickinventoryapp.dataapi.collection.CsvImportRepository
import ch.brickinventoryapp.dataapi.collection.SetFilesRepository
import ch.brickinventoryapp.model.domain.CsvImportStatusView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.FlowCollector
import kotlinx.coroutines.flow.flow
import javax.inject.Inject

/** Via the SSE stream, with the status query as fallback. */
public class CsvImportObserver @Inject constructor(
    private val stream: CsvImportStream,
    private val files: SetFilesRepository,
) : CsvImportRepository {

    override fun observe(): Flow<CsvImportStatusView> = flow {
        var backoffMs = BACKOFF_START_MS
        while (true) {
            var disconnected = false
            catchUnlessCancelled {
                stream.stream().collect { event ->
                    when (event) {
                        is CsvImportSseClient.Event.Status -> {
                            backoffMs = BACKOFF_START_MS
                            emit(event.status)
                        }
                        is CsvImportSseClient.Event.Failed -> disconnected = true
                    }
                }
            }.onFailure { disconnected = true }
            if (disconnected) {
                // Look once so that the bar does not hang on the last state.
                poll()
                delay(backoffMs)
                backoffMs = minOf(backoffMs * 2, BACKOFF_MAX_MS)
            }
        }
    }

    /** A failed look is no state: the bar keeps the last one, and the stream is retried with back-off. */
    private suspend fun FlowCollector<CsvImportStatusView>.poll() {
        when (val r = catchUnlessCancelled { files.getCsvImportStatus() }.getOrNull()) {
            is Outcome.Success -> emit(r.data)
            is Outcome.Failure, null -> Unit
        }
    }

    override suspend fun cancel(): Outcome<Unit> = files.cancelCsvImport()

    private companion object {
        const val BACKOFF_START_MS = 5_000L
        const val BACKOFF_MAX_MS = 60_000L
    }
}
