package ch.brickinventoryapp.state.ui.viewmodel

import androidx.lifecycle.ViewModel
import ch.brickinventoryapp.dataapi.device.ConnectionDrop
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.state.ui.UserCaToggle
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import javax.inject.Inject

/**
 * Whom the app trusts for its own server: a shown certificate and the user CAs. If trust
 * changes, it discards the API client's open connections; they carried the old one.
 */
@HiltViewModel
public class TrustViewModel @Inject constructor(
    private val trust: TrustRepository,
    private val drop: ConnectionDrop,
) : ViewModel() {

    /** The certificate that is waiting for yes or no (CertificateDialog). */
    public val certificate: StateFlow<CertificateUnresolved?> = trust.question

    /** Also user-installed CAs; on only after confirmation. */
    public val userCa: UserCaToggle = UserCaToggle(
        read = trust::userCaAllowed,
        write = trust::setUserCa,
        afterChange = drop::discard,
    )

    /** Yes to the shown certificate; except for a code deviation only with a matching [input]. */
    public fun trustCertificate(input: String? = null): Boolean {
        if (!trust.confirm(input)) return false
        drop.discard()
        return true
    }

    /** Yes by the scanned certificate code; anything but a full match trusts nothing. */
    public fun trustByCode(payload: String?): CodeCheck =
        trust.confirmByCode(payload).also { if (it == CodeCheck.MATCHES) drop.discard() }

    public fun discardCertificate(): Unit = trust.discard()
}
