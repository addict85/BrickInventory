package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.DeviceView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The account's tokens: the devices signed in, ending their access and redeeming the own
 * token. Its own interface because sign-out runs in the background, without any account screen.
 * The swap is TokenRotator in core-data: the network layer itself needs it.
 */
public interface DeviceAccessRepository {
    public suspend fun getTokens(): Outcome<List<DeviceView>>

    /** How many tokens were invalidated; 0 if it was already gone. */
    public suspend fun revokeToken(tokenId: String): Outcome<Int>

    /** How many accesses were ended. */
    public suspend fun endOther(): Outcome<Int>

    public suspend fun logoutAtServer(limitMs: Long = 3_000): Boolean

    public suspend fun redeemAtServer(limitMs: Long = 3_000): RedemptionOutcome
}
