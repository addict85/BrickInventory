package ch.brickinventoryapp.data.device

import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.RpIdFinding
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.TrustStore
import ch.brickinventoryapp.security.checkRpId
import ch.brickinventoryapp.security.hostOf
import kotlinx.serialization.json.JsonObject
import javax.inject.Inject

/** The pin store and the open certificate question behind [TrustRepository]. */
internal class ServerTrustRepository @Inject constructor(
    private val store: TrustStore,
    private val certificates: CertificateQuestion,
) : TrustRepository {
    override val question = certificates.open
    override fun userCaAllowed() = store.userCaAllowed()
    override fun setUserCa(on: Boolean) = store.setUserCa(on)
    override fun confirm(input: String?) = certificates.confirm(store, input)
    override fun confirmByCode(payload: String?): CodeCheck = certificates.confirmByCode(store, payload)
    override fun discard() = certificates.discard()
}

/** core-security's rpId rule behind [PasskeyOrigin]. */
internal class SecurityPasskeyOrigin @Inject constructor() : PasskeyOrigin {
    override fun check(options: JsonObject, serverUrl: String): RpIdFinding = checkRpId(options, serverUrl)
    override fun host(serverUrl: String): String = hostOf(serverUrl)
}
