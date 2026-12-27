package ch.brickinventoryapp.data.session

/**
 * Work that runs on for the account outside the screens (PDF export, import watch). Here as an interface: the
 * workers are in core-data-sync, which builds on this module.
 */
public fun interface SessionWork {
    /** Ends it and returns only when nothing more of it reaches the disk or the notifications. */
    public suspend fun stop()
}
