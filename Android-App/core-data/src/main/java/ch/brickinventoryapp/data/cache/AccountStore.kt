package ch.brickinventoryapp.data.cache

import ch.brickinventoryapp.dataremote.token.CacheOwner
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.resources.log.AppLog
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/**
 * The offline store under the signed-in account's hashed area, opened in the application scope: asked now
 * for writing, as a StateFlow for observing, so a switch of account never writes into the previous one's
 * area. [cleanUp] runs once in the background, for what the store replaced.
 */
internal fun CoroutineScope.openAccountStore(
    stock: LocalInventory,
    outbox: Outbox,
    owner: CacheOwner,
    planner: OutboxPlanner,
    json: Json,
    background: CoroutineDispatcher,
    cleanUp: () -> Unit,
): OfflineStore {
    // The application scope already runs on io (CoroutinesModule).
    launch { catchUnlessCancelled { cleanUp() } }
    return OfflineStore(
        stock,
        outbox,
        areaSource = { owner.accountArea()?.let(::areaName) },
        planner = planner,
        areaFlow = owner.accountAreaFlow().map { it?.let(::areaName) }.stateIn(this, SharingStarted.Eagerly, null),
        log = { AppLog.warning("Store", it) },
        json = json,
        background = background,
    )
}
