package ch.brickinventoryapp.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * The color of a part from the server's hex value ("rrggbb", with or without "#",
 * also "aarrggbb"); null if it's missing or not one. One place instead of eight,
 * so the error case and opacity come out the same everywhere.
 */
internal fun argbFromHex(hex: String?): Long? {
    val raw = hex?.trim()?.removePrefix("#") ?: return null
    if (raw.isEmpty() || raw.any { it !in "0123456789abcdefABCDEF" }) return null
    return when (raw.length) {
        6 -> 0xFF000000L or raw.toLong(16)
        8 -> raw.toLong(16)
        else -> null
    }
}

/** [argbFromHex] as a Compose color. */
public fun colorFromHex(hex: String?): Color? = argbFromHex(hex)?.let { Color(it) }
