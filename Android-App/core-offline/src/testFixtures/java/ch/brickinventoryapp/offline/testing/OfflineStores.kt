package ch.brickinventoryapp.offline.testing

import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.Json
import java.util.UUID

/** An OfflineStore as the tests build it; the app passes the injected Json (data/cache/AccountStore). */
fun testOfflineStore(
    stock: LocalInventory,
    outbox: Outbox,
    areaSource: suspend () -> String?,
    planner: OutboxPlanner = OutboxPlanner {},
    clock: () -> Long = System::currentTimeMillis,
    keySource: () -> String = { UUID.randomUUID().toString() },
    areaFlow: Flow<String?> = flow { emit(areaSource()) },
    log: (String) -> Unit = {},
    json: Json = BrickJson,
    // Decodes where the list is emitted: the test's own dispatcher keeps the order, no real thread races it.
    background: CoroutineDispatcher = Dispatchers.Unconfined,
): OfflineStore = OfflineStore(stock, outbox, areaSource, planner, clock, keySource, areaFlow, log, json, background)
