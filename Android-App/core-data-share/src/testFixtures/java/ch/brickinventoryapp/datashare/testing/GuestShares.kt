package ch.brickinventoryapp.datashare.testing

import android.content.Context
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataremote.api.OwnSharesApi
import ch.brickinventoryapp.dataremote.testing.ShareTls
import ch.brickinventoryapp.datashare.GuestShareStore
import ch.brickinventoryapp.datashare.OwnSharesRepositoryImpl
import ch.brickinventoryapp.datashare.ShareClients
import ch.brickinventoryapp.datashare.ShareRepositoryImpl
import ch.brickinventoryapp.datashare.SharedContentImpl
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.GuestKeys
import ch.brickinventoryapp.security.TokenEncryption
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import java.util.Base64
import javax.inject.Provider

fun testOwnSharesRepository(api: OwnSharesApi): OwnSharesRepository = OwnSharesRepositoryImpl(api)

/** Reversible, but never the plaintext: a reader of the preferences file must not find the token. */
private val testVault = object : TokenEncryption {
    override fun encrypt(plaintext: String) = "v1:" + Base64.getEncoder().encodeToString(plaintext.reversed().toByteArray())
    override fun decrypt(saved: String) = String(Base64.getDecoder().decode(saved.removePrefix("v1:"))).reversed()
}

/** No account signed in: every share counts as a foreign server. */
val NO_ACCOUNT: Provider<Credentials> = Provider {
    object : Credentials {
        override suspend fun serverUrlNow() = ""
        override suspend fun tokenNow() = ""
    }
}

/** The guest's repository and content as the app builds them, trusting [ShareTls.CADDY_ROOT] as the system would. */
fun testShares(ctx: Context, scope: CoroutineScope): Pair<ShareRepository, SharedContent> {
    val lockWipe = LockWipe()
    val repo = ShareRepositoryImpl(
        GuestShareStore(ctx, testVault, BrickJson, lockWipe),
        ShareClients({ ShareTls.trusting(ShareTls.CADDY_ROOT) }, BrickJson),
        Dispatchers.IO,
        scope,
        lockWipe,
        GuestKeys.NONE,
        NO_ACCOUNT,
    )
    return repo to SharedContentImpl(repo)
}
