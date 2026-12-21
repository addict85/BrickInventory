package ch.brickinventoryapp.finances

import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataremote.testing.RowsServer
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import kotlinx.coroutines.launch

internal const val NO_CARDS = """{"success":true,"vouchers":[]}"""

/**
 * Observe the state as the screen does. Observing loads the switch and the list; both answers
 * come from the queue here and their requests are taken, so a test counts only its own.
 */
internal fun VoucherViewModel.shown(server: RowsServer, list: String = NO_CARDS, removeEmpty: Boolean = false): VoucherViewModel {
    server.enqueue(TestApi.response("""{"success":true,"settings":{"currency":"CHF","remove_empty_vouchers":$removeEmpty}}"""))
    server.enqueue(TestApi.response(list))
    viewModelScope.launch { state.collect {} }
    repeat(2) { server.takeRequest() }
    return this
}
