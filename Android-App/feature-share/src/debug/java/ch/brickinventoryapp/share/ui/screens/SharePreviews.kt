package ch.brickinventoryapp.share.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharedFinances
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedValuedSet
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.share.ui.viewmodel.RedeemUiState
import ch.brickinventoryapp.share.ui.viewmodel.ShareActions
import ch.brickinventoryapp.share.ui.viewmodel.ShareContent
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.share.ui.viewmodel.ShareRow
import ch.brickinventoryapp.share.ui.viewmodel.ShareUiState
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetState
import ch.brickinventoryapp.ui.preview.PreviewFrame

// The guest screens in their main states; Roborazzi photographs every preview (build-logic, PreviewScreenshotConvention).

private val share = ReceivedShare(
    id = "s1",
    host = "brick.example",
    fingerprint = null,
    ownerName = "Anna",
    views = setOf(SharedView.SETS, SharedView.WANTED, SharedView.FINANCES),
    showPurchasePrices = true,
    expiresAt = "2027-03-12T10:00:00Z",
)

private val rows = (1..4).map { i ->
    ShareRow("7519$i-1", "Beispielset $i", "7519$i-1", listOf("202$i", "Star Wars"), quantity = i, condition = Condition.NEW)
}

private object NoActions : ShareActions {
    override fun select(view: SharedView) = Unit
    override fun search(text: String) = Unit
    override fun more() = Unit
    override fun retry() = Unit
    override fun refresh() = Unit
    override suspend fun image(address: String): ImageBitmap? = null
}

/** An amount in francs, as ten-thousandths. */
private fun chf(francs: Double) = Money((francs * 10_000).toLong())

private val base = ShareUiState(
    share = share,
    views = listOf(SharedView.SETS, SharedView.WANTED, SharedView.FINANCES),
    tab = SharedView.SETS,
)

@Composable
private fun Share(state: ShareUiState) = ShareScreen(state, NoActions, onRemove = {}, onBack = {})

@Preview(name = "share-sets", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Preview(name = "share-sets-fr", widthDp = 411, heightDp = 891, locale = "fr-rCH")
@Preview(name = "share-sets-it", widthDp = 411, heightDp = 891, locale = "it-rCH")
@Composable
private fun ShareSetsPreview() = PreviewFrame { Share(base.copy(content = ShareContent.Rows(rows, total = 9, page = 1))) }

@Preview(name = "share-finances", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ShareFinancesPreview() = PreviewFrame {
    val finances = SharedFinances(
        currency = CurrencyCode.CHF,
        marketValue = chf(1234.5),
        costBasis = chf(980.0),
        profit = chf(254.5),
        profitPercent = 26.0,
        sets = listOf(
            SharedValuedSet(
                setNumber = "75192-1",
                name = "Millennium Falcon",
                quantity = 1,
                condition = "N",
                marketPrice = chf(899.0),
                valueTotal = chf(899.0),
                purchasePrice = chf(749.0),
                purchaseTotal = chf(749.0),
                image = null,
            ),
        ),
    )
    Share(base.copy(tab = SharedView.FINANCES, content = ShareContent.Finances(finances)))
}

@Preview(name = "share-ended", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ShareEndedPreview() = PreviewFrame { Share(base.copy(problem = ShareProblem.Ended(expired = false))) }

@Preview(name = "share-offline", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ShareOfflinePreview() = PreviewFrame { Share(base.copy(content = ShareContent.Failure(ShareProblem.Offline))) }

@Preview(name = "share-redeem", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun RedeemPreview() = PreviewFrame { RedeemScreen(RedeemUiState("brick.example"), {}, {}, {}) }

@Preview(name = "share-redeem-code", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun RedeemCodePreview() = PreviewFrame {
    RedeemScreen(RedeemUiState("brick.example", codeSent = true, problem = ShareProblem.WrongCode), {}, {}, {})
}

@Preview(name = "share-received", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ReceivedPreview() = PreviewFrame {
    ReceivedScreen(listOf(share, share.copy(id = "s2", ownerName = "Beat", host = "nas.local:8443")), {}, {}, {})
}

@Preview(name = "share-received-empty", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun ReceivedEmptyPreview() = PreviewFrame { ReceivedScreen(emptyList(), {}, {}, {}) }

@Preview(name = "share-set", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SharedSetPreview() = PreviewFrame {
    val detail = SharedSetDetail(
        SharedSet("75192-1", "Millennium Falcon", 2017, "Star Wars", 7541, 1, "N", null),
        listOf(
            SharedInstruction(1, "Anleitung 75192-1 Heft 1", "https://www.lego.com/cdn/product-assets/75192_1.pdf", hasFile = true),
            SharedInstruction(2, null, "https://lego.brickinstructions.com/lego_instructions/set/75192/", hasFile = false),
        ),
    )
    SharedSetScreen(SharedSetState.Ready(detail), "75192-1", { null }, { it }, {}, {}, {})
}
