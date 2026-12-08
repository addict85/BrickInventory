package ch.brickinventoryapp.account.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.state.ui.viewmodel.Requests
import ch.brickinventoryapp.state.ui.viewmodel.WHILE_SHOWN
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** The newest crash report of this device, read off the main thread while settings are shown (up to 64 KB). */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
public class CrashReportViewModel @Inject constructor(
    private val reports: CrashReports,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : ViewModel() {

    private val changed = Requests()

    public val latest: StateFlow<String?> = merge(flowOf(Unit), changed)
        .mapLatest { withContext(io) { reports.latest() } }
        .stateIn(viewModelScope, WHILE_SHOWN, null)

    public fun delete() {
        viewModelScope.launch {
            withContext(io) { reports.delete() }
            changed.request()
        }
    }
}
