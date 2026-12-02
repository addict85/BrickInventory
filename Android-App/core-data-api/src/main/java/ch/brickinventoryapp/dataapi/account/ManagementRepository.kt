package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.BricksetEntryView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.model.domain.LogRowView
import ch.brickinventoryapp.model.domain.StartStateView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The management of the server (admins only), in views: import, log, global defaults and
 * data maintenance here, jobs and caches through the narrower interfaces it joins. The wire
 * format stays behind the implementation (ManagementRepositoryImpl). Actions without a usable
 * response deliver Unit; a `success: false` of the server comes as [Outcome.Failure.Refusal].
 */
public interface ManagementRepository : BackgroundJobsRepository, ServerCacheRepository {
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
