package ch.brickinventoryapp.ui.components

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * Whether this device can hand out passkeys to the app. The `foss` build ships no Google Play provider for
 * the Credential Manager, and before Android 14 the system has none of its own: there the buttons stay
 * hidden instead of failing with a configuration error. MainActivity provides it.
 */
public val LocalPasskeysOnDevice: ProvidableCompositionLocal<Boolean> = staticCompositionLocalOf { true }
