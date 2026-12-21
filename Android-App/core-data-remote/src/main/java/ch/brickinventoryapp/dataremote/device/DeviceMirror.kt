package ch.brickinventoryapp.dataremote.device

import android.content.Context
import android.content.SharedPreferences
import ch.brickinventoryapp.dataremote.LegacyNames
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The synchronously readable mirror (SharedPreferences) the device stores share. setContent() and every
 * connection setup run before the first DataStore value, so what they need lies here; lazy, because opening
 * the file reads it from disk and the injection happens on the main thread.
 */
@Singleton
public class DeviceMirror @Inject constructor(@param:ApplicationContext private val context: Context) {
    public companion object {
        /** A stored file name; renaming it would lose design and widget state on existing devices. */
        public const val FILE: String = LegacyNames.DEVICE_MIRROR_FILE

        /** Pins, the user-CA switch and their seal; until this file existed they lay in [FILE] ([DeviceTrust]). */
        public const val TRUST_FILE: String = "trust_state"
    }

    internal val prefs: Lazy<SharedPreferences> = lazy { context.getSharedPreferences(FILE, Context.MODE_PRIVATE) }

    /**
     * Trust state apart from design and widget values: a bug or a reset in the design mirror must not touch
     * pins, and a backup or debugging look at the design file must not carry them along.
     */
    internal val trust: Lazy<SharedPreferences> = lazy { context.getSharedPreferences(TRUST_FILE, Context.MODE_PRIVATE) }
}
