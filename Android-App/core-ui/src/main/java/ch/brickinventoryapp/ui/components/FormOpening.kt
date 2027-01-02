package ch.brickinventoryapp.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import ch.brickinventoryapp.uistate.Returned

/** Whether an entry dialog is open, and what it starts with: empty by a button, or an entry that came back. */
@Stable
public class FormOpening<T : Any> internal constructor(open: Boolean, reason: String?) {
    public var open: Boolean by mutableStateOf(open)
        private set

    /** Fills the fields as the dialog opens; after a rotation they hold their own text, so it is not saved. */
    public var start: T? by mutableStateOf(null)
        private set

    public var reason: String? by mutableStateOf(reason)
        private set

    public fun open() {
        open = true
    }

    public fun close() {
        open = false
        start = null
        reason = null
    }

    internal fun openWith(returned: Returned<T>) {
        start = returned.entry
        reason = returned.reason
        open = true
    }
}

/**
 * Opens the form for what [returned] brings and reports it taken. While a form is open the returned entry waits:
 * taken at once it would replace what is being typed there.
 */
@Composable
public fun <T : Any> rememberFormOpening(returned: Returned<T>?, onTaken: () -> Unit): FormOpening<T> {
    val form = rememberSaveable(
        saver = Saver<FormOpening<T>, Any>(
            save = { arrayListOf(it.open, it.reason) },
            restore = { saved -> (saved as List<*>).let { FormOpening(it[0] as Boolean, it[1] as String?) } },
        )
    ) { FormOpening(open = false, reason = null) }
    LaunchedEffect(returned, form.open) {
        if (returned != null && !form.open) {
            form.openWith(returned)
            onTaken()
        }
    }
    return form
}
