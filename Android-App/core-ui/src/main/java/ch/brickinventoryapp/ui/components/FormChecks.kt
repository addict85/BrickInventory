package ch.brickinventoryapp.ui.components

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics

/**
 * The required fields of one form. A field says what is missing as soon as the person leaves it, and all of them
 * on sending; sending moves the focus into the first missing one, where TalkBack reads its error (error()
 * semantics). Sending is never locked because something is missing (INVARIANTS.md, “Interaction”).
 */
@Stable
public class FormChecks internal constructor(tried: Boolean) {
    /** Sent at least once: from then on every missing field shows its error. */
    public var tried: Boolean by mutableStateOf(tried)
        internal set

    private val fields = mutableListOf<RequiredField>()

    internal fun add(field: RequiredField) {
        if (field !in fields) fields += field
    }

    internal fun remove(field: RequiredField) {
        fields -= field
    }

    /**
     * Marks every missing field and puts the focus into the first one, in the order the fields were placed.
     * True when nothing is missing and the form may go.
     */
    public fun submit(): Boolean {
        tried = true
        val first = fields.firstOrNull { it.missing } ?: return true
        first.focus.requestFocus()
        return false
    }
}

/**
 * One required field of [FormChecks]: [missing] decides, [message] says what is missing. Both are set by the
 * caller on every recomposition, so they need no state of their own; leaving the field and sending do.
 */
public class RequiredField internal constructor(private val checks: FormChecks) {
    internal val focus: FocusRequester = FocusRequester()
    internal var missing: Boolean = false
    internal var message: String = ""
    private var focused = false

    /** Left at least once: a field nobody has been in yet does not scold. */
    internal var left: Boolean by mutableStateOf(false)

    /** Shows its error now: missing, and left or the form already sent. */
    public val showsError: Boolean get() = missing && (left || checks.tried)

    internal fun focusChanged(now: Boolean) {
        if (focused && !now) left = true
        focused = now
    }
}

/**
 * The checks of one form; [FormChecks.tried] survives rotation, the fields register as they are drawn.
 * A change of [keys] starts over, e.g. a form filled anew from the server after saving.
 */
@Composable
public fun rememberFormChecks(vararg keys: Any?): FormChecks =
    rememberSaveable(*keys, saver = Saver(save = { it.tried }, restore = { FormChecks(it) })) { FormChecks(false) }

/** A required field of [checks]; [missing] and [message] follow every recomposition. */
@Composable
public fun FormChecks.required(missing: Boolean, message: String): RequiredField {
    val field = remember(this) { RequiredField(this) }
    field.missing = missing
    field.message = message
    DisposableEffect(field) {
        add(field)
        onDispose { remove(field) }
    }
    return field
}

/**
 * Puts [field] on a text field: its focus for [FormChecks.submit], leaving it checks it, and while it shows its
 * error the error() semantics carry the message, so TalkBack says what is wrong when the focus lands there.
 */
public fun Modifier.checked(field: RequiredField): Modifier =
    focusRequester(field.focus)
        .onFocusChanged { field.focusChanged(it.isFocused) }
        .semantics { if (field.showsError) error(field.message) }

/** The error below a required field once it shows one; announced, since it appears while the focus is elsewhere. */
public fun errorBelow(field: RequiredField): (@Composable () -> Unit)? =
    if (field.showsError) ({ Text(field.message, Modifier.announce()) }) else null
