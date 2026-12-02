package ch.brickinventoryapp.model.domain

/** Where a figure in the stock comes from; the server writes „set“ or „manual“. */
public enum class Origin(public val identifier: String) {
    SET("set"),
    MANUAL("manual"),
    ;

    public companion object {
        /** An unknown word counts as set: this way the card shows no purchases that do not exist. */
        public fun from(identifier: String?): Origin = entries.firstOrNull { it.identifier == identifier } ?: SET
    }
}
