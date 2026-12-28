// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("ConstructorParameterNaming", "MatchingDeclarationName", "LongParameterList")
@file:OptIn(ExperimentalSerializationApi::class)

package ch.brickinventoryapp.contract

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
public data class DeviceKeyRequest(
    @SerialName("public_key") @EncodeDefault(EncodeDefault.Mode.NEVER) val publicKey: String? = null,
    @SerialName("chain") val chain: List<String>,
    @SerialName("purpose") @EncodeDefault(EncodeDefault.Mode.NEVER) val purpose: String? = null,
)

@Serializable
public data class KeyDeposit(
    @SerialName("success") val success: Boolean,
    @SerialName("attested") val attested: Boolean? = null,
    @SerialName("attestation") val attestation: AttestationRefusal? = null,
)

@Serializable
public data class KeyNonceResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("nonce") val nonce: String,
)

@Serializable
public data class ServerProof(
    @SerialName("success") val success: Boolean,
    @SerialName("spki") val spki: String,
    @SerialName("proof") val proof: String,
)

@Serializable
public data class ServerProofRequest(
    @SerialName("id") val id: String,
    @SerialName("nonce") val nonce: String,
)

@Serializable
public data class StepApprovalRequest(
    @SerialName("challenge") val challenge: String,
    @SerialName("signature") val signature: String,
)

@Serializable
public data class StepApprovalResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("action") val action: String,
    @SerialName("valid_until") val validUntil: String,
)

@Serializable
public data class StepChallengeRequest(
    @SerialName("action") val action: String,
)

@Serializable
public data class StepChallengeResponse(
    @SerialName("success") val success: Boolean,
    @SerialName("challenge") val challenge: String,
    @SerialName("message") val message: String,
    @SerialName("valid_until") val validUntil: String,
)
