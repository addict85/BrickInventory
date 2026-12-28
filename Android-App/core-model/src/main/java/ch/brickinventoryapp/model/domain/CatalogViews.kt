package ch.brickinventoryapp.model.domain

// Der Katalog aller Sets.

public data class CatalogSetView(
    val setNumber: String,
    val name: String? = null,
    val year: Int? = null,
    val themeId: Int? = null,
    val themeName: String? = null,
    val numParts: Int? = null,
    val imageUrl: String? = null,
    val imageLocal: String? = null,
    val owned: Boolean = false,
    val ownedQuantity: Int = 0,
)

public data class CatalogDetailView(
    val setNumber: String,
    val name: String? = null,
    val year: Int? = null,
    val themeId: Int? = null,
    val themeName: String? = null,
    val numParts: Int? = null,
    val imageUrl: String? = null,
    val imageLocal: String? = null,
    val minifigs: Int = 0,
    val owned: Boolean = false,
    val ownedQuantity: Int = 0,
    val bricklink: BrickLinkView? = null,
    val priceComparisonUrl: String? = null,
)

public data class YearCountView(
    val year: Int? = null,
    val n: Int = 0,
)

/** Themes and year range for the catalog's filters. */
public data class CatalogMetaView(val themes: List<CatalogThemeView>, val yearMin: Int?, val yearMax: Int?)

/** A page of the catalog; [total] counts all hits of the filter. */
public data class CatalogPageView(val sets: List<CatalogSetView>, val total: Int)

/** What a barcode resulted in; [setNumber] empty means not found, [uncertain] a guessed match. */
public data class BarcodeView(
    val setNumber: String,
    val name: String? = null,
    val year: Int? = null,
    val pieces: Int? = null,
    val theme: String? = null,
    val minifigs: Int? = null,
    val imageUrl: String? = null,
    val imageLocal: String? = null,
    val uncertain: Boolean = false,
)

public data class CatalogThemeView(
    val id: Int,
    val name: String,
    val setCount: Int = 0,
)
