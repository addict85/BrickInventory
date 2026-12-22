package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.text.KeyboardActionScope
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Shapes
import kotlinx.coroutines.flow.drop

/**
 * What autofill and the keyboard need to know about a personal field. Without the content type a password
 * manager offers nothing, and a name typed in lower case on a phone keyboard ends up on the invoice so.
 */
public enum class PersonField(
    internal val content: ContentType,
    internal val keyboard: KeyboardType,
    internal val capitalization: KeyboardCapitalization,
) {
    EMAIL(ContentType.EmailAddress, KeyboardType.Email, KeyboardCapitalization.None),
    FIRST_NAME(ContentType.PersonFirstName, KeyboardType.Text, KeyboardCapitalization.Words),
    LAST_NAME(ContentType.PersonLastName, KeyboardType.Text, KeyboardCapitalization.Words),
}

/** The field's type for autofill. */
public fun Modifier.autofill(field: PersonField): Modifier = semantics { contentType = field.content }

/**
 * Keyboard for [field]: on the last field of a form „Done“ sends it ([onSend]); before that „Next“
 * moves on ([onNext]), so nobody has to close the keyboard to reach the button.
 */
public fun formKeyboard(
    field: PersonField?,
    onSend: (() -> Unit)? = null,
    onNext: () -> Unit = {
    }
): Pair<KeyboardOptions, KeyboardActions> {
    val options = KeyboardOptions(
        capitalization = field?.capitalization ?: KeyboardCapitalization.None,
        keyboardType = field?.keyboard ?: KeyboardType.Text,
        imeAction = if (onSend != null) ImeAction.Done else ImeAction.Next,
    )
    val actions = if (onSend != null) KeyboardActions(onDone = { onSend() }) else KeyboardActions(onNext = { onNext() })
    return options to actions
}

/**
 * A text that appears after an action is announced: without a live region, a
 * blind person hears nothing after „Sign in“ and doesn't know it failed.
 */
public fun Modifier.announce(): Modifier = semantics { liveRegion = LiveRegionMode.Polite }

/**
 * Sits above a locked main button and says what's missing: pale alone left you
 * guessing why it wouldn't go (as during sign-in).
 */
@Composable
public fun LockReason(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** What the field is for — this decides what the password manager offers. */
public enum class PasswordKind {
    /** The existing password: the manager fills it in. */
    CURRENT,

    /** A new password: the manager suggests a strong one and remembers it. */
    NEW,

    /** The repeat of the new one. */
    RETRY,
}

/**
 * Every password field: autofill type, password keyboard, the eye to reveal it, and the privacy shield while
 * revealed, since a visible password belongs in no screenshot. A secure text field: no copy or cut, obfuscated in
 * semantics and the IME. Callers still hold a String ([value]); the field mirrors it both ways.
 */
@Composable
public fun PasswordField(
    value: String,
    onValue: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    kind: PasswordKind = PasswordKind.CURRENT,
    /** Help or error text below the field; in error color with [faulty]. */
    hint: String? = null,
    faulty: Boolean = false,
    imeAction: ImeAction = ImeAction.Done,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    var visible by rememberSaveable { mutableStateOf(false) }
    if (visible) PrivacyShield()
    val autofill = if (kind == PasswordKind.CURRENT) ContentType.Password else ContentType.NewPassword
    // Not rememberTextFieldState: that one is saveable and would put the password into the saved instance state.
    val state = remember { TextFieldState(value) }
    MirroredText(state, value, onValue)
    OutlinedSecureTextField(
        state = state,
        label = { Text(label) },
        // The lock icon everywhere, not only at sign-in: this way a password field is recognized
        // the same way on every page.
        leadingIcon = { Icon(Icons.Default.Lock, null) },
        trailingIcon = {
            val toggle = stringResource(if (visible) R.string.cd_password_hide else R.string.cd_password_show)
            WithTooltip(toggle) {
                IconButton(onClick = { visible = !visible }) {
                    Icon(if (visible) Icons.Default.VisibilityOff else Icons.Default.Visibility, contentDescription = toggle)
                }
            }
        },
        textObfuscationMode = if (visible) TextObfuscationMode.Visible else TextObfuscationMode.Hidden,
        isError = faulty,
        // An error appearing below the field is read out; a plain hint is not news.
        supportingText = hint?.let { { Text(it, if (faulty) Modifier.announce() else Modifier) } },
        shape = Shapes.field,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = imeAction),
        onKeyboardAction = keyboardActions.handler(imeAction),
        modifier = modifier.semantics { contentType = autofill },
    )
}

/**
 * Typing reaches [onValue]; a [value] set from outside (cleared after a failed attempt) reaches the field. A value
 * the field reported itself is no outside change even when it arrives late: the caller may lag behind fast typing,
 * and writing it back would drop the keys typed since.
 */
@Composable
private fun MirroredText(state: TextFieldState, value: String, onValue: (String) -> Unit) {
    val report by rememberUpdatedState(onValue)
    val current by rememberUpdatedState(value)
    val pending = remember { ArrayDeque<String>() }
    LaunchedEffect(value) {
        val own = pending.indexOf(value)
        if (own >= 0) {
            repeat(own + 1) { pending.removeFirst() }
        } else if (state.text.toString() != value) {
            pending.clear()
            state.setTextAndPlaceCursorAtEnd(value)
        }
    }
    LaunchedEffect(state) {
        // Only what differs from the caller's last value is news; an outside value set above is not reported back.
        snapshotFlow { state.text.toString() }.drop(1).collect {
            if (it == current && pending.isEmpty()) return@collect
            pending.addLast(it)
            report(it)
        }
    }
}

/** The old KeyboardActions as the secure field's handler: the action for [ime], else the default behaviour. */
private fun KeyboardActions.handler(ime: ImeAction): KeyboardActionHandler = KeyboardActionHandler { performDefault ->
    val action = when (ime) {
        ImeAction.Done -> onDone
        ImeAction.Go -> onGo
        ImeAction.Next -> onNext
        ImeAction.Previous -> onPrevious
        ImeAction.Search -> onSearch
        ImeAction.Send -> onSend
        else -> null
    }
    if (action != null) action(KeyboardActionScopeDefault(performDefault)) else performDefault()
}

private class KeyboardActionScopeDefault(private val performDefault: () -> Unit) : KeyboardActionScope {
    override fun defaultKeyboardAction(imeAction: ImeAction) = performDefault()
}
