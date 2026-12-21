package ch.brickinventoryapp.dataremote.device

import ch.brickinventoryapp.dataapi.device.HeldPinStore
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.RpIdFinding
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.PinStore
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.TrustStore
import ch.brickinventoryapp.security.checkRpId
import ch.brickinventoryapp.security.hostOf
import kotlinx.serialization.json.JsonObject
import javax.inject.Inject
import ch.brickinventoryapp.security.foreignPinCounts as pinFromCodeCounts
import ch.brickinventoryapp.security.pinKey as securityPinKey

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

/** core-security's pin rules behind [LoginTrust]: the handshake and the sign-in decide by the same code. */
internal class SecurityLoginTrust @Inject constructor(
    private val certificates: CertificateQuestion,
    private val systemRoots: SystemRoots,
) : LoginTrust {
    override val question = certificates.open
    override fun pinKey(serverUrl: String): String? = securityPinKey(serverUrl)
    override fun foreignPinCounts(fingerprint: String, confirmed: String?): Boolean =
        pinFromCodeCounts(fingerprint, confirmed, systemRoots)

    override fun confirmByLeaf(held: HeldPinStore, leaf: String): CodeCheck {
        val pins = object : PinStore {
            override fun pin(key: String): String? = held.pin(key)
            override fun rememberPin(key: String, fingerprint: String) = held.rememberPin(key, fingerprint)
        }
        return certificates.confirmByLeaf(pins, leaf)
    }
}
