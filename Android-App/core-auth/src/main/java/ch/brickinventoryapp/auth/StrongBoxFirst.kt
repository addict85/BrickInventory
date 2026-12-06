package ch.brickinventoryapp.auth

import java.security.ProviderException

/**
 * StrongBox first, since the chip holds the key even against an attacked main system. Only a missing or unable chip
 * (both a ProviderException) falls back to the TEE, which the server accepts too; every other error stays one.
 */
internal fun <T> strongBoxFirst(generate: (strongBox: Boolean) -> T): T =
    try {
        generate(true)
    } catch (_: ProviderException) {
        generate(false)
    }
