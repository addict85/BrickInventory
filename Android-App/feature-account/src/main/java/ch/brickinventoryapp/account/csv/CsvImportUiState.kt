package ch.brickinventoryapp.account.csv

import ch.brickinventoryapp.uistate.Operation

/**
 * CSV import progress — its own flow, because it changes every 1.5 s during an import;
 * that way only the banner redraws.
 */
public data class CsvImportUiState(
    /** The import on the server; [err] counts its errors. */
    public val importRun: Operation = Operation.Done,
    public val done: Int = 0,
    public val total: Int = 0,
    public val current: String? = null,
    public val ok: Int = 0,
    public val warn: Int = 0,
    public val err: Int = 0,
)
