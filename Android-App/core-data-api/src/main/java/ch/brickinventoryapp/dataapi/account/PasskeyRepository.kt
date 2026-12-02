package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.PasskeyOverview
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The own account's passkeys: list and remove. Adding one stays in the browser, since the
 * server registers a passkey only from a session. Its own interface beside the account's.
 */
public interface PasskeyRepository {
    public suspend fun getPasskeys(): Outcome<PasskeyOverview>

    /** How many were removed (0: already gone); [proof] is the step-up the server always asks for. */
    public suspend fun deletePasskey(id: Int, proof: StepUpProof = StepUpProof()): Outcome<Int>
}
