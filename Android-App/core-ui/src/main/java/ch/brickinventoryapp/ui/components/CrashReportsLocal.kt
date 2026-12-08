package ch.brickinventoryapp.ui.components

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf
import ch.brickinventoryapp.model.util.CrashReports

/** The device's crash reports for the settings; MainActivity sets them, elsewhere there are none. */
public val LocalCrashReports: ProvidableCompositionLocal<CrashReports> = staticCompositionLocalOf { CrashReports.None }
