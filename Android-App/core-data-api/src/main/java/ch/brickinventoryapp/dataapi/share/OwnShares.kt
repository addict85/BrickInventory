package ch.brickinventoryapp.dataapi.share

import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import java.time.Instant

/** Where a share stands; the server decides it from expiry and revocation. */
public enum class OwnShareStatus { ACTIVE, EXPIRED, REVOKED }

/** What a guest did: asked for a code, confirmed it on a device, or opened the share again. */
public enum class ShareEvent { CODE_SENT, CONFIRMED, OPENED }

/** One recent access; [event] is null for a kind this app does not know yet. */
public data class ShareAccess(val at: Instant, val event: ShareEvent?, val inApp: Boolean)

/** A share the signed-in account created, as the owner sees it. */
public data class OwnShare(
    val id: Int,
    val email: String,
    val inviteeName: String,
    val ownerName: String,
    val views: Set<SharedView>,
    val showPurchasePrices: Boolean,
    val createdAt: Instant?,
    val expiresAt: Instant?,
    val lastOpenedAt: Instant?,
    val status: OwnShareStatus,
    /** Devices and browsers that confirmed a code and still hold a guest session. */
    val devices: Int,
    val recent: List<ShareAccess>,
)

/**
 * The owner's list; without [mailReady] no invitation can be sent, because the code goes out by mail. [languages]
 * are those an invitation can be written in, empty from an older server (de and en only).
 */
public data class OwnShares(val mailReady: Boolean, val shares: List<OwnShare>, val languages: List<String> = emptyList())

/** A new invitation. [language] is the invitation mail's, one the server offers (mailLanguage()). */
public data class ShareInvitation(
    val email: String,
    val inviteeName: String,
    val ownerName: String?,
    val views: Set<SharedView>,
    val showPurchasePrices: Boolean,
    val validDays: Int,
    val language: String,
)

/**
 * The owner's side of shares, with the account's token. Online only: a share is no offline data, and
 * an invitation queued for later would mail a code the owner believes already sent.
 */
public interface OwnSharesRepository {
    public suspend fun list(): Outcome<OwnShares>

    /** A share is lasting access: the server wants a fresh [proof] (step-up), as for a new app token. */
    public suspend fun invite(invitation: ShareInvitation, proof: StepUpProof): Outcome<OwnShare>

    /** Valid for [days] counted from today, not from the old end; it revives the access, so a [proof] too. */
    public suspend fun extend(id: Int, days: Int, proof: StepUpProof): Outcome<OwnShare>

    public suspend fun revoke(id: Int): Outcome<OwnShare>

    /** A new link by mail; the old one stops working, confirmed devices keep their session. */
    public suspend fun resend(id: Int): Outcome<OwnShare>
}
