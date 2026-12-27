package ch.brickinventoryapp.dataapi.catalog

import ch.brickinventoryapp.model.domain.BarcodeView
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * Information about a set when adding and looking up: does it exist already, what
 * is in it, which set carries this barcode. None of it lies in the
 * store — they are questions to the server, not lists of the account.
 */
public interface SetCatalogRepository {
    /**
     * Is the set already in view? The number under which it stands, otherwise null; the
     * rule (normalization, household) lies with the server.
     */
    public suspend fun getSetExists(setNumber: String): Outcome<String?>

    public suspend fun getSetDetail(setNumber: String): Outcome<SetView?>

    /** Set name from the common catalog, also for foreign sets. */
    public suspend fun getSetInfo(setNumber: String): Outcome<String?>

    /**
     * The parts of a set from the catalog, one row per part and color. [Outcome.Failure.Refusal] when the server
     * answered without its source: then the empty list says nothing about the set. Likewise [getSetMinifigsList].
     */
    public suspend fun getSetPartsList(setNumber: String): Outcome<List<PartView>>

    public suspend fun getSetMinifigsList(setNumber: String): Outcome<List<FigureView>>

    /** The parts of one minifigure. */
    public suspend fun getMinifigParts(figNumber: String): Outcome<List<PartView>>

    /** BrickLink's number of a color, by Rebrickable's; for rows that do not name theirs. */
    public suspend fun getBlColors(): Outcome<Map<Int, Int>>

    public suspend fun resolveBarcode(barcode: String): Outcome<BarcodeView>
}
