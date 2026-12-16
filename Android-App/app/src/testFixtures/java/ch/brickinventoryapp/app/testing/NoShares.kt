package ch.brickinventoryapp.app.testing

import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** A device that holds no received share and whose share servers are never asked. */
object NoShares : ShareRepository {
    override val shares: StateFlow<List<ReceivedShare>> = MutableStateFlow(emptyList())
    override suspend fun find(host: String, token: String): String? = null
    override suspend fun requestCode(host: String, fingerprint: String?, token: String) = error("no code without a tap")
    override suspend fun confirm(host: String, fingerprint: String?, token: String, code: String) = error("not asked")
    override suspend fun info(id: String) = error("not asked")
    override suspend fun remove(id: String) = error("not asked")
}
