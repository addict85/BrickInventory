package ch.brickinventoryapp.finances.ui.viewmodel

import ch.brickinventoryapp.finances.ui.BalanceRun
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.util.fmtMoney
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Balance queries at LEGO, for one card or all of them; the server stores each result. Apart
 * from the page state, because the run with its waits and its abort rules is a process of its own;
 * [reload] fetches the list afterwards, the amounts changed on the server.
 */
internal class VoucherBalances(
    private val page: VoucherPage,
    private val vouchers: () -> List<VoucherView>,
    private val reload: () -> Unit,
) {
    private val repo = page.repo
    private val texts = page.texts
    private val messages = page.messages
    private val state = page.state
    private val scope = page.scope
    private var runJob: Job? = null

    /**
     * One card. No retry on a rejection: the limit of one query every 30 seconds
     * applies to all users, and the person just pressed the button.
     */
    fun query(id: Int) {
        scope.launch {
            state.update { it.copy(balanceRunning = id) }
            try {
                when (val r = repo.balance(id)) {
                    is Outcome.Success -> {
                        val d = r.data
                        val v = d.voucher
                        if (!d.success || v == null) {
                            messages.show(d.error ?: texts.text(R.string.err_generic))
                            return@launch
                        }
                        val amount = d.displayed ?: fmtMoney(v.amount, v.currency)
                        var sentence = texts.text(R.string.vouchers_balance_done, v.number, amount)
                        // Appended instead of as a second message, which would overwrite the first.
                        if (d.currencyChanged) sentence += " " + texts.text(R.string.vouchers_balance_currency, v.currency)
                        if (d.removed) sentence += " " + removedSentence(1)
                        messages.show(sentence)
                        reload()
                    }
                    is Outcome.Failure -> messages.show(texts.messageForSnackbar(r))
                }
            } finally {
                state.update { it.copy(balanceRunning = null) }
            }
        }
    }

    /**
     * ALL cards, one after another. Waits when the server reports `abstand`, for exactly as
     * long as it says; on bot protection the whole run aborts, the remaining cards would run
     * into the same wall.
     */
    fun queryAll() {
        if (state.value.balanceRun != null) return
        runJob = scope.launch {
            val onIt = vouchers().filter { !it.pin.isNullOrBlank() }
            if (onIt.isEmpty()) return@launch page.report(R.string.vouchers_balance_none)
            var done = 0
            var error = 0
            var removed = 0
            try {
                for (g in onIt) {
                    when (queryOne(g, done + error, onIt.size)) {
                        BalanceQuery.DONE -> done++
                        BalanceQuery.REMOVED -> {
                            done++
                            removed++
                        }
                        BalanceQuery.ERROR -> error++
                        BalanceQuery.ABORT -> {
                            error++
                            return@launch
                        }
                    }
                }
            } finally {
                // Also on cancellation, otherwise the spinner would stay; reload() starts its own coroutine.
                state.update { it.copy(balanceRunning = null, balanceRun = null) }
                reload()
                val summary = texts.text(R.string.vouchers_balance_all_done, done.toString(), error.toString())
                // One message: a second one would replace the summary in the snackbar.
                messages.show(if (removed > 0) summary + " · " + removedSentence(removed) else summary)
            }
        }
    }

    fun cancelRun() {
        runJob?.cancel()
        runJob = null
    }

    /** One card of the run; if the server reports `abstand`, it waits and asks again. */
    private suspend fun queryOne(g: VoucherView, previous: Int, total: Int): BalanceQuery {
        repeat(GAP_ATTEMPTS) {
            state.update {
                it.copy(balanceRunning = g.id, balanceRun = BalanceRun(done = previous, total = total, number = g.number, waitSeconds = 0))
            }
            when (val r = repo.balance(g.id)) {
                is Outcome.Success -> {
                    val d = r.data
                    if (d.success) return if (d.removed) BalanceQuery.REMOVED else BalanceQuery.DONE
                    if (d.reason == "abstand" && (d.waitSeconds ?: 0) > 0) {
                        waitVisible(d.waitSeconds ?: 0, g.number)
                    } else {
                        messages.show(d.error ?: texts.text(R.string.err_generic))
                        // Bot protection applies to everyone, the account limit to this account:
                        // further cards would run into the same rejection.
                        val all = d.reason == "botschutz" || d.reason == "konto"
                        return if (all) BalanceQuery.ABORT else BalanceQuery.ERROR
                    }
                }
                is Outcome.Failure -> {
                    messages.show(texts.messageForSnackbar(r))
                    return BalanceQuery.ERROR
                }
            }
        }
        page.report(R.string.vouchers_balance_occupied)
        return BalanceQuery.ERROR
    }

    private suspend fun waitVisible(seconds: Int, number: String) {
        for (rest in seconds downTo 1) {
            state.update { it.copy(balanceRun = it.balanceRun?.copy(waitSeconds = rest, number = number)) }
            delay(1000)
        }
    }

    private fun removedSentence(count: Int) = texts.quantity(R.plurals.vouchers_removed_empty, count, count)

    private enum class BalanceQuery { DONE, REMOVED, ERROR, ABORT }
}

/** Retry the same card at most this many times when the throttle slows things down. */
private const val GAP_ATTEMPTS = 4
