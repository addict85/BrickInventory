package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.PasskeyOverview
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.serialization.json.JsonObject

/** The own account's passkeys: list, add and remove. Its own interface beside the account's. */
public interface PasskeyRepository {
    public suspend fun getPasskeys(): Outcome<PasskeyOverview>

    /** How many were removed (0: already gone); [proof] is the step-up the server always asks for. */
    public suspend fun deletePasskey(id: Int, proof: StepUpProof = StepUpProof()): Outcome<Int>

    /** The WebAuthn creation options for a new passkey; [proof] is the step-up the server always asks for. */
    public suspend fun passkeyRegisterOptions(proof: StepUpProof): Outcome<JsonObject>

    /** Registers the authenticator's [response] (WebAuthn JSON) as [name]; the name the server kept. */
    public suspend fun registerPasskey(response: String, name: String): Outcome<String>
}
