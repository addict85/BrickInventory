@file:Suppress("FunctionNaming")

package ch.brickinventoryapp.dataremote.testing

import android.content.Context
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.dataremote.device.NetworkState
import ch.brickinventoryapp.dataremote.device.PowerState
import ch.brickinventoryapp.dataremote.device.SecurityLoginTrust
import ch.brickinventoryapp.dataremote.device.SecurityPasskeyOrigin
import ch.brickinventoryapp.dataremote.device.ServerTrustRepository
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.offline.testing.OutboxStorage
import ch.brickinventoryapp.offline.testing.StorageInventory
import ch.brickinventoryapp.offline.testing.testOfflineStore
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.TrustCipher
import ch.brickinventoryapp.security.TrustStore

// Test defaults don't belong in the @Inject constructors: there, whoever builds without Hilt
// would silently get a transient store. The factories are named like the interfaces; whoever
// needs a store gets their own in memory with no argument given.

/** Lists and outbox in memory, with a fixed scope; the test keeps [outbox] to check on it. */
fun TestStore(area: String? = "test", outbox: Outbox = OutboxStorage(), planner: OutboxPlanner = OutboxPlanner {}) =
    testOfflineStore(StorageInventory(), outbox, { area }, planner, { StoreClock.now() })

/**
 * The time every [TestStore] stamps its lists with. A photo fixes it, or the offline hint's date changes every run;
 * the test resets it afterwards. One place, because the repositories' factories each build their own store.
 */
object StoreClock {
    var now: () -> Long = System::currentTimeMillis
}

/** The device store's trust cipher with a fixed key: Robolectric has no Keystore. */
fun testTrustCipher(key: Byte = 7): TrustCipher = TrustCipher { ByteArray(32) { key } }

/** A network situation the test sets; the device measures it via the ConnectivityManager. */
fun testNetworkState(kind: () -> NetworkState.Kind): NetworkState = NetworkState(kind)

/** The battery as the test sets it; the device asks PowerManager and BatteryManager. */
fun testPowerState(allows: () -> Boolean = { true }): PowerState = PowerState(allows)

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
