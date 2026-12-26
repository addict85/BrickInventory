package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The app's Baseline Profile: cold start, then, signed in, the main tabs. Without a server the app opens setup, so the
 * tabs need one: it comes as instrumentation arguments ([TestAccount]; README), never from the repository. Without
 * them only start-up is recorded. The emulator runs in English, hence the English labels.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {

    @get:Rule
    val rule = BaselineProfileRule()

    /** Also the startup profile, which orders the code in the APK: only what a cold start with the gallery needs. */
    @Test
    fun startup() = rule.collect(packageName = PACKAGE, includeInStartupProfile = true) {
        pressHome()
        startActivityAndWait()
        TestAccount.fromArguments()?.let { signIn(it) }
    }

    @Test
    fun mainTabs() = rule.collect(packageName = PACKAGE) {
        pressHome()
        startActivityAndWait()
        val account = TestAccount.fromArguments() ?: return@collect
        signIn(account)
        for (tab in listOf("Catalog", "Finance", "More", "Collection")) openTab(tab)
        for (switch in listOf("Parts", "Minifigures", "Sets")) openTab(switch)
    }
}
