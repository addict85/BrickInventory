package ch.brickinventoryapp.dataapi.session

/** How the server learned of a sign-out: at once, later from the queue, or not at all. */
enum class LogoutPath { IMMEDIATE, CAUGHT_UP, WITHOUT_JOB }

/**
 * Revoking the token at the server before the device cleans up. An interface so that the
 * order of signing out (core-state) does not depend on the queue that retries it.
 */
fun interface ServerLogout {
    suspend fun atServer(): LogoutPath
}
