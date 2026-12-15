package ch.brickinventoryapp.share.ui

import kotlinx.serialization.Serializable

/** The guest destinations; none needs an account or a configured server. */
@Serializable
public sealed interface ShareTarget {
    /** A share link, by its id in [ShareLinks]: ask for the mailed code and confirm it. */
    @Serializable public data class Redeem(val linkId: String) : ShareTarget

    /** „Shared with me“: every confirmed share of this device. */
    @Serializable public data object Received : ShareTarget

    /** One share's views. */
    @Serializable public data class View(val id: String) : ShareTarget

    /** One set of a share, with its instructions. */
    @Serializable public data class SetDetail(val id: String, val setNumber: String) : ShareTarget

    /** A part ([colorId] set) or a minifigure ([colorId] null) of a share, and the sets that hold it. */
    @Serializable public data class ComponentDetail(val id: String, val number: String, val colorId: Int? = null) : ShareTarget

    /** One set of the wishlist; [condition] is the wire letter, the entry the guest tapped. */
    @Serializable public data class WantedDetail(val id: String, val setNumber: String, val condition: String) : ShareTarget
}
