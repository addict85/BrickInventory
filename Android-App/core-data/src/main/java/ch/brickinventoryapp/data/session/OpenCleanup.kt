package ch.brickinventoryapp.data.session

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import javax.inject.Inject

/**
 * Remembers on the device that a sign-out's cleanup has begun and not ended. The token is gone by then, so without
 * the mark the account's data would stay until someone signed out again. It names no account, only the choice about
 * received shares.
 */
internal class OpenCleanup @Inject constructor(
    @ApplicationContext ctx: Context,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) {
    private val prefs: SharedPreferences by lazy { ctx.getSharedPreferences("session_cleanup", Context.MODE_PRIVATE) }

    // commit, not apply: the mark must be on the disk before the next step runs, and gone for good after the last.
    suspend fun begin(guestShares: GuestShares): Unit = withContext(io) { prefs.edit(commit = true) { putString(OPEN, guestShares.name) } }

    suspend fun done(): Unit = withContext(io) { prefs.edit(commit = true) { remove(OPEN) } }

    /** What the open cleanup does with received shares; null if none is open. */
    suspend fun left(): GuestShares? = withContext(io) { prefs.getString(OPEN, null) }
        ?.let { name -> GuestShares.entries.firstOrNull { it.name == name } ?: GuestShares.KEEP }

    private companion object {
        const val OPEN = "open"
    }
}
