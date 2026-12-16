package ch.brickinventoryapp.account.ui.viewmodel

import ch.brickinventoryapp.account.ui.InviteField
import ch.brickinventoryapp.account.ui.InviteForm
import ch.brickinventoryapp.account.ui.SharesUiState
import ch.brickinventoryapp.account.ui.missing
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.dataapi.share.ShareInvitation
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.PageState
import ch.brickinventoryapp.state.ui.StepUpGate
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.failed
import ch.brickinventoryapp.state.ui.stepUpRefusal
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.running

/**
 * The invitation form of the shares page: its draft, the check before sending and the answer. Apart from the list
 * actions, because only the form knows which refusal belongs to which field.
 */
internal class ShareInviting(
    private val repo: OwnSharesRepository,
    private val messages: MessageChannel,
    private val state: PageState<SharesUiState>,
    private val gate: StepUpGate,
    private val reload: () -> Unit,
) {
    /** A refusal stays at its field until that field changes. */
    fun edit(form: InviteForm) = state.update { s ->
        val old = s.form
        s.copy(form = form.copy(refused = form.refused.filterKeys { value(old, it) == value(form, it) }))
    }

    fun send(language: String) {
        val s = state.value
        if (s.invite.running || !s.mailReady) return
        val form = s.form.copy(checked = true)
        state.update { it.copy(form = form) }
        if (form.missing().isNotEmpty() || gate.open) return
        state.update { it.copy(invite = Operation.Running) }
        val invitation = ShareInvitation(
            email = form.email.trim(),
            inviteeName = form.inviteeName.trim(),
            ownerName = form.ownerName.trim().ifEmpty { null },
            views = form.views,
            showPurchasePrices = form.showPurchasePrices,
            validDays = form.validDays,
            language = language,
        )
        // Sent without a proof first; a step-up refusal is the dialog's business, not the form's.
        gate.run(asked = false) { proof ->
            when (val r = repo.invite(invitation, proof)) {
                is Outcome.Success -> {
                    // Names cleared, the choice of views kept: the next invitation is often to the same circle.
                    state.update { it.copy(invite = Operation.Done, form = form.copy(email = "", inviteeName = "", checked = false)) }
                    messages.show(Message.Resource(R.string.shares_invited, listOf(invitation.email)))
                    reload()
                    null
                }
                is Outcome.Failure -> r.takeIf { stepUpRefusal(it) } ?: run {
                    refused(r)
                    null
                }
            }
        }
    }

    /** The dialog was cancelled: the form may send again. */
    fun cancelled() = state.update { s -> if (s.invite.running) s.copy(invite = Operation.Done) else s }

    private fun refused(r: Outcome.Failure) {
        val field = when (r.code) {
            ErrorCode.SHARE_EMAIL_INVALID -> InviteField.EMAIL
            ErrorCode.SHARE_NAME_REQUIRED, ErrorCode.SHARE_NAME_INVALID -> InviteField.INVITEE
            ErrorCode.SHARE_VIEWS_REQUIRED -> InviteField.VIEWS
            else -> null
        }
        state.update { s ->
            when {
                // The mail server went away since the list was loaded: lock the form as the list would have.
                r.code == ErrorCode.SHARE_MAIL_NOT_READY -> s.copy(invite = Operation.Done, mailReady = false)
                field != null -> s.copy(invite = Operation.Done, form = s.form.copy(refused = s.form.refused + (field to errorMessage(r))))
                else -> s.copy(invite = failed(r))
            }
        }
    }

    private fun value(form: InviteForm, field: InviteField): Any = when (field) {
        InviteField.EMAIL -> form.email
        InviteField.INVITEE -> form.inviteeName
        InviteField.VIEWS -> form.views
    }
}
