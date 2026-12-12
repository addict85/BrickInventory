package ch.brickinventoryapp.data.session

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import ch.brickinventoryapp.data.account.AccountDataDeleter
import ch.brickinventoryapp.data.account.BindingReset
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.device.SessionEnd
import ch.brickinventoryapp.data.di.ImageClient
import ch.brickinventoryapp.data.local.PendingRedemptions
import ch.brickinventoryapp.data.util.cleanUpAccountFiles
import ch.brickinventoryapp.data.util.cleanUpConfidentialPdfs
import ch.brickinventoryapp.data.util.cleanUpInstructions
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionCleanup
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.security.StoreKey
import ch.brickinventoryapp.security.TokenEncryption
import coil3.ImageLoader
import coil3.annotation.ExperimentalCoilApi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import javax.inject.Inject

/**
 * Clears away everything that belongs to the account, API and image caches too: otherwise
 * the next user on the device would see foreign data. Here and not in the UI,
 * because it touches files, network caches and the store.
 */
@Suppress("LongParameterList") // Hilt fills the collaborators; each one is a step of this class, not a separate concern.
internal class DevicesCleanup @Inject constructor(
    @param:ApplicationContext private val ctx: Context,
    private val prefs: SessionEnd,
    private val accountData: AccountDataDeleter,
    private val passwordRequired: PasswordRequired,
    private val secondFactorRequired: SecondFactorRequired,
    @param:ImageClient private val imageHttpClient: OkHttpClient,
    private val preview: PreviewMemory,
    private val imageLoader: ImageLoader,
    private val crashes: CrashReports,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
    private val store: StoreKey,
    private val tokenVault: TokenEncryption,
    private val requestBinding: BindingReset,
    private val redemptions: PendingRedemptions,
) : SessionCleanup {
    @OptIn(ExperimentalCoilApi::class)
    override suspend fun cleanUp() {
        prefs.clearSession()
        passwordRequired.done()
        secondFactorRequired.done()
        accountData.deleteAccountData()
        withContext(io) {
            catchUnlessCancelled { cleanUpConfidentialPdfs(ctx.cacheDir) }
            catchUnlessCancelled { cleanUpInstructions(ctx.cacheDir) }
            catchUnlessCancelled { cleanUpAccountFiles(ctx.filesDir, ctx.getExternalFilesDir(null)) }
            catchUnlessCancelled { imageHttpClient.cache?.evictAll() }
            catchUnlessCancelled { preview.clearAll() }
            // A trace names screens and classes the account used; the next person on the device gets none of it.
            catchUnlessCancelled { crashes.delete() }
        }
        // Memory first, otherwise Coil writes to disk again on the next hit.
        catchUnlessCancelled {
            imageLoader.memoryCache?.clear()
            imageLoader.diskCache?.clear()
        }
        // Price alerts name sets and prices; the bar belongs to the signed-out account.
        catchUnlessCancelled { NotificationManagerCompat.from(ctx).cancelAll() }
        // Finally a new store key: remnants on the flash are no longer readable afterwards.
        withContext(io) { catchUnlessCancelled { store.renew() } }
        // The token key too: a copied ciphertext stays worthless, and the next sign-in creates the
        // key with today's screen lock. A waiting sign-out job still needs it to revoke its token.
        catchUnlessCancelled { if (!redemptions.pending()) tokenVault.forgetNow() }
        // The request key belongs to this access alone; the sign-out job revokes without it.
        catchUnlessCancelled { requestBinding.forget() }
    }
}
