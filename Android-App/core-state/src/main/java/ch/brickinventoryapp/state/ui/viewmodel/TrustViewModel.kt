package ch.brickinventoryapp.state.ui.viewmodel

import androidx.lifecycle.ViewModel
import ch.brickinventoryapp.dataapi.device.ConnectionDrop
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.state.ui.UserCaToggle
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/**
 * Whom the app trusts for its own server: a shown certificate and the user CAs. If trust
 * changes, it discards the API client's open connections; they carried the old one.
 */
@HiltViewModel
class TrustViewModel @Inject constructor(
    private val trust: TrustRepository,
    private val drop: ConnectionDrop,
) : ViewModel() {

    /** The certificate that is waiting for yes or no (CertificateDialog). */
    val certificate = trust.question

    /** Also user-installed CAs; on only after confirmation. */
    val userCa = UserCaToggle(
        read = trust::userCaAllowed,
        write = trust::setUserCa,
        afterChange = drop::discard,
    )

    /** Yes to the shown certificate; except for a code deviation only with a matching [input]. */
    fun trustCertificate(input: String? = null): Boolean {
        if (!trust.confirm(input)) return false
        drop.discard()
        return true
    }

    /** Yes by the scanned certificate code; anything but a full match trusts nothing. */
    fun trustByCode(payload: String?): CodeCheck =
        trust.confirmByCode(payload).also { if (it == CodeCheck.MATCHES) drop.discard() }

    fun discardCertificate() = trust.discard()
}
