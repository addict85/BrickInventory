package ch.brickinventoryapp.dataapi.device

/**
 * Fetching preview images ahead of use. Which ones the state layer decides, because only it
 * knows the account filter; network, throttling and the store limit stay in the data layer.
 */
public interface PreviewWarming {
    /** Network and space allow a pass; asked before collecting so that a full store costs no list fetches. */
    public suspend fun mayStart(): Boolean

    /** Fetch [addresses] until the limit is reached, silently. */
    public suspend fun prewarm(addresses: List<String>)

    public companion object {
        /** Start only after this time: at start sign-in and the first wall of tiles compete for the line. */
        public const val RAMP_UP_MS: Long = 5_000L
    }
}
