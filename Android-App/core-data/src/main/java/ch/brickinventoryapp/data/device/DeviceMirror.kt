package ch.brickinventoryapp.data.device

import android.content.Context
import android.content.SharedPreferences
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
        /** A stored file name; renaming it would lose design, pins and widget state on existing devices. */
        public const val FILE: String = "design_spiegel"
    }

    internal val prefs: Lazy<SharedPreferences> = lazy { context.getSharedPreferences(FILE, Context.MODE_PRIVATE) }
}
