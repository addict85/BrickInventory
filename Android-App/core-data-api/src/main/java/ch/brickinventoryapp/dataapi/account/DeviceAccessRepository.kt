package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.DeviceView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The account's tokens: the devices signed in, ending their access, swapping and
 * redeeming the own token. Its own interface because rotation and sign-out run in the
 * background, without any account screen.
 */
public interface DeviceAccessRepository {
    public suspend fun getTokens(): Outcome<List<DeviceView>>

    /** How many tokens were invalidated; 0 if it was already gone. */
    public suspend fun revokeToken(tokenId: String): Outcome<Int>

    /** How many accesses were ended. */
    public suspend fun endOther(): Outcome<Int>

    public suspend fun rotateToken(oldToken: String): Outcome<SwappedToken>

    public suspend fun logoutAtServer(limitMs: Long = 3_000): Boolean

    public suspend fun redeemAtServer(limitMs: Long = 3_000): RedemptionOutcome
}
