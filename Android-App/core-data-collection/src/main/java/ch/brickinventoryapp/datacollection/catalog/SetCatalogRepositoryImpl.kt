package ch.brickinventoryapp.datacollection.catalog

import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.dataapi.catalog.SetCatalogRepository
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.BarcodeView
import ch.brickinventoryapp.model.domain.PartView
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
internal class SetCatalogRepositoryImpl @Inject constructor(private val api: SetsApi) : SetCatalogRepository {
    override suspend fun getSetExists(setNumber: String) =
        safeCall { api.getSetExists(setNumber) }.mapData { r -> r.setNumber.takeIf { r.exists } }

    override suspend fun getSetDetail(setNumber: String) = safeCall { api.getSetDetail(setNumber) }.mapData { it.set?.asView() }

    override suspend fun getSetInfo(setNumber: String) = safeCall { api.getSetInfo(setNumber) }.mapData { it.name }

    override suspend fun getSetPartsList(setNumber: String) = safeCall { api.getSetPartsList(setNumber) }
        .promised({ it.success && it.error.isBlank() }, { it.error }) { r -> r.parts.map { it.asView() } }

    override suspend fun getSetMinifigsList(setNumber: String) = safeCall { api.getSetMinifigsList(setNumber) }
        .promised({ it.success && it.error.isBlank() }, { it.error }) { r -> r.figs.map { it.asView() } }

    override suspend fun getMinifigParts(figNumber: String) = safeCall { api.getMinifigParts(figNumber) }
        .promised({ it.success }) { r ->
            r.parts.map {
                PartView(
                    partNumber = it.partNumber,
                    blPartNumber = it.blPartNumber,
                    partName = it.partName,
                    colorId = it.colorId,
                    colorName = it.colorName,
                    colorHex = it.colorHex,
                    totalQuantity = it.quantity,
                    isSpare = it.isSpare
                )
            }
        }

    override suspend fun getBlColors() = safeCall { api.getBlColorMap() }.promised({ it.success }) { r ->
        r.map.mapNotNull { (rebrickable, brickLink) -> rebrickable.toIntOrNull()?.let { it to brickLink } }.toMap()
    }

    override suspend fun resolveBarcode(barcode: String) = safeCall { api.getBarcodeSet(barcode) }.mapData {
        BarcodeView(it.setNumber, it.name, it.year, it.pieces, it.theme, it.minifigs, it.imageUrl, it.imageLocal, it.uncertain)
    }
}
