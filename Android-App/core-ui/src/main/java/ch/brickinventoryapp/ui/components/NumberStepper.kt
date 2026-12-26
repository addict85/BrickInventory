package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.maxLengthReject
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.selectAll
import androidx.compose.foundation.text.input.setTextAndSelectAll
import androidx.compose.foundation.text.input.then
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.text.isDigitsOnly
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing

/** What a [NumberStepper] says to a screen reader: the field's [name], its [state] and what the two steps do. */
public class StepperTexts(public val name: String, public val state: String, public val fewer: String, public val more: String)

/**
 * A number to step and to type, as compact as a list row allows. While typing every readable number counts at once;
 * an emptied field waits for its number and means 0 only when it is left. A step beyond 0 or [max] does nothing.
 */
@Composable
public fun NumberStepper(value: Int, max: Int, texts: StepperTexts, onValue: (Int) -> Unit, modifier: Modifier = Modifier) {
    val haptics = LocalHapticFeedback.current
    fun step(to: Int) {
        if (to !in 0..maxOf(max, value)) return
        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        onValue(to)
    }
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        QuantitiesButton({ step(value - 1) }) { Icon(Icons.Default.Remove, texts.fewer, Modifier.size(withFont(18.dp))) }
        NumberField(value, texts, onValue)
        QuantitiesButton({ step(value + 1) }) { Icon(Icons.Default.Add, texts.more, Modifier.size(withFont(18.dp))) }
    }
}

@Composable
private fun NumberField(value: Int, texts: StepperTexts, onValue: (Int) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val text = rememberTextFieldState("$value")
    val current by rememberUpdatedState(value)
    val report by rememberUpdatedState(onValue)
    var focused by remember { mutableStateOf(false) }
    // A step, or whoever else changed the number, shows in the field.
    LaunchedEffect(value) {
        if (text.text.toString().toIntOrNull() != value) text.setTextAndSelectAll("$value")
    }
    LaunchedEffect(text) {
        snapshotFlow { text.text.toString().toIntOrNull() }.collect { if (it != null && it != current) report(it) }
    }
    // The number is replaced, not extended: a tap into "4" followed by "3" must not read 43.
    LaunchedEffect(focused) {
        if (focused) {
            text.edit { selectAll() }
        } else if (text.text.isEmpty()) {
            text.setTextAndSelectAll("0")
        }
    }
    BasicTextField(
        state = text,
        lineLimits = TextFieldLineLimits.SingleLine,
        inputTransformation = InputTransformation.maxLengthReject(MAX_DIGITS).then {
            if (!asCharSequence().isDigitsOnly()) revertAllChanges()
        },
        textStyle = MaterialTheme.typography.bodyLarge.copy(
            color = scheme.onSurface,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center
        ),
        cursorBrush = SolidColor(scheme.primary),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
        modifier = Modifier.onFocusChanged { focused = it.isFocused }.semantics {
            contentDescription = texts.name
            stateDescription = texts.state
        },
        decorator = { field ->
            Box(
                Modifier.width(withFont(56.dp)).heightIn(min = 48.dp).padding(vertical = Spacing.tiny)
                    .border(1.dp, scheme.outline, Shapes.tag).padding(horizontal = Spacing.tiny),
                contentAlignment = Alignment.Center
            ) { field() }
        },
    )
}

/** The server takes at most 100,000 of one part. */
private const val MAX_DIGITS = 5
