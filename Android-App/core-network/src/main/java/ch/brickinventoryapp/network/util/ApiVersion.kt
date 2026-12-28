package ch.brickinventoryapp.network.util

/**
 * The contract version this app is built against. The server states its own (X-Api-Version) in every
 * response, plus the lowest one it still works with (X-Api-Min-App). The number only goes up on a change that
 * breaks older counterparts.
 */
public const val APP_API_VERSION: Int = 4

/**
 * The oldest server contract this app still works with. Apart from [APP_API_VERSION]: from 3 on the app reads the
 * trash kinds in both spellings, so a server of version 2 still serves it fully (Web-App/docs/adr/0005-trash-kinds-english.md).
 */
public const val SERVER_API_MIN: Int = 2

public enum class VersionsHint { APP_TOO_OLD, SERVER_TOO_OLD }

/** Null means: it fits, or the server says nothing about it (an older version). */
internal fun versionsHint(
    serverApi: Int?,
    minApp: Int?,
    appApi: Int = APP_API_VERSION,
    serverMin: Int = SERVER_API_MIN,
): VersionsHint? = when {
    minApp != null && appApi < minApp -> VersionsHint.APP_TOO_OLD
    serverApi != null && serverApi < serverMin -> VersionsHint.SERVER_TOO_OLD
    else -> null
}
