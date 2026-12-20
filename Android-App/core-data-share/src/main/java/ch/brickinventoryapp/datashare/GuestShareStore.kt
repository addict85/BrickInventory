package ch.brickinventoryapp.datashare

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.GuestVault
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.VaultFinding
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton

/**
 * One confirmed share: the guest credential and what labels it in the list. [linkHash] (SHA-256 of the share token)
 * finds the same share again when it is confirmed anew; the token itself is not kept. [keyId] names the share's
 * device key (GuestKeys); null for a share confirmed by an older app, whose requests go out unsigned.
 */
@Serializable
internal data class GuestRecord(
    val id: String,
    val host: String,
    val fingerprint: String? = null,
    val linkHash: String,
    val guestToken: String,
    val ownerName: String,
    val views: List<String>,
    val showPurchasePrices: Boolean,
    val expiresAt: String,
    val keyId: String? = null,
)

/**
 * The guest credentials, as one ciphertext under the guest vault: the token never reaches the preferences in
 * plaintext, and neither do the owners' names. Read on first use and kept in memory; a locked vault reads nothing
 * and refuses to write, so a locked moment cannot overwrite the list with an empty one.
 */
@Singleton
internal class GuestShareStore(
    private val prefs: Lazy<SharedPreferences>,
    private val vault: TokenEncryption,
    private val json: Json,
) {
    @Inject constructor(
        @ApplicationContext ctx: Context,
        @GuestVault vault: TokenEncryption,
        json: Json,
        lockWipe: LockWipe,
    ) : this(lazy { ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE) }, vault, json) {
        lockWipe.register(wipe = ::forgetInMemory)
    }

    private val store by prefs
    private val records = MutableStateFlow<List<GuestRecord>?>(null)
    private var hosts: Set<String>? = null

    /** Empty until [load] has read the disk. */
    val all: StateFlow<List<GuestRecord>?> = records.asStateFlow()

    /** Reads the ciphertext once; blocking (preferences and Keystore), call off the main thread. */
    @Synchronized
    fun load(): List<GuestRecord> {
        records.value?.let { return it }
        val saved = store.getString(KEY, null)
        val read = if (saved == null) {
            emptyList()
        } else {
            when (val f = vault.open(saved)) {
                is VaultFinding.Readable -> runCatching { json.decodeFromString(LIST, f.plaintext) }.getOrDefault(emptyList())
                // The key is gone: nothing here can be opened again.
                VaultFinding.Gone -> emptyList()
                VaultFinding.LockedState -> throw IOException("guest vault locked")
            }
        }
        records.value = read
        return read
    }

    /** Drops the decrypted list (guest tokens) when the device locks; [load] reads it again once unlocked. */
    @Synchronized
    fun forgetInMemory() {
        records.value = null
        hosts = null
    }

    /** The foreign servers the guest said yes to; under the same vault, a host is as private as an owner's name. */
    @Synchronized
    fun trustedHosts(): Set<String> {
        hosts?.let { return it }
        val read = store.getString(KEY_HOSTS, null)?.let { saved ->
            when (val f = vault.open(saved)) {
                is VaultFinding.Readable -> runCatching { json.decodeFromString(HOSTS, f.plaintext).toSet() }.getOrDefault(emptySet())
                VaultFinding.Gone -> emptySet()
                VaultFinding.LockedState -> throw IOException("guest vault locked")
            }
        }.orEmpty()
        hosts = read
        return read
    }

    @Synchronized
    fun trustHost(host: String) {
        val all = trustedHosts() + host
        store.edit(commit = true) { putString(KEY_HOSTS, vault.encrypt(json.encodeToString(HOSTS, all.sorted()))) }
        hosts = all
    }

    fun find(id: String): GuestRecord? = load().firstOrNull { it.id == id }

    @Synchronized
    fun put(record: GuestRecord) = write(listOf(record) + load().filterNot { it.id == record.id })

    @Synchronized
    fun delete(id: String) = write(load().filterNot { it.id == id })

    /** Records and trusted hosts gone at once, readable or not: the sign-out that hands the device over. */
    @Synchronized
    fun clearAll() {
        store.edit(commit = true) {
            remove(KEY)
            remove(KEY_HOSTS)
        }
        records.value = emptyList()
        hosts = emptySet()
    }

    private fun write(list: List<GuestRecord>) {
        if (list.isEmpty()) {
            store.edit(commit = true) { remove(KEY) }
        } else {
            val cipher = vault.encrypt(json.encodeToString(LIST, list))
            store.edit(commit = true) { putString(KEY, cipher) }
        }
        records.value = list
    }

    companion object {
        const val FILE = "guest_shares"
        private const val KEY = "records"
        private const val KEY_HOSTS = "trusted_hosts"
        private val HOSTS = ListSerializer(String.serializer())
        private val LIST = ListSerializer(GuestRecord.serializer())
    }
}
