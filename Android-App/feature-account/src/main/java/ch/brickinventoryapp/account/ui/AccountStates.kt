package ch.brickinventoryapp.account.ui

import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.model.domain.DeviceView
import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.PasskeyView
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.ProfileView
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.Operation
import ch.brickinventoryapp.uistate.running

/**
 * One's own account in the settings — its own state, because only one screen reads profile and password
 * change. No field "signed out": a password change signs out, logout() resets all flows; the explanation goes
 * into the snackbar, which survives that.
 */
public data class AccountUiState(
    /** The profile fetch; the profile itself stays visible while it's being refetched. */
    val fetch: Load<Unit> = Load.Data(Unit),
    val profile: ProfileView? = null,
    /** Save profile or password; if it fails, the reason is here. */
    val save: Operation = Operation.Done,
    /** What saving achieved. */
    val message: Message? = null,
    /** Start-password form: the server requires the second factor, show the code field. */
    val codeNeeded: Boolean = false,
)

/** The account's design on the settings page. */
public data class AccountDesignUiState(
    /** Null as long as it isn't loaded, or the server knows no per-account design. */
    val design: DesignChoice? = null,
    /** Choosing a design; if it fails, the reason is here. */
    val save: Operation = Operation.Done,
)

/** The account's design: effective, the admin's default, and the own choice (null = default). */
public data class DesignChoice(val effective: Design, val default: Design, val own: Design?)

/** Second factor on the account: state, ongoing setup, fresh codes. */
public data class SecondFactorUiState(
    /** The last step: running, succeeded, or failed with a reason. */
    val fetch: Load<Unit> = Load.Data(Unit),
    /** null = not yet loaded. */
    val active: Boolean? = null,
    val codesLeft: Int = 0,
    /** Set during setup, until the first code is confirmed. */
    val secret: String? = null,
    val otpauth: String? = null,
    /** The recovery codes — only right after creation. */
    val codes: List<String> = emptyList(),
)

/**
 * This account's issued access tokens ("signed-in devices") — its own flow:
 * only needed in settings, with its own intermediate states, which would otherwise
 * redraw every tab.
 */
internal data class DevicesUiState(
    /** The list fetch; an error stands in place of the list. */
    val fetch: Load<Unit> = Load.Data(Unit),
    val devices: List<DeviceView> = emptyList(),
    /** The open follow-up question before sign-out, or the sign-out running; null = none. */
    val prompt: DevicesPrompt? = null,
    /** Whether this device's own access is bound to its request key (RequestBinding). */
    val binding: BindingState = BindingState.NONE,
)

/**
 * Signing out a device can't be undone, so it asks first; the login is enough, no
 * password. [tokenId] null means "all others".
 */
internal data class DevicesPrompt(
    val tokenId: String?,
    val operation: Operation = Operation.Done,
)

/**
 * The account's passkeys: list and removal. Adding stays in the web app, since the
 * server registers a passkey only from a browser session.
 */
internal data class PasskeysUiState(
    val fetch: Load<Unit> = Load.Data(Unit),
    /** False: the server has no passkey domain; null while unknown. */
    val available: Boolean? = null,
    val passkeys: List<PasskeyView> = emptyList(),
    /** The passkey whose removal is being asked about; null = no question open. */
    val removing: PasskeyView? = null,
)

/** State of the household card in settings. */
public data class HouseholdUiState(
    /** Load, invite, redeem, remove: running, succeeded, or failed with the server's reason. */
    val fetch: Load<Unit> = Load.Data(Unit),
    val status: HouseholdStatusView? = null,
    /** Last created invite code — only until leaving the view. */
    val inviteCode: String? = null,
    /** Until when the code is valid (milliseconds since 1970); null if the server doesn't say. */
    val inviteValidUntil: Long? = null,
    /** Counts successful redemptions — the view clears its fields on that. */
    val redeemed: Int = 0,
    /** Time of the stored status shown because the server was unreachable; null when fresh. */
    val offlineStatus: Long? = null,
    /** A checked invitation waiting for the user's yes; null = none asked. */
    val pendingInvite: PendingInvite? = null,
)

/** The invitation [code] and who sent it: the question names [inviter], who gets access. */
public data class PendingInvite(val code: String, val inviter: String)

/**
 * Upload a CSV file — separate from the import progress (CsvImportUiState): the upload takes seconds and ends
 * with a number, the import then keeps running on the server and reports back over its own channel. Two
 * operations with different lifetimes don't share a progress state.
 */
internal data class CsvUploadUiState(
    val upload: Operation = Operation.Done,
    /** Which kind is currently uploading — for showing it on the right button. */
    val kind: CsvImportKind? = null,
    val outcome: CsvResultView? = null,
    /** Saving the whole collection as ZIP; [exported] once a file was written in full. */
    val export: Operation = Operation.Done,
    val exported: Boolean = false,
)

/**
 * All of the account's price alerts — the overview in settings. `loaded`
 * instead of just an empty list: otherwise the section would briefly claim on
 * building that there are no alerts.
 */
public data class AlertOverviewUiState(
    val alerts: List<PriceAlertView> = emptyList(),
    val loaded: Boolean = false,
    /** Without market prices no alert can fire, so none can be created. */
    val marketPricesArrive: Boolean = true,
    /** How many alerts the server has taken from the create form; each one empties it. */
    val created: Int = 0,
)

/** The trash page: the list as the server sends it, and which entry is coming back right now. */
internal data class TrashUiState(
    val fetch: Load<Unit> = Load.Loading,
    val entries: List<TrashItemView> = emptyList(),
    /** Id of the entry being restored or deleted: its buttons wait, a second tap would send twice. */
    val restoring: Int? = null,
    /** Emptying the trash: while it runs, every button waits until the server answers. */
    val clear: Operation = Operation.Done,
) {
    val busy: Boolean get() = restoring != null || clear.running
}
