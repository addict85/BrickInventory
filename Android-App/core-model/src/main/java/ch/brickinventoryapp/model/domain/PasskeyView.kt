package ch.brickinventoryapp.model.domain

/** One passkey of the own account, as the account page lists it; dates as the server sends them. */
public data class PasskeyView(
    val id: Int,
    val name: String?,
    val created: String?,
    val lastUsed: String?,
)

/** [available] false: the server has no domain for passkeys, none can be added anywhere. */
public data class PasskeyOverview(val available: Boolean, val passkeys: List<PasskeyView>)
