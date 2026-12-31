package ch.brickinventoryapp.model.domain

/** Whose market prices the server shows. Both services ask to be named with a link wherever their data appears. */
public enum class PriceService(public val identifier: String, public val label: String, public val url: String) {
    BRICKLINK("bricklink", "BrickLink", "https://www.bricklink.com"),
    BRICKOWL("brickowl", "Brick Owl", "https://www.brickowl.com"),
    ;

    public companion object {
        /** A server that names none knows BrickLink only; a service this app does not know stays unnamed. */
        public fun from(identifier: String): PriceService? =
            if (identifier.isBlank()) BRICKLINK else named(identifier)

        /** Whose prices from before a switch are still in the history; none for a server that names none. */
        public fun older(identifier: String): PriceService? = named(identifier)

        private fun named(identifier: String) = entries.find { it.identifier == identifier }
    }
}
