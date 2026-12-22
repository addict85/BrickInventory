package ch.brickinventoryapp.dataremote.device

import androidx.core.content.edit
import ch.brickinventoryapp.dataremote.LegacyNames
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.VaultFinding
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Servers where a deferred sign-out finally failed: the worker's notification may be off, so the app says it once
 * more on the next start. Encrypted like the details; locked, the entry is lost (the notification remains).
 */
@Singleton
public class FailedRedemptionLog @Inject constructor(
    mirror: DeviceMirror,
    private val vault: DetailVault,
) : RedemptionLog {
    public companion object {
        /** Plaintext of older versions; read and taken over on the next write. */
        public const val REDEMPTION_FAILED: String = LegacyNames.REDEMPTION_FAILED
        public const val REDEMPTION_FAILED_SECRET: String = LegacyNames.REDEMPTION_FAILED_SECRET
    }

    private val designMirror by mirror.prefs

    override fun rememberFailedRedemption(server: String) {
        val all = (failedRedemptions() + server).joinToString("\n")
        val secret = vault.encryptDetail(all, REDEMPTION_FAILED_SECRET)
            ?: return AppLog.warning("Logout", "Failed revocation not recorded while the device is locked")
        designMirror.edit {
            putString(REDEMPTION_FAILED_SECRET, secret)
            remove(REDEMPTION_FAILED)
        }
    }

    public fun failedRedemptions(): Set<String> {
        val old = designMirror.getStringSet(REDEMPTION_FAILED, null).orEmpty()
        val newValue = designMirror.getString(REDEMPTION_FAILED_SECRET, null)
            ?.let { (vault.openDetail(it, REDEMPTION_FAILED_SECRET) as? VaultFinding.Readable)?.plaintext }
            ?.split('\n')?.filter { it.isNotBlank() }.orEmpty()
        return old + newValue
    }

    public fun acknowledgeFailedRedemptions() {
        designMirror.edit {
            remove(REDEMPTION_FAILED)
            remove(REDEMPTION_FAILED_SECRET)
        }
    }
}
