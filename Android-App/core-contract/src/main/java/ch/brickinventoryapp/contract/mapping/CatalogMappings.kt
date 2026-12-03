package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.CatalogSetDetail
import ch.brickinventoryapp.contract.CatalogSetItem
import ch.brickinventoryapp.contract.CatalogTheme
import ch.brickinventoryapp.contract.YearCount
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.model.domain.CatalogThemeView
import ch.brickinventoryapp.model.domain.YearCountView

public fun CatalogSetItem.asView(): CatalogSetView = CatalogSetView(
    setNumber = setNumber,
    name = name,
    year = year,
    themeId = themeId,
    themeName = themeName,
    numParts = numParts,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    owned = owned,
    ownedQuantity = ownedQuantity,
)

public fun CatalogSetDetail.asView(): CatalogDetailView = CatalogDetailView(
    setNumber = setNumber,
    name = name,
    year = year,
    themeId = themeId,
    themeName = themeName,
    numParts = numParts,
    imageUrl = imageUrl,
    imageLocal = imageLocal,
    minifigs = minifigs,
    owned = owned,
    ownedQuantity = ownedQuantity,
    bricklink = bricklink?.asView(),
    priceComparisonUrl = priceComparisonUrl,
)

public fun YearCount.asView(): YearCountView = YearCountView(
    year = year,
    n = n,
)

public fun CatalogTheme.asView(): CatalogThemeView = CatalogThemeView(
    id = id,
    name = name,
    setCount = setCount,
)
