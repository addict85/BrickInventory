package ch.brickinventoryapp.data.session

import android.content.Context
import androidx.core.app.NotificationManagerCompat
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.di.ImageClient
import ch.brickinventoryapp.data.util.PartListGrants
import ch.brickinventoryapp.data.util.cleanUpAccountFiles
import ch.brickinventoryapp.data.util.cleanUpConfidentialPdfs
import ch.brickinventoryapp.data.util.cleanUpInstructions
import ch.brickinventoryapp.dataapi.session.GuestShareCleanup
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionCleanup
import ch.brickinventoryapp.dataremote.account.AccountDataDeleter
import ch.brickinventoryapp.dataremote.account.BindingReset
import ch.brickinventoryapp.dataremote.device.SessionEnd
import ch.brickinventoryapp.dataremote.redemption.PendingRedemptions
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.offline.OfflineStore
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
 * The place of a step in the sign-out cleanup. The session ends first, so nothing new is fetched for
 * the old account while its data goes; the keys go last, since the steps before still open their stores
 * with them (offline store, preview names), and after the renewal whatever is left stays unreadable.
 */
internal enum class CleanupOrder {
    SESSION, BACKGROUND_WORK, GUEST_SHARES, ACCOUNT_DATA, FILES, IMAGE_CACHES, CRASH_REPORTS, NOTIFICATIONS, STORE_KEY, TOKEN_KEY,
    REQUEST_KEY
}

/** One part of what belongs to the account; Hilt collects them into [DevicesCleanup] (LocalModule, @IntoSet). */
internal interface CleanupStep {
    val order: CleanupOrder

    /** [guestShares] matters only to [GuestSharesStep]; every step gets it, so the order stays one list. */
    suspend fun run(guestShares: GuestShares)
}

/**
 * Clears away everything that belongs to the account, API and image caches too: otherwise the next user on
 * the device would see foreign data. Each [CleanupOrder] exactly once: a step missing from the graph would
 * otherwise leave its data behind without anyone noticing, so the graph refuses to build.
 */
internal class DevicesCleanup @Inject constructor(
    steps: Set<@JvmSuppressWildcards CleanupStep>,
    private val open: OpenCleanup,
) : SessionCleanup {
    private val ordered = steps.sortedBy { it.order }

    init {
        val found = ordered.map { it.order }
        require(found == CleanupOrder.entries) { "cleanup steps $found, expected each of ${CleanupOrder.entries} once" }
    }

    override suspend fun cleanUp(guestShares: GuestShares) {
        for (step in ordered) {
            step.run(guestShares)
            // From here on nobody is signed in any more: a process that ends now must take up the rest (finishOpen).
            if (step.order == CleanupOrder.SESSION) open.begin(guestShares)
        }
        open.done()
    }

    /** One attempt: the mark goes even if a step fails, so that no later start clears the next account's data. */
    override suspend fun finishOpen() {
        val guestShares = open.left() ?: return
        try {
            for (step in ordered) if (step.order != CleanupOrder.SESSION) step.run(guestShares)
        } finally {
            open.done()
        }
    }
}

/** Token, origin and username, and the open sign-in demands; a failure here stops the cleanup, the account would stay signed in. */
internal class SessionEndStep @Inject constructor(
    private val prefs: SessionEnd,
    private val passwordRequired: PasswordRequired,
    private val secondFactorRequired: SecondFactorRequired,
) : CleanupStep {
    override val order = CleanupOrder.SESSION

    override suspend fun run(guestShares: GuestShares) {
        prefs.clearSession()
        passwordRequired.done()
        secondFactorRequired.done()
    }
}

/** Before anything is cleared: an export still running would put the old account's parts list back afterwards. */
internal class BackgroundWorkStep @Inject constructor(private val work: SessionWork) : CleanupStep {
    override val order = CleanupOrder.BACKGROUND_WORK

    override suspend fun run(guestShares: GuestShares) {
        catchUnlessCancelled { work.stop() }
    }
}

/**
 * Shares received as a guest are no part of the account and open without one: they go only when the person asks
 * or the account is deleted. Their servers are told beside the cleanup, never waited for.
 */
internal class GuestSharesStep @Inject constructor(private val shares: GuestShareCleanup) : CleanupStep {
    override val order = CleanupOrder.GUEST_SHARES

    override suspend fun run(guestShares: GuestShares) {
        if (guestShares == GuestShares.REMOVE) catchUnlessCancelled { shares.removeAll() }
    }
}

internal class AccountDataStep @Inject constructor(private val accountData: AccountDataDeleter) : CleanupStep {
    override val order = CleanupOrder.ACCOUNT_DATA

    override suspend fun run(guestShares: GuestShares) = accountData.deleteAccountData()
}

/** Voucher PDFs, manuals and the account's files (part lists); each on its own, one failure stops none. */
internal class AccountFilesStep @Inject constructor(
    @param:ApplicationContext private val ctx: Context,
    private val partListGrants: PartListGrants,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : CleanupStep {
    override val order = CleanupOrder.FILES

    override suspend fun run(guestShares: GuestShares) = withContext(io) {
        catchUnlessCancelled { cleanUpConfidentialPdfs(ctx.cacheDir) }
        catchUnlessCancelled { cleanUpInstructions(ctx.cacheDir) }
        catchUnlessCancelled { cleanUpAccountFiles(ctx.filesDir, ctx.getExternalFilesDir(null)) }
        catchUnlessCancelled { partListGrants.revoke() }
        Unit
    }
}

/** The images show which sets someone owns: HTTP cache, preview store and Coil's caches. */
internal class ImageCachesStep @Inject constructor(
    @param:ImageClient private val imageHttpClient: OkHttpClient,
    private val preview: PreviewMemory,
    private val imageLoader: ImageLoader,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : CleanupStep {
    override val order = CleanupOrder.IMAGE_CACHES

    @OptIn(ExperimentalCoilApi::class)
    override suspend fun run(guestShares: GuestShares) {
        withContext(io) {
            catchUnlessCancelled { imageHttpClient.cache?.evictAll() }
            catchUnlessCancelled { preview.clearAll() }
        }
        // Memory first, otherwise Coil writes to disk again on the next hit.
        catchUnlessCancelled {
            imageLoader.memoryCache?.clear()
            imageLoader.diskCache?.clear()
        }
    }
}

/** A trace names screens and classes the account used; the next person on the device gets none of it. */
internal class CrashReportsStep @Inject constructor(
    private val crashes: CrashReports,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : CleanupStep {
    override val order = CleanupOrder.CRASH_REPORTS

    override suspend fun run(guestShares: GuestShares) {
        withContext(io) { catchUnlessCancelled { crashes.delete() } }
    }
}

/** Price alerts name sets and prices; the bar belongs to the signed-out account. */
internal class NotificationsStep @Inject constructor(@param:ApplicationContext private val ctx: Context) : CleanupStep {
    override val order = CleanupOrder.NOTIFICATIONS

    override suspend fun run(guestShares: GuestShares) {
        catchUnlessCancelled { NotificationManagerCompat.from(ctx).cancelAll() }
    }
}

/**
 * A new store key: remnants on the flash are no longer readable afterwards. Unsent edits kept for the account's next
 * sign-in lie under the old one, so it stays until they are gone.
 */
internal class StoreKeyStep @Inject constructor(
    private val store: StoreKey,
    private val edits: OfflineStore,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
) : CleanupStep {
    override val order = CleanupOrder.STORE_KEY

    override suspend fun run(guestShares: GuestShares) {
        withContext(io) { catchUnlessCancelled { if (!edits.held.anyLeft()) store.renew() } }
    }
}

/**
 * The token key too: a copied ciphertext stays worthless, and the next sign-in creates the key with today's
 * screen lock. A waiting sign-out job still needs it to revoke its token.
 */
internal class TokenKeyStep @Inject constructor(
    private val tokenVault: TokenEncryption,
    private val redemptions: PendingRedemptions,
) : CleanupStep {
    override val order = CleanupOrder.TOKEN_KEY

    override suspend fun run(guestShares: GuestShares) {
        catchUnlessCancelled { if (!redemptions.pending()) tokenVault.forgetNow() }
    }
}

/** The request key belongs to this access alone; the sign-out job revokes without it. */
internal class RequestKeyStep @Inject constructor(private val requestBinding: BindingReset) : CleanupStep {
    override val order = CleanupOrder.REQUEST_KEY

    override suspend fun run(guestShares: GuestShares) {
        catchUnlessCancelled { requestBinding.forget() }
    }
}
