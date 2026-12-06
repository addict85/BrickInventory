package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Shapes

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
 * revealed, since a visible password belongs in no screenshot. Still VisualTransformation: SecureTextField
 * would need a TextFieldState at every caller.
 */
@Suppress("DEPRECATION") // VisualTransformation: SecureTextField needs a TextFieldState from every caller.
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
    OutlinedTextField(
        value = value,
        onValueChange = onValue,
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
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        isError = faulty,
        supportingText = hint?.let { { Text(it) } },
        singleLine = true,
        shape = Shapes.field,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = imeAction),
        keyboardActions = keyboardActions,
        modifier = modifier.semantics { contentType = autofill },
    )
}
