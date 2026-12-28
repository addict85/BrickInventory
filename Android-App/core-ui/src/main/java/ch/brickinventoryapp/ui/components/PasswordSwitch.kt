package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import ch.brickinventoryapp.model.util.PASSWORD_MIN_CHARS
import ch.brickinventoryapp.model.util.passwordTooShort
import ch.brickinventoryapp.resources.R

/** A field of the password change that isn't valid before submitting. */
public enum class PasswordFieldError { CURRENT, NEW, RETRY }

/** What isn't valid before submitting, in the order of the fields; [current] null: no such field. */
internal fun passwordSwitchError(current: String?, newValue: String, retried: String): List<PasswordFieldError> = buildList {
    if (current != null && current.isBlank()) add(PasswordFieldError.CURRENT)
    if (passwordTooShort(newValue)) add(PasswordFieldError.NEW)
    if (retried != newValue) add(PasswordFieldError.RETRY)
}

/**
 * The state of submitting, on [FormChecks]: a field says what is wrong once it is left, the button stays
 * tappable and then marks every wrong field, the cursor goes into the first of them. A locked button left
 * you guessing what's missing.
 */
public class PasswordSwitchCheck internal constructor(internal val form: FormChecks) {
    public val checked: Boolean get() = form.tried

    /** [next] only when nothing is wrong; the values are read again, a keyboard action may hold old ones. */
    public fun submit(current: String?, newValue: String, retried: String, next: () -> Unit) {
        if (form.submit() && passwordSwitchError(current, newValue, retried).isEmpty()) next()
    }
}

@Composable
public fun rememberPasswordSwitchCheck(): PasswordSwitchCheck {
    val form = rememberFormChecks()
    return remember(form) { PasswordSwitchCheck(form) }
}

/**
 * Current, new and repeated password, with the errors from [check]. Without [current]
 * (settings: the login is enough) only new and repeated; the start-password form asks it.
 */
@Composable
public fun PasswordSwitchFields(
    current: String?,
    onCurrent: (String) -> Unit,
    newValue: String,
    onNew: (String) -> Unit,
    retried: String,
    onRepeated: (String) -> Unit,
    check: PasswordSwitchCheck,
    next: KeyboardActions = KeyboardActions.Default,
) {
    val wrong = passwordSwitchError(current, newValue, retried)
    val currentField = current?.let {
        check.form.required(PasswordFieldError.CURRENT in wrong, stringResource(R.string.login_password_missing))
    }
    val newField = check.form.required(PasswordFieldError.NEW in wrong, stringResource(R.string.register_password_short))
    val retryField = check.form.required(PasswordFieldError.RETRY in wrong, stringResource(R.string.start_password_different))
    val currentMissing = currentField?.showsError == true
    // Too short and different show up while typing already, empty once left or sent.
    val newWrong = newField.showsError || (newValue.isNotEmpty() && passwordTooShort(newValue))
    val different = retryField.showsError || (retried.isNotEmpty() && retried != newValue)
    if (current != null) {
        PasswordField(
            current,
            onCurrent,
            stringResource(R.string.account_password_current),
            Modifier.fillMaxWidth().then(currentField?.let { Modifier.checked(it) } ?: Modifier),
            hint = if (currentMissing) stringResource(R.string.login_password_missing) else null,
            faulty = currentMissing,
            imeAction = ImeAction.Next,
            keyboardActions = next
        )
    }
    PasswordField(
        newValue, onNew, stringResource(R.string.account_password_new),
        Modifier.fillMaxWidth().checked(newField),
        kind = PasswordKind.NEW,
        hint = if (newWrong) {
            stringResource(R.string.register_password_short)
        } else {
            pluralStringResource(R.plurals.password_at_least, PASSWORD_MIN_CHARS, PASSWORD_MIN_CHARS)
        },
        faulty = newWrong, imeAction = ImeAction.Next, keyboardActions = next
    )
    PasswordField(
        retried,
        onRepeated,
        stringResource(R.string.register_password_repeat),
        Modifier.fillMaxWidth().checked(retryField),
        kind = PasswordKind.RETRY,
        hint = if (different) stringResource(R.string.start_password_different) else null,
        faulty = different
    )
}
