package ch.brickinventoryapp.share.ui.viewmodel

import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.UsageView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow

// The answers of one detail, apart from where it is shown: a page of its own on the phone, the pane next to the
// list on a wide window, as in the owner's app. A refusal here stands for this detail only.

private val QUIET = PagerEvents(whole = {}, hidden = {})

/** One set of a share: the set with its instructions, its price history and its purchases, three answers. */
public class SetDetailLoads internal constructor(
    scope: CoroutineScope,
    content: SharedContent,
    public val id: String,
    public val setNumber: String
) {
    private val detailLoad = GuestSingle(scope, QUIET) { content.set(id, setNumber) }
    private val historyLoad = GuestSingle(scope, QUIET) { content.setPriceHistory(id, setNumber) }
    private val purchasesLoad = GuestSingle(scope, QUIET) { content.setPurchases(id, setNumber) }

    internal val detail: StateFlow<Loaded<SharedSetDetail>> = detailLoad.state
    internal val history: StateFlow<Loaded<PriceHistoryView>> = historyLoad.state
    internal val purchases: StateFlow<Loaded<List<PurchaseView>>> = purchasesLoad.state

    init {
        retry()
    }

    public fun retry() {
        detailLoad.reload()
        historyLoad.reload()
        purchasesLoad.reload()
    }

    /** What the viewer loads for [instruction]: this share's PDF, with the guest session. */
    public fun pdf(instruction: SharedInstruction): SharedPdf = SharedPdf(id, setNumber, instruction.id, instruction.manual)
}

/** A part ([colorId] set) or a minifigure ([colorId] null) and the owner's sets that hold it. */
public class ComponentLoads internal constructor(
    scope: CoroutineScope,
    content: SharedContent,
    id: String,
    public val number: String,
    public val colorId: Int?
) {
    private val load = GuestSingle(scope, QUIET) {
        if (colorId == null) content.minifig(id, number) else content.part(id, number, colorId)
    }
    internal val usage: StateFlow<Loaded<UsageView>> = load.state

    init {
        load.reload()
    }

    public fun retry(): Unit = load.reload()
}

/** One set of the owner's wishlist with its entries, price history and the catalog's facts. */
public class WantedLoads internal constructor(
    scope: CoroutineScope,
    content: SharedContent,
    public val id: String,
    public val setNumber: String
) {
    private val load = GuestSingle(scope, QUIET) { content.wantedItem(id, setNumber) }
    internal val detail: StateFlow<Loaded<SharedWantedDetail>> = load.state

    init {
        load.reload()
    }

    public fun retry(): Unit = load.reload()
}
