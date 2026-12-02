package ch.brickinventoryapp.dataapi.session

/** How the server learned of a sign-out: at once, later from the queue, or not at all. */
public enum class LogoutPath { IMMEDIATE, CAUGHT_UP, WITHOUT_JOB }

/**
 * Revoking the token at the server before the device cleans up. An interface so that the
 * order of signing out (core-state) does not depend on the queue that retries it.
 */
public fun interface ServerLogout {
    public suspend fun atServer(): LogoutPath
}
