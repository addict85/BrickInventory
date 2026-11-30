package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import ch.brickinventoryapp.account.ui.StepUpKind
import ch.brickinventoryapp.account.ui.StepUpPrompt
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.PasswordField
import ch.brickinventoryapp.ui.theme.Shapes

/**
 * The step-up proof before a takeover step (address, password, second factor): exactly the
 * field the account proves with. The value lives only in remember — no Bundle, no log.
 */
@Composable
internal fun StepUpDialog(prompt: StepUpPrompt, onConfirm: (String) -> Unit, onCancel: () -> Unit) {
    var value by remember(prompt.kind) { mutableStateOf("") }
    val password = prompt.kind == StepUpKind.PASSWORD
    AddDialog(
        title = stringResource(R.string.stepup_title),
        confirm = stringResource(R.string.stepup_confirm),
        onConfirm = { onConfirm(value) },
        onCancel = onCancel,
        confirmEnabled = value.isNotBlank() && !prompt.running,
    ) {
        Text(stringResource(if (password) R.string.stepup_text_password else R.string.stepup_text_code))
        if (password) {
            PasswordField(value, { value = it }, stringResource(R.string.account_password_current),
                Modifier.fillMaxWidth().testTag(STEP_UP_FIELD))
        } else {
            OutlinedTextField(
                value = value, onValueChange = { value = it.take(24) },
                label = { Text(stringResource(R.string.stepup_code)) },
                modifier = Modifier.fillMaxWidth().testTag(STEP_UP_FIELD),
                singleLine = true, shape = Shapes.field,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
            )
        }
        prompt.error?.let { ErrorMessage(it) }
        if (prompt.running) LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}

internal const val STEP_UP_FIELD = "step-up-field"
