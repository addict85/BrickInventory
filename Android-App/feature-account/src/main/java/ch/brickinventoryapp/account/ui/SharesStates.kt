package ch.brickinventoryapp.account.ui

import ch.brickinventoryapp.dataapi.share.OwnShare
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation

/** A field of the invitation that can be wrong, in the order of the form. */
internal enum class InviteField { EMAIL, INVITEE, VIEWS }

/** The lengths the server accepts (contract NewShare); the fields stop there as the web's maxlength does. */
internal const val INVITE_EMAIL_MAX = 254
internal const val INVITE_NAME_MAX = 80

/** The validity choices of the web form; 90 days is its default. */
internal val INVITE_DAYS = listOf(30, 90, 180, 365)
internal const val INVITE_DAYS_DEFAULT = 90

/**
 * The invitation as typed. Vouchers are no [SharedView], so the form cannot offer them. [checked] is set by the
 * first tap on „Einladen“: only then are empty fields marked, not while the owner is still typing.
 */
internal data class InviteForm(
    val email: String = "",
    val inviteeName: String = "",
    val ownerName: String = "",
    val views: Set<SharedView> = setOf(SharedView.SETS),
    val showPurchasePrices: Boolean = true,
    val validDays: Int = INVITE_DAYS_DEFAULT,
    val checked: Boolean = false,
    /** A refusal of the server that concerns one field stands at that field. */
    val refused: Map<InviteField, Message> = emptyMap(),
) {
    /** Purchase prices belong to the finances: without that area the choice says nothing, whatever it stands at. */
    val pricesShown: Boolean get() = showPurchasePrices && SharedView.FINANCES in views
}

/** What is missing before sending, in the order of the fields; the screen puts the cursor into the first. */
internal fun InviteForm.missing(): List<InviteField> = buildList {
    if (email.isBlank()) add(InviteField.EMAIL)
    if (inviteeName.isBlank()) add(InviteField.INVITEE)
    if (views.isEmpty()) add(InviteField.VIEWS)
}

/** An action on one share; only one runs at a time, a second tap would send twice. */
internal enum class ShareAction { EXTEND, REVOKE, RESEND }

/**
 * The owner's shares page. [mailReady] false locks the form: the code reaches the guest only by mail. Before the first
 * answer it is unknown and the form waits too.
 */
internal data class SharesUiState(
    val fetch: Load<Unit> = Load.Loading,
    /** The list came at least once: a reload keeps it on screen instead of a spinner. */
    val loaded: Boolean = false,
    val mailReady: Boolean = false,
    /** The mail languages the server offers for an invitation; empty from an older server. */
    val languages: List<String> = emptyList(),
    val shares: List<OwnShare> = emptyList(),
    val form: InviteForm = InviteForm(),
    val invite: Operation = Operation.Done,
    /** The share whose action is running, with which one. */
    val working: Pair<Int, ShareAction>? = null,
)
