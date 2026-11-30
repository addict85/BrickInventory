package ch.brickinventoryapp.dataapi.session

/** What stays on the device at sign-out: token, obligations, lists, files and image cache. */
fun interface SessionCleanup {
    suspend fun cleanUp()
}
