package ch.brickinventoryapp.uistate

/**
 * What the scaffold of a destination tells its lists about the outbox: how many changes wait and how to list
 * them. A list's offline hint names them itself and reports through [hintShown] that it stands, so the
 * scaffold's own bar steps back; two banners stacked contradicted each other („sendet“ over „offline“).
 */
public class OutboxNotice(
    public val pending: Int = 0,
    public val onShow: (() -> Unit)? = null,
    private val onHint: (delta: Int) -> Unit = {},
) {
    /** An offline hint appeared ([shown]) or left; the scaffold counts them. */
    public fun hintShown(shown: Boolean): Unit = onHint(if (shown) 1 else -1)

    public companion object {
        /** Outside a scaffold: nothing waits that a list would name, nothing to open. */
        public val None: OutboxNotice = OutboxNotice()
    }
}
