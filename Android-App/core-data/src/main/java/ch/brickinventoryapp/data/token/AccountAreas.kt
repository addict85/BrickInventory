package ch.brickinventoryapp.data.token

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

/**
 * Which account a cached response belongs to: server and token. The token belongs to exactly one
 * account and changes on every sign-in — already when the interceptor reads it, not only after
 * the username. Apart from TokenStore, which hands over its mirrors and keeps the writes.
 */
internal class AccountAreas(
    private val serverNow: suspend () -> String,
    private val tokenNow: suspend () -> String,
    private val server: StateFlow<String?>,
    private val token: StateFlow<String?>,
    private val username: Flow<String>,
) {
    suspend fun now(): String? {
        val s = serverNow().trim().trimEnd('/')
        val t = tokenNow()
        if (s.isBlank() || t.isBlank()) return null
        val name = username.first()
        return "$s\n" + name.ifBlank { t }
    }

    /** From the same mirrors as [now]; null until the cold start has been read. */
    fun flow(): Flow<String?> =
        combine(server, token, username) { s, t, name -> Triple(s, t, name) }
            // Locked the account stays the same; only the token is out of memory.
            .filter { it.second != TokenStore.TOKEN_WIPED }
            .map { (s, t, name) ->
                val srv = s?.trim()?.trimEnd('/').orEmpty()
                if (srv.isBlank() || t.isNullOrBlank()) null else "$srv\n" + name.ifBlank { t }
            }.distinctUntilChanged()

    suspend fun cache(): String? {
        val s = serverNow().trim().trimEnd('/')
        val t = tokenNow()
        return if (s.isBlank() || t.isBlank()) null else "$s\n$t"
    }
}
