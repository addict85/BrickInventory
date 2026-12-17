package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.account.ui.CsvUploadUiState
import ch.brickinventoryapp.dataapi.account.ManagementRepository
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.file.Read
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.viewmodel.logoutSequence
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.running
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.OutputStream
import javax.inject.Inject

/**
 * How large a CSV file may be — the same value as CSV_MAX_BYTES in
 * `src/http/fileUpload.ts`. The app must know the limit before sending 20 MB over
 * a mobile network only to get a rejection.
 */
internal const val CSV_MAX_BYTES = 15L * 1024 * 1024

/**
 * The CSV import subpage. Its own ViewModel because it is its own destination: it reads files
 * and uploads them, which none of the other settings pages do. The price alerts page loads its
 * overview anew when opened, so an imported alert list needs no refresh from here.
 */
@HiltViewModel
internal class CsvUploadViewModel @Inject constructor(
    session: Session,
    private val sync: StockReconciliation,
    private val admin: ManagementRepository,
    private val reader: FileReader,
) : ViewModel() {

    private val _csvUploadState = MutableStateFlow(CsvUploadUiState())
    val csvUploadState: StateFlow<CsvUploadUiState> = _csvUploadState.asStateFlow()

    init {
        logoutSequence(session) { csvUploadRoute() }
    }

    fun loadCsvHigh(kind: CsvImportKind, file: FileRef) {
        viewModelScope.launch {
            _csvUploadState.value = CsvUploadUiState(upload = Operation.Running, kind = kind)
            val bytes = when (val g = reader.readAtMost(file, CSV_MAX_BYTES)) {
                null -> {
                    _csvUploadState.value = CsvUploadUiState(upload = Operation.Failed(Message.Resource(R.string.csv_upload_unreadable)))
                    return@launch
                }
                Read.ToLarge -> {
                    _csvUploadState.value = CsvUploadUiState(
                        upload = Operation.Failed(
                            Message.Resource(R.string.csv_upload_too_big, listOf(CSV_MAX_BYTES / 1024 / 1024))
                        )
                    )
                    return@launch
                }
                is Read.Content -> g.bytes
            }
            val name = reader.name(file) ?: "import.csv"
            when (val r = admin.importCsv(kind, name, bytes)) {
                is Outcome.Success -> {
                    _csvUploadState.value = CsvUploadUiState(outcome = r.data)
                    when (kind) {
                        CsvImportKind.WANTED_LIST -> sync.wantedList()
                        CsvImportKind.PRICE_ALARMS -> Unit
                        CsvImportKind.PARTS -> sync.parts()
                        CsvImportKind.MINIFIGS -> sync.figures()
                        CsvImportKind.SETS -> sync.sets()
                    }
                }
                is Outcome.Failure -> _csvUploadState.value = CsvUploadUiState(upload = failed(r))
            }
        }
    }

    /** The web's ZIP into the file the user picked; [open] runs only once the server answered. */
    fun exportZip(open: () -> OutputStream?) {
        if (_csvUploadState.value.export.running) return
        _csvUploadState.update { it.copy(export = Operation.Running, exported = false) }
        viewModelScope.launch {
            when (val r = admin.exportData(open)) {
                is Outcome.Success -> _csvUploadState.update { it.copy(export = Operation.Done, exported = true) }
                is Outcome.Failure -> _csvUploadState.update { it.copy(export = failed(r)) }
            }
        }
    }

    fun csvUploadRoute() {
        _csvUploadState.value = CsvUploadUiState()
    }
}
