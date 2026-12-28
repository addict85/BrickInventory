package ch.brickinventoryapp.login.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.login.ui.LoginForm
import ch.brickinventoryapp.login.ui.RefusedField
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.FormChecks
import ch.brickinventoryapp.ui.components.LocalPasskeysOnDevice
import ch.brickinventoryapp.ui.components.LoginTitle
import ch.brickinventoryapp.ui.components.PasswordField
import ch.brickinventoryapp.ui.components.PersonField
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.autofill
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.formKeyboard
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.components.required
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.running

/** What is typed into the sign-in form; LoginFormCard holds it. [codeOpen]: the code field was asked for. */
internal data class LoginInput(val username: String, val password: String, val code: String, val codeOpen: Boolean = false)

/**
 * A change applied to the form as it is when it lands, not as it was drawn: a password manager fills name and
 * password in one frame, and a copy of the drawn state let the second change wipe the first.
 */
internal typealias InputChange = (LoginInput) -> LoginInput

@Composable
internal fun LoginFields(
    state: LoginScreenState,
    actions: LoginActions,
    input: LoginInput,
    onInput: (InputChange) -> Unit,
    focusMgr: FocusManager,
    guard: StepGuard,
) {
    LoginTitle(stringResource(R.string.login_title))
    // The button stays tappable; a tap with empty fields shows at the field what is missing and moves
    // the focus there. Disabled and pale, it left one guessing why nothing happens.
    val checks = rememberFormChecks()
    val logIn = {
        // The code stays optional: whoever opened the field without having a factor signs in with it empty.
        if (checks.submit()) {
            actions.login(input.username, input.password, input.code.takeIf { input.codeOpen && it.isNotBlank() })
        }
    }

    // The server asks unknown names for a code too: a corrected name starts over.
    val typed = { change: InputChange ->
        onInput { current ->
            val next = change(current)
            val nameChanged = next.username != current.username && (state.codeNeeded || current.codeOpen)
            if (nameChanged) actions.forgetCode()
            if (nameChanged) next.copy(code = "", codeOpen = false) else next
        }
    }
    // Every refusal reads alike (no hint whether the account has a factor), so the code field
    // waits behind a button instead of telling accounts without a factor to enter one.
    val offerCode = state.codeNeeded && !input.codeOpen && !state.login.running
    val refused = state.refused.takeIf { state.login is Operation.Failed }
    CredentialFields(input, typed, offerCode, checks, refused, focusMgr, logIn)

    state.login.errorMessage?.sentence()?.let { FormMessage(it, error = true) }

    FullAccessSection(state.fullAccess, actions::setFullAccess, guard)

    LoadButton(stringResource(R.string.login_button), running = state.login.running, active = true, onClick = logIn)

    PasskeyButton(state, actions, input)

    // The register link appears ONLY on an explicit `true`.
    // `null` means "not asked yet" or "the server did not
    // answer" — in both cases the button led nowhere.
    FormLinks(state.registrationOpen == true, actions::showForm)
}

/** Name, password and — once asked for — the code, each naming what is missing. */
@Composable
private fun CredentialFields(
    input: LoginInput,
    onInput: (InputChange) -> Unit,
    offerCode: Boolean,
    checks: FormChecks,
    /** The server turned these down: marked as errors, the message below the fields says why. */
    refused: RefusedField?,
    focusMgr: FocusManager,
    logIn: () -> Unit,
) {
    val name = checks.required(input.username.isBlank(), stringResource(R.string.login_username_or_email_missing))
    val password = checks.required(input.password.isBlank(), stringResource(R.string.login_password_missing))
    val nameMissing = name.showsError
    val passwordMissing = password.showsError
    val credentialsRefused = refused == RefusedField.CREDENTIALS
    OutlinedTextField(
        value = input.username, onValueChange = { v -> onInput { it.copy(username = v) } },
        label = { Text(stringResource(R.string.login_username_or_email)) },
        isError = nameMissing || credentialsRefused,
        supportingText = if (nameMissing) {
            { Text(stringResource(R.string.login_username_or_email_missing), Modifier.announce()) }
        } else {
            null
        },
        leadingIcon = { Icon(Icons.Default.Person, null) },
        // For the password manager: it only fills what it recognizes as a sign-in field.
        modifier = Modifier.fillMaxWidth().checked(name).semantics { contentType = ContentType.Username }, singleLine = true,
        shape = Shapes.field,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        keyboardActions = KeyboardActions(onNext = { focusMgr.moveFocus(FocusDirection.Down) })
    )

    PasswordField(
        value = input.password,
        onValue = { v -> onInput { it.copy(password = v) } },
        label = stringResource(R.string.login_password),
        modifier = Modifier.fillMaxWidth().checked(password),
        hint = if (passwordMissing) stringResource(R.string.login_password_missing) else null,
        faulty = passwordMissing || credentialsRefused,
        imeAction = if (input.codeOpen) ImeAction.Next else ImeAction.Done,
        keyboardActions = KeyboardActions(
            onNext = { focusMgr.moveFocus(FocusDirection.Down) },
            onDone = {
                focusMgr.clearFocus()
                logIn()
            }
        ),
    )

    if (offerCode) {
        TextButton(onClick = { onInput { it.copy(codeOpen = true) } }) {
            Text(stringResource(R.string.login_have_code))
        }
    }
    // Text instead of number: a recovery code (letters) fits in it too.
    if (input.codeOpen) {
        // The field appears below the one just typed in; without the jump the keyboard closed
        // and the next step was easy to miss, with TalkBack too.
        val codeFocus = remember { FocusRequester() }
        LaunchedEffect(Unit) { codeFocus.requestFocus() }
        OutlinedTextField(
            value = input.code, onValueChange = { v -> onInput { it.copy(code = v.take(24)) } },
            label = { Text(stringResource(R.string.login_code)) },
            supportingText = { Text(stringResource(R.string.login_code_hint)) },
            isError = refused == RefusedField.CODE,
            leadingIcon = { Icon(Icons.Default.Key, null) },
            // No SmsOtpCode: the code comes from an authenticator app, not by SMS, and
            // Compose has no autofill type for TOTP. The system otherwise offered SMS codes.
            modifier = Modifier.fillMaxWidth().focusRequester(codeFocus), singleLine = true,
            shape = Shapes.field,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, keyboardType = KeyboardType.Ascii),
            keyboardActions = KeyboardActions(onDone = {
                focusMgr.clearFocus()
                logIn()
            })
        )
    }
}

/**
 * Without the checkbox, a token without admin rights, even for an admin account. Checking the box asks for
 * the device lock: a token with scope "voll" can do anything. Collapsed under „Was diese App darf“ (the name
 * says what it controls): open, it pushed the sign-in button out of the first frame at 200 %.
 */
@Composable
private fun FullAccessSection(fullAccess: Boolean, onFullAccess: (Boolean) -> Unit, protection: StepGuard) {
    val fullReason = stringResource(R.string.step_full_access)
    var extended by rememberSaveable { mutableStateOf(fullAccess) }
    // The state for TalkBack: whether the section is open was otherwise only visible.
    val expandState = stringResource(if (extended) R.string.state_expanded else R.string.state_collapsed)
    TextButton(
        onClick = { extended = !extended },
        modifier = Modifier.semantics {
            stateDescription = expandState
            if (extended) {
                collapse {
                    extended = false
                    true
                }
            } else {
                expand {
                    extended = true
                    true
                }
            }
        }
    ) {
        Text(stringResource(R.string.login_access_scope))
        Icon(if (extended) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null)
    }
    // Flush at the top: the checkbox belongs to the first line, not the middle of the block
    // (three lines at large font).
    if (extended) {
        Row(
            verticalAlignment = Alignment.Top,
            modifier = Modifier.fillMaxWidth().toggleable(
                value = fullAccess,
                role = Role.Checkbox,
                onValueChange = { on -> if (on) protection.confirm(fullReason) { onFullAccess(true) } else onFullAccess(false) }
            )
        ) {
            Checkbox(checked = fullAccess, onCheckedChange = null)
            Column(Modifier.padding(start = Spacing.small, top = Spacing.hairline)) {
                Text(stringResource(R.string.login_full_access), style = MaterialTheme.typography.bodyMedium)
                Text(
                    stringResource(R.string.login_full_access_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

/** Instead of the code: name and password from above go along, the passkey only replaces the code. */
@Composable
private fun PasskeyButton(state: LoginScreenState, actions: LoginActions, input: LoginInput) {
    val isLoading = state.login.running
    if (!actions.offersPasskey || !LocalPasskeysOnDevice.current) return
    // As on the web: with the code field open the passkey stands in for the code, otherwise it signs in alone.
    if (input.codeOpen && state.passkeyInsteadOfCode) {
        val ready = !isLoading && input.username.isNotBlank() && input.password.isNotBlank()
        OutlinedButton(
            onClick = { actions.passkeyInsteadOfCode(input.username, input.password) },
            enabled = ready,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder(ready)
        ) {
            Icon(Icons.Default.Fingerprint, null, Modifier.size(withFont(18.dp)))
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.login_passkey_instead_of_code))
        }
    } else if (!input.codeOpen) {
        OutlinedButton(
            onClick = actions::loginPasskey,
            enabled = !isLoading,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder(!isLoading)
        ) {
            Icon(Icons.Default.Fingerprint, null, Modifier.size(withFont(18.dp)))
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.login_passkey))
        }
    }
}

/** „Kein Konto?“ (only when registration is open) and „Passwort vergessen?“. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FormLinks(registrationOpen: Boolean, onForm: (LoginForm) -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
        if (registrationOpen) {
            TextButton(onClick = { onForm(LoginForm.REGISTER) }) {
                Text(stringResource(R.string.login_no_account), textAlign = TextAlign.Center)
            }
        }
        TextButton(onClick = { onForm(LoginForm.FORGOT_PASSWORD) }) {
            Text(stringResource(R.string.login_forgot), textAlign = TextAlign.Center)
        }
    }
}

@Composable
internal fun ForgotPasswordFields(
    running: Boolean,
    message: String?,
    error: String?,
    onSend: (String) -> Unit,
    onForm: (LoginForm) -> Unit,
) {
    var email by rememberSaveable { mutableStateOf("") }
    var ownError by rememberSaveable { mutableStateOf<String?>(null) }
    val needsEmail = stringResource(R.string.forgot_email_required)

    LoginTitle(stringResource(R.string.forgot_title))

    if (message != null) {
        FormMessage(message, error = false)
    } else {
        // Says WHERE the link leads. It carries the token in the address and
        // opens the server's web UI — the app cannot intercept
        // it, because everyone sets the server address themselves and it therefore
        // cannot appear in any intent filter.
        Text(
            stringResource(R.string.forgot_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Start
        )
        val send = {
            ownError = if (email.isBlank()) needsEmail else null
            if (ownError == null) onSend(email)
        }
        // The only field: „Done“ sends, as the button does.
        val (keys, actions) = formKeyboard(PersonField.EMAIL, onSend = { if (!running) send() })
        OutlinedTextField(
            value = email, onValueChange = { email = it },
            label = { Text(stringResource(R.string.register_email)) },
            leadingIcon = { Icon(Icons.Default.Email, null) },
            modifier = Modifier.fillMaxWidth().autofill(PersonField.EMAIL), singleLine = true, shape = Shapes.field,
            keyboardOptions = keys, keyboardActions = actions
        )

        val showTo = ownError ?: error
        if (showTo != null) FormMessage(showTo, error = true)

        LoadButton(stringResource(R.string.forgot_button), running = running, active = true, onClick = send)
    }

    TextButton(
        onClick = { onForm(LoginForm.LOGIN) },
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(stringResource(R.string.login_back))
    }
}
