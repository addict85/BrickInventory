package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.BricksetEntryView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.model.domain.LogRowView
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.model.outcome.Outcome
import java.io.OutputStream

/** Saving the whole collection: the same ZIP as the web's download. */
public interface CollectionExport {
    /**
     * The whole own collection as the web's ZIP, streamed into what [open] gives; how many bytes. [open] runs
     * only once the server answered, so a refusal leaves no empty file; null from it: not writable.
     */
    public suspend fun exportData(open: () -> OutputStream?): Outcome<Long>
}

/**
 * Server management (admins only) in views; jobs and caches through the narrower interfaces it joins. The wire format
 * stays in ManagementRepositoryImpl; a `success: false` comes as [Outcome.Failure.Refusal].
 */
public interface ManagementRepository : BackgroundJobsRepository, ServerCacheRepository, CollectionExport {
    public suspend fun importCsv(kind: CsvImportKind, fileName: String, content: ByteArray): Outcome<CsvResultView>

    public suspend fun getLog(minutes: Int): Outcome<List<LogRowView>>

    public suspend fun queueCatalogImages(): Outcome<Unit>

    public suspend fun setAppTheme(theme: Design): Outcome<Unit>

    public suspend fun getStartupStatus(): Outcome<StartStateView>

    public suspend fun getBricksetQueue(): Outcome<List<BricksetEntryView>>

    public suspend fun retryBricksetEntry(setNumber: String): Outcome<Unit>

    public suspend fun deleteBricksetEntry(setNumber: String): Outcome<Unit>

    public suspend fun redownloadMissingImages(): Outcome<Unit>

    public suspend fun setDefaultCondition(condition: Condition): Outcome<Unit>
}
