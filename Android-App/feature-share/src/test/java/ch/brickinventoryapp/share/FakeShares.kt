package ch.brickinventoryapp.share

import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedFinances
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedMinifig
import ch.brickinventoryapp.dataapi.share.SharedPart
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataapi.share.SharedWanted
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** A share server in memory: each answer is a field a test sets; [calls] records what the screens asked. */
internal class FakeShares : ShareRepository, SharedContent {
    val share = ReceivedShare(
        "s1",
        "brick.example",
        null,
        "Anna",
        setOf(SharedView.SETS, SharedView.FINANCES),
        true,
        "2027-03-12T10:00:00Z",
    )
    private val stored = MutableStateFlow(listOf(share))
    override val shares: StateFlow<List<ReceivedShare>> = stored

    val calls = mutableListOf<String>()
    var info: ShareResult<ReceivedShare> = ShareResult.Ok(share)
    var sets: ShareResult<SharePage<SharedSet>> =
        ShareResult.Ok(SharePage(listOf(SharedSet("75001-1", "Geteiltes Set", 2020, "Probe", 50, 1, "N", null)), 1))

    /** The answer for pages after the first; null answers every page with [sets]. */
    var laterSets: ShareResult<SharePage<SharedSet>>? = null

    var finances: ShareResult<SharedFinances> = ShareResult.Ok(finances(costBasis = null))
    var set: ShareResult<SharedSetDetail> = ShareResult.Ok(
        SharedSetDetail(
            SharedSet("75001-1", "Geteiltes Set", 2020, "Probe", 50, 1, "N", null),
            listOf(
                SharedInstruction(7, "Heft 1", "https://example.org/a.pdf", hasFile = true),
                SharedInstruction(8, "Heft 2", "https://example.org/b", hasFile = false),
                // The owner's own one, with the same id as a catalog one: only `manual` tells them apart.
                SharedInstruction(7, "Eigenes Heft", "/api/v2/share/sets/75001-1/uploads/7", hasFile = true, manual = true),
            ),
        ),
    )
    var requestCode: ShareResult<Unit> = ShareResult.Ok(Unit)
    var confirm: ShareResult<ReceivedShare> = ShareResult.Ok(share)

    override suspend fun find(host: String, token: String): String? = null
    override suspend fun requestCode(host: String, fingerprint: String?, token: String) = requestCode.also { calls += "open" }
    override suspend fun confirm(
        host: String,
        fingerprint: String?,
        token: String,
        code: String
    ) = confirm.also { calls += "confirm $code" }
    override suspend fun info(id: String) = info.also { calls += "info" }
    override suspend fun remove(id: String) {
        calls += "remove $id"
        stored.value = stored.value.filterNot { it.id == id }
    }
    override suspend fun sets(id: String, search: String, page: Int) =
        (laterSets?.takeIf { page > 1 } ?: sets).also { calls += "sets $page" }
    override suspend fun parts(id: String, search: String, page: Int): ShareResult<SharePage<SharedPart>> = ShareResult.ViewNotAllowed
    override suspend fun minifigs(id: String, search: String, page: Int): ShareResult<SharePage<SharedMinifig>> = ShareResult.ViewNotAllowed
    override suspend fun wanted(id: String, search: String, page: Int): ShareResult<SharePage<SharedWanted>> = ShareResult.ViewNotAllowed
    override suspend fun finances(id: String) = finances.also { calls += "finances" }
    override suspend fun set(id: String, setNumber: String) = set.also { calls += "set $id $setNumber" }
    override suspend fun instructionPdf(pdf: SharedPdf, progress: (Long, Long) -> Unit): ByteArray = error("the viewer loads it")
    override suspend fun image(id: String, address: String): ByteArray? = null

    companion object {
        fun finances(costBasis: Money?) = SharedFinances(CurrencyCode.CHF, Money(1_000_000), costBasis, null, null, emptyList())
    }
}
