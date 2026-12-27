package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedPartsFacts
import ch.brickinventoryapp.dataapi.share.SharedPartsQuery
import ch.brickinventoryapp.dataapi.share.SharedPieces
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FilterColorView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.UsageView

/** The guest's parts and minifigures of a share, with the sheets that filter them. */
internal class SharedPiecesReader(private val reads: ShareReads) : SharedPieces {
    override suspend fun parts(id: String, query: SharedPartsQuery, page: Int): ShareResult<SharePage<PartView>> = reads.read(id) { auth ->
        val spare = when (query.spare) {
            SparePartChoice.ALL -> null
            SparePartChoice.WITHOUT -> "0"
            SparePartChoice.ONLY -> "1"
        }
        ask {
            getShareParts(
                auth, query.search.orNull(), query.search.inEnglish(), query.color.orNull(), query.category.orNull(), spare, query.order,
                query.excludeManual.toggle(), query.withSets.toggle(), page, PAGE_ROWS,
            )
        }.then { r -> SharePage(r.parts.map { it.asView() }, r.total) }
    }

    override suspend fun partsFacts(id: String): ShareResult<SharedPartsFacts> = reads.read(id) { auth ->
        // Three small answers for one sheet: the first refusal stands for all of them.
        val stats = ask { getSharePartsStats(auth) }
        if (stats !is ShareResult.Ok) return@read stats.failure()
        val colors = ask { getSharePartColors(auth) }
        if (colors !is ShareResult.Ok) return@read colors.failure()
        ask { getSharePartCategories(auth) }.then { c ->
            SharedPartsFacts(
                stats.value.stats.asView(),
                colors.value.colors.map { FilterColorView(it.colorName, it.colorHex, it.uniqueParts, it.totalQuantity) },
                c.categories.map { CategoryView(it.categoryName, it.label, it.uniqueParts, it.totalQuantity) },
            )
        }
    }

    override suspend fun manualParts(id: String, search: String, page: Int): ShareResult<SharePage<ManualPartView>> =
        reads.read(id) { auth ->
            ask { getShareManualParts(auth, search.orNull(), search.inEnglish(), page, PAGE_ROWS) }.then { r ->
                SharePage(r.parts.mapIndexed { i, p -> p.asView().copy(id = rowId(page, i)) }, r.total)
            }
        }

    override suspend fun part(id: String, partNumber: String, colorId: Int): ShareResult<UsageView> = reads.read(id) { auth ->
        ask { getSharePart(auth, partNumber, colorId) }.then { it.asView() }
    }

    override suspend fun minifigs(id: String, search: String, source: Origin?, page: Int): ShareResult<SharePage<FigureView>> =
        reads.read(id) { auth ->
            ask { getShareMinifigs(auth, search.orNull(), source?.identifier, page, PAGE_ROWS) }.then { r ->
                SharePage(r.figs.map { it.asView() }, r.total)
            }
        }

    override suspend fun minifigStats(id: String): ShareResult<MinifigsMetricsView> = reads.read(id) { auth ->
        ask { getShareMinifigStats(auth) }.then { MinifigsMetricsView(it.stats.types, it.stats.totalQuantity, it.stats.manual) }
    }

    override suspend fun manualMinifigs(id: String, search: String, page: Int): ShareResult<SharePage<ManualMinifigView>> =
        reads.read(id) { auth ->
            ask { getShareManualMinifigs(auth, search.orNull(), page, PAGE_ROWS) }.then { r ->
                SharePage(r.figs.mapIndexed { i, f -> f.asView().copy(id = rowId(page, i)) }, r.total)
            }
        }

    override suspend fun minifig(id: String, figNumber: String): ShareResult<UsageView> = reads.read(id) { auth ->
        ask { getShareMinifig(auth, figNumber) }.then { it.asView() }
    }
}
