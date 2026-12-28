package ch.brickinventoryapp.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import kotlin.reflect.KProperty

/**
 * The text of a search field whose value also lives in a ViewModel. The state comes back through background threads,
 * so while someone types it is often one or two letters behind: taken over as it is, it would delete those letters.
 * A value that only returns what was typed here is therefore ignored, any other (sign-in, reset, a scan) is shown.
 */
@Stable
public class TypedText internal constructor(initial: String) {
    private var shown by mutableStateOf(initial)

    /** Typed here and not seen coming back yet, oldest first. */
    private val underWay = ArrayDeque<String>()

    public operator fun getValue(owner: Any?, property: KProperty<*>): String = shown

    public operator fun setValue(owner: Any?, property: KProperty<*>, value: String) {
        if (value == shown) return
        shown = value
        underWay += value
    }

    internal fun arrived(value: String) {
        val own = underWay.indexOf(value)
        if (own < 0) {
            underWay.clear()
            shown = value
        } else {
            // A state flow may skip values in between: what is older than this one does not come any more.
            repeat(own + 1) { underWay.removeFirst() }
        }
    }

    internal fun settled() = underWay.clear()

    internal val text: String get() = shown
}

/** [TypedText] following [outside], the value in the state. */
@Composable
public fun rememberTypedText(outside: String): TypedText {
    val typed = remember { TypedText(outside) }
    LaunchedEffect(outside) { typed.arrived(outside) }
    // Both agree and nobody typed for a while: nothing is on its way, so the next change is one from outside.
    LaunchedEffect(outside, typed.text) {
        delay(SETTLED_MS)
        if (outside == typed.text) typed.settled()
    }
    return typed
}

private const val SETTLED_MS = 1_000L
