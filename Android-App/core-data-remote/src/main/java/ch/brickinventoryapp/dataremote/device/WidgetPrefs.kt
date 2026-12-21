package ch.brickinventoryapp.dataremote.device

import androidx.core.content.edit
import ch.brickinventoryapp.dataapi.device.WidgetStatusStore
import ch.brickinventoryapp.dataremote.LegacyNames
import ch.brickinventoryapp.security.VaultFinding
import javax.inject.Inject
import javax.inject.Singleton

/** The home screen widget: whether it shows money values, and its last numbers. */
@Singleton
public class WidgetPrefs @Inject constructor(
    mirror: DeviceMirror,
    private val vault: DetailVault,
) : WidgetStatusStore {
    public companion object {
        public const val WIDGET_VALUES: String = LegacyNames.WIDGET_VALUES
        public const val WIDGET_STATUS: String = LegacyNames.WIDGET_STATUS
    }

    private val designMirror by mirror.prefs

    /** Default off: the widget is readable without unlocking for anyone who sees the phone. */
    public fun showWidgetValues(): Boolean = designMirror.getBoolean(WIDGET_VALUES, false)
    public fun showSetWidgetValues(on: Boolean) {
        designMirror.edit { putBoolean(WIDGET_VALUES, on) }
    }

    // Under the key of the details: locked nobody reads the numbers from the file. The widget
    // then shows „empty“ and redraws after unlocking (BrickInventoryApp). A state under
    // the former key counts as empty; the next fetch replaces it.
    override fun widgetStatus(): String? = designMirror.getString(WIDGET_STATUS, null)
        ?.let { (vault.openDetail(it, WIDGET_STATUS) as? VaultFinding.Readable)?.plaintext }

    override fun setWidgetStatus(text: String) {
        val secret = vault.encryptDetail(text, WIDGET_STATUS) ?: return
        designMirror.edit { putString(WIDGET_STATUS, secret) }
    }

    override fun emptyWidgetStatus() {
        designMirror.edit { remove(WIDGET_STATUS) }
    }
}
