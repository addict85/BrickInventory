package ch.brickinventoryapp.login.ui.viewmodel

import ch.brickinventoryapp.model.domain.AccountCreation
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.viewmodel.Messages
import ch.brickinventoryapp.uistate.Operation
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Creating an account and resetting a forgotten password: forms before there is any account to
 * sign in with. They never touch a token or a pin, so they stay apart from the sign-in steps.
 */
internal class AccountForms(private val page: LoginPage, private val messages: Messages) {
    private val account = page.account
    private val state = page.state

    /** Without an answer, the link stays hidden: a button leading nowhere is worse than none. */
    fun openCheckRegistration() {
        page.scope.launch {
            when (val r = account.getRegistrationStatus()) {
                is Outcome.Success -> state.update { it.copy(registrationOpen = r.data.open) }
                is Outcome.Failure -> Unit
            }
        }
    }

    fun register(username: String, email: String, firstName: String, lastName: String, password: String) {
        page.scope.launch {
            state.update { it.copy(account = Operation.Running, message = null, hint = null) }
            val request = AccountCreation(
                user = username.trim(),
                email = email.trim(),
                firstName = firstName.trim().ifBlank { null },
                lastName = lastName.trim().ifBlank { null },
                password = password,
                // The UI's language controls the confirmation email and the account setting.
                language = messages.text(R.string.lang_code),
            )
            when (val r = account.register(request)) {
                is Outcome.Success -> {
                    // Without mail sending, one would otherwise wait for an email that never comes.
                    state.update { it.copy(account = Operation.Done,
                        message = Message.Resource(if (r.data.emailSent) R.string.register_done else R.string.register_not_sent),
                        hint = if (r.data.withoutMailSending) Message.Resource(R.string.register_console_hint) else null) }
                }
                is Outcome.Failure -> state.update { it.copy(account = failed(r)) }
            }
        }
    }

    /**
     * The server's answer is deliberately always the same; it is
     * shown unchanged, otherwise the app would give away what the server keeps secret.
     */
    fun passwordForget(email: String) {
        page.scope.launch {
            state.update { it.copy(account = Operation.Running, message = null, hint = null) }
            when (val r = account.forgotPassword(email.trim())) {
                is Outcome.Success -> state.update {
                    it.copy(account = Operation.Done, message = r.data?.let(Message::Text) ?: Message.Resource(R.string.forgot_done))
                }
                is Outcome.Failure -> state.update { it.copy(account = failed(r)) }
            }
        }
    }
}
