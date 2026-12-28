package ch.brickinventoryapp.datasync.services.service

import android.content.Context
import ch.brickinventoryapp.data.session.SessionWork
import ch.brickinventoryapp.dataremote.di.Scopes
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.withContext
import javax.inject.Inject

/** Export and import watch of the signed-out account; not the revocation of its token, which has to go on. */
internal class SessionWorkers @Inject constructor(
    private val export: PdfExportManager,
    @param:ApplicationContext private val context: Context,
    private val scopes: Scopes,
) : SessionWork {
    override suspend fun stop() {
        catchUnlessCancelled { withContext(scopes.io) { CsvImportWorker.cancel(context) } }
        export.stop()
    }
}
