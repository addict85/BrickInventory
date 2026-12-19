@file:Suppress("FunctionNaming")

package ch.brickinventoryapp.data.testing

import android.content.Context
import ch.brickinventoryapp.data.device.NetworkState
import ch.brickinventoryapp.data.device.SecurityLoginTrust
import ch.brickinventoryapp.data.device.SecurityPasskeyOrigin
import ch.brickinventoryapp.data.device.ServerTrustRepository
import ch.brickinventoryapp.data.service.PdfJobStream
import ch.brickinventoryapp.data.util.PartListVault
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.TrustCipher
import ch.brickinventoryapp.security.TrustStore
import okhttp3.OkHttpClient

// Test defaults don't belong in the @Inject constructors: there, whoever builds without Hilt
// would silently get a transient store. The factories are named like the interfaces; whoever
// needs a store gets their own in memory with no argument given.

/** Lists and outbox in memory, with a fixed scope; the test keeps [outbox] to check on it. */
fun TestStore(area: String? = "test", outbox: Outbox = OutboxStorage(), planner: OutboxPlanner = OutboxPlanner {}) =
    testOfflineStore(StorageInventory(), outbox, { area }, planner)

/** The device store's trust cipher with a fixed key: Robolectric has no Keystore. */
fun testTrustCipher(key: Byte = 7): TrustCipher = TrustCipher { ByteArray(32) { key } }

/** The PDF job's event stream over [client]; the stream asks the placeholder address, the client redirects it. */
fun testPdfJobStream(client: OkHttpClient): PdfJobStream = PdfJobStream(client, BrickJson)

/** The parts-list vault with a fixed key: Robolectric has no Keystore. */
fun testPartListVault(key: Byte = 7): PartListVault = PartListVault(StoreCipher { ByteArray(32) { key } })

/** A network situation the test sets; the device measures it via the ConnectivityManager. */
fun testNetworkState(kind: () -> NetworkState.Kind): NetworkState = NetworkState(kind)

/** The trust decisions over [store] and [question], as Hilt binds them. */
fun testTrustRepository(store: TrustStore, question: CertificateQuestion = CertificateQuestion()): TrustRepository =
    ServerTrustRepository(store, question)

/** The real rpId rule: tests check that a foreign server's options are refused. */
fun testPasskeyOrigin(): PasskeyOrigin = SecurityPasskeyOrigin()

/** The sign-in's pin rules over [question], with [systemRoots] standing in for the device's CA store. */
fun testLoginTrust(question: CertificateQuestion = CertificateQuestion(), systemRoots: SystemRoots = SystemRoots { false }): LoginTrust =
    SecurityLoginTrust(question, systemRoots)

/** The app language as tests see it: no AppCompat locale switch, texts from the context as given. */
object TestAppLanguage : ch.brickinventoryapp.dataapi.language.AppLanguage, LocalizedLanguage {
    override fun applyLanguage(languageCode: String) = Unit
    override fun localizedContext(base: Context): Context = base
}

/** The chart period in memory instead of the device's mirror file; [stored] is what a new ViewModel reads. */
class InMemoryChartPeriod(var stored: String? = null) : ch.brickinventoryapp.dataapi.device.ChartPeriodStore {
    override fun chartPeriod(): String? = stored
    override fun rememberChartPeriod(period: String) { stored = period }
}
