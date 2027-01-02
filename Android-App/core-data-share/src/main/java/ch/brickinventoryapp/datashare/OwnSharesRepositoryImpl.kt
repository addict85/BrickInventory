package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.contract.GuestClient
import ch.brickinventoryapp.contract.Share
import ch.brickinventoryapp.contract.ShareExtendRequest
import ch.brickinventoryapp.contract.ShareInviteRequest
import ch.brickinventoryapp.contract.ShareResponse
import ch.brickinventoryapp.contract.ShareStatus
import ch.brickinventoryapp.contract.ShareView
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.dataapi.share.OwnShare
import ch.brickinventoryapp.dataapi.share.OwnShareStatus
import ch.brickinventoryapp.dataapi.share.OwnShares
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.dataapi.share.ShareAccess
import ch.brickinventoryapp.dataapi.share.ShareEvent
import ch.brickinventoryapp.dataapi.share.ShareInvitation
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataremote.api.OwnSharesApi
import ch.brickinventoryapp.dataremote.api.passkeyJson
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.parseInstant
import javax.inject.Inject
import javax.inject.Singleton

/** The owner's shares over the account client; nothing of it goes into the store or the outbox. */
@Singleton
internal class OwnSharesRepositoryImpl @Inject constructor(
    private val api: OwnSharesApi,
) : OwnSharesRepository {

    override suspend fun list(): Outcome<OwnShares> =
        safeCall { api.getOwnShares() }.promised({ it.success }) { r ->
            // Over is over: a server before 2.8 still lists revoked shares for a while.
            OwnShares(r.mailReady, r.shares.filter { it.status != ShareStatus.REVOKED }.map { it.asOwnShare() }, r.languages)
        }

    override suspend fun invite(invitation: ShareInvitation, proof: StepUpProof): Outcome<OwnShare> = safeCall {
        api.inviteShare(
            ShareInviteRequest(
                email = invitation.email,
                inviteeName = invitation.inviteeName,
                ownerName = invitation.ownerName,
                // In the server's order, so the same choice always reads the same in the mail.
                views = SharedView.entries.filter { it in invitation.views }.map { it.wire() },
                showPurchasePrices = invitation.showPurchasePrices,
                validDays = invitation.validDays,
                language = invitation.language,
                password = proof.password,
                code = proof.code,
                passkey = passkeyJson(proof.passkey),
            )
        )
    }.share()

    override suspend fun extend(id: Int, days: Int, proof: StepUpProof): Outcome<OwnShare> = safeCall {
        api.extendShare(
            id,
            ShareExtendRequest(validDays = days, password = proof.password, code = proof.code, passkey = passkeyJson(proof.passkey)),
        )
    }.share()

    override suspend fun revoke(id: Int): Outcome<OwnShare> = safeCall { api.revokeShare(id) }.share()

    override suspend fun resend(id: Int): Outcome<OwnShare> = safeCall { api.resendShare(id) }.share()

    private fun Outcome<ShareResponse>.share(): Outcome<OwnShare> = promised({ it.success }) { it.share.asOwnShare() }
}

private fun SharedView.wire(): String = name.lowercase()

/** Null for a view this version has no name for; the share itself is still shown and can be revoked. */
private fun ShareView.asView(): SharedView? = when (this) {
    ShareView.SETS -> SharedView.SETS
    ShareView.PARTS -> SharedView.PARTS
    ShareView.MINIFIGS -> SharedView.MINIFIGS
    ShareView.WANTED -> SharedView.WANTED
    ShareView.FINANCES -> SharedView.FINANCES
    ShareView.UNKNOWN -> null
}

private fun Share.asOwnShare() = OwnShare(
    id = id,
    email = email,
    inviteeName = inviteeName,
    ownerName = ownerName,
    views = views.mapNotNull { it.asView() }.toSet(),
    showPurchasePrices = showPurchasePrices,
    createdAt = parseInstant(createdAt),
    expiresAt = parseInstant(expiresAt),
    lastOpenedAt = parseInstant(lastOpenedAt),
    status = when (status) {
        // A status this version does not know counts as open: the owner must see the share and be able to end it.
        ShareStatus.ACTIVE, ShareStatus.UNKNOWN -> OwnShareStatus.ACTIVE
        ShareStatus.EXPIRED -> OwnShareStatus.EXPIRED
        ShareStatus.REVOKED -> OwnShareStatus.REVOKED
    },
    devices = devices,
    recent = recent.mapNotNull { a ->
        parseInstant(a.occurredAt)?.let { at ->
            ShareAccess(at, ShareEvent.entries.firstOrNull { it.name.lowercase() == a.event }, a.client == GuestClient.APP)
        }
    },
)
