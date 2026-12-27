package ch.brickinventoryapp.model.domain

import java.time.Instant

/**
 * A signed-in device as the device list shows it. The deadline is already
 * decided: of sliding and fixed deadline the earlier one counts — the day on
 * which the device is locked out.
 */

public data class DeviceView(
    val tokenId: String,
    val name: String,
    val current: Boolean,
    val created: String?,
    val lastUsed: String?,
    /** Null means unlimited. */
    val expiresAt: Instant?,
    val fullAccess: Boolean,
    val ipArea: String?,
    /** Bound to a key the device could not prove; the operator allows such devices. */
    val unproven: Boolean = false,
)
