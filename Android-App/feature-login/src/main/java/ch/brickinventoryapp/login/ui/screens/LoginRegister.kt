package ch.brickinventoryapp.login.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.*
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.model.util.PASSWORD_MIN_CHARS
import ch.brickinventoryapp.model.util.passwordToShort
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LoginTitle
import ch.brickinventoryapp.ui.components.PasswordField
import ch.brickinventoryapp.ui.components.PasswordKind
import ch.brickinventoryapp.ui.components.PersonField
import ch.brickinventoryapp.ui.components.autofill
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.errorBelow
import ch.brickinventoryapp.ui.components.formKeyboard
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.components.required
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing

@Composable
internal fun RegisterFields(
    running: Boolean,
    message: String?,
    error: String?,
    focusMgr: FocusManager,
    namesSideBySide: Boolean,
    onRegister: (String, String, String, String, String) -> Unit,
    onForm: (LoginForm) -> Unit,
) {
    var user   by rememberSaveable { mutableStateOf("") }
    var email    by rememberSaveable { mutableStateOf("") }
    var firstName  by rememberSaveable { mutableStateOf("") }
    var lastName by rememberSaveable { mutableStateOf("") }
    // Passwords only in remember, see above.
    var pw1      by remember { mutableStateOf("") }
    var pw2      by remember { mutableStateOf("") }
    // What goes wrong HERE before anything is even sent. Separate from the
    // server error, otherwise one would overwrite the other.
    var ownError by rememberSaveable { mutableStateOf<String?>(null) }

    val checks = rememberFormChecks()
    val toShort     = stringResource(R.string.register_password_short)
    val unequal   = stringResource(R.string.register_password_mismatch)

    LoginTitle(stringResource(R.string.register_title))

    // After a successful registration, only the message and the
    // way back are left — the fields would now just be an invitation to
    // create the same account a second time. The web app does the same
    // (hiding `reg-form`, showing `reg-success`).
    if (message != null) {
        FormMessage(message, error = false)
    } else {
        val userField = checks.required(user.isBlank(), stringResource(R.string.register_username_missing))
        val emailField = checks.required(email.isBlank(), stringResource(R.string.register_email_missing))
        val pwField = checks.required(pw1.isBlank(), stringResource(R.string.register_password_missing))
        val nextOptions = KeyboardOptions(imeAction = ImeAction.Next)
        val moveOn = {
            focusMgr.moveFocus(FocusDirection.Down)
            Unit
        }
        val next = KeyboardActions(onNext = { moveOn() })
        // The same checks as in the web form, in the same order; the length limit (PASSWORD_MIN_CHARS) is
        // the server's (`src/infra/passwordRule.ts`), anticipated here to save a round trip.
        val send = send@{
            // Never locked for what is missing: the fields say it and the focus goes to the first (INVARIANTEN.md).
            if (!checks.submit()) return@send
            ownError = when {
                passwordToShort(pw1) -> toShort
                pw1 != pw2     -> unequal
                else           -> null
            }
            if (ownError == null) onRegister(user, email, firstName, lastName, pw1)
        }
        OutlinedTextField(
            value = user, onValueChange = { user = it },
            label = { Text(stringResource(R.string.login_username)) },
            leadingIcon = { Icon(Icons.Default.Person, null) },
            isError = userField.showsError,
            supportingText = errorBelow(userField),
            modifier = Modifier.fillMaxWidth().checked(userField).semantics { contentType = ContentType.NewUsername },
            singleLine = true, shape = Shapes.field,
            keyboardOptions = nextOptions, keyboardActions = next
        )
        val (emailKeys, emailNext) = formKeyboard(PersonField.EMAIL, onNext = moveOn)
        OutlinedTextField(
            value = email, onValueChange = { email = it },
            label = { Text(stringResource(R.string.register_email)) },
            leadingIcon = { Icon(Icons.Default.Email, null) },
            isError = emailField.showsError,
            supportingText = errorBelow(emailField),
            modifier = Modifier.fillMaxWidth().checked(emailField).autofill(PersonField.EMAIL), singleLine = true, shape = Shapes.field,
            keyboardOptions = emailKeys, keyboardActions = emailNext
        )
        NamedFields(firstName, { firstName = it }, lastName, { lastName = it }, namesSideBySide, moveOn)
        // The minimum length is shown from the start, not only as an error after sending.
        PasswordField(
            pw1,
            { pw1 = it },
            stringResource(R.string.login_password),
            Modifier.fillMaxWidth().checked(pwField),
            kind = PasswordKind.NEW,
            hint = if (pwField.showsError) {
                stringResource(R.string.register_password_missing)
            } else {
                pluralStringResource(R.plurals.password_at_least, PASSWORD_MIN_CHARS, PASSWORD_MIN_CHARS)
            },
            faulty = pwField.showsError,
            imeAction = ImeAction.Next,
            keyboardActions = next
        )
        // The last field sends on „Done“; a mismatch marks this field, not only the message below.
        val mismatch = ownError == unequal
        PasswordField(
            pw2, {
                pw2 = it
                if (mismatch) ownError = null
            }, stringResource(R.string.register_password_repeat),
            Modifier.fillMaxWidth(), kind = PasswordKind.RETRY, hint = if (mismatch) unequal else null, faulty = mismatch,
            imeAction = ImeAction.Done,
            keyboardActions = KeyboardActions(onDone = { if (!running) send() })
        )

        val showTo = ownError ?: error
        if (showTo != null) FormMessage(showTo, error = true)

        // The same rule as for sign-in: tappable when something is missing, the fields say what.
        LoadButton(stringResource(R.string.register_button), running = running, active = true, onClick = send)
    }

    TextButton(
        onClick = { onForm(LoginForm.LOGIN) },
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(stringResource(R.string.login_back))
    }
}

/**
 * First and last name; in one row on the tablet: six fields stacked
 * pushed „Registrieren“ below the fold.
 */
@Composable
private fun NamedFields(
    firstName: String,
    onFirstName: (String) -> Unit,
    lastName: String,
    onLastName: (String) -> Unit,
    sideBySide: Boolean,
    next: () -> Unit,
) {
    val field: @Composable (String, (String) -> Unit, PersonField, Modifier) -> Unit = { value, onValue, kind, width ->
        val (keys, actions) = formKeyboard(kind, onNext = next)
        OutlinedTextField(
            value = value, onValueChange = onValue,
            label = {
                Text(
                    stringResource(if (kind == PersonField.FIRST_NAME) R.string.register_first_name else R.string.register_last_name)
                )
            },
            leadingIcon = { Icon(Icons.Default.Badge, null) },
            modifier = width.autofill(kind), singleLine = true, shape = Shapes.field,
            keyboardOptions = keys, keyboardActions = actions
        )
    }
    if (sideBySide) {
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.medium)) {
            field(firstName, onFirstName, PersonField.FIRST_NAME, Modifier.weight(1f))
            field(lastName, onLastName, PersonField.LAST_NAME, Modifier.weight(1f))
        }
    } else {
        field(firstName, onFirstName, PersonField.FIRST_NAME, Modifier.fillMaxWidth())
        field(lastName, onLastName, PersonField.LAST_NAME, Modifier.fillMaxWidth())
    }
}
