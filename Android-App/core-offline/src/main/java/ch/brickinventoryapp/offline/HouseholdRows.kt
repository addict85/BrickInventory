package ch.brickinventoryapp.offline

import ch.brickinventoryapp.model.domain.AccountView
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.SeparateAccountView
import kotlinx.serialization.Serializable

/*
 * The household as the settings page and the account filter last saw it, version 1. Only for
 * reading without a connection: invitations, unlinking and leaving stay online-only, so no
 * outbox effect ever changes these rows.
 */

@Serializable
internal data class HouseholdRow(
    val isMain: Boolean,
    val isSub: Boolean,
    val currency: CurrencyCode,
    val parentAccounts: List<AccountRow> = emptyList(),
    val subAccounts: List<MemberRow> = emptyList(),
    val openInvites: Int = 0,
    val formerLinks: List<FormerLinkRow> = emptyList(),
)

@Serializable
internal data class MemberRow(val id: Int, val username: String, val isSelf: Boolean = false)

@Serializable
internal data class FormerLinkRow(val id: Int, val username: String, val via: String? = null)

internal object HouseholdRows {

    fun household(h: HouseholdStatusView) = HouseholdRow(
        h.isMain,
        h.isSub,
        h.currency,
        h.parentAccounts.map { AccountRow(it.id, it.username) },
        h.subAccounts.map(::member),
        h.openInvites,
        h.formerLinks.map { FormerLinkRow(it.id, it.username, it.via) }
    )

    fun household(r: HouseholdRow) = HouseholdStatusView(
        r.isMain,
        r.isSub,
        r.currency,
        r.parentAccounts.map { AccountView(it.id, it.username) },
        r.subAccounts.map(::member),
        r.openInvites,
        r.formerLinks.map { SeparateAccountView(it.id, it.username, it.via) }
    )

    fun member(m: MemberView) = MemberRow(m.id, m.username, m.isSelf)

    fun member(r: MemberRow) = MemberView(r.id, r.username, r.isSelf)
}
