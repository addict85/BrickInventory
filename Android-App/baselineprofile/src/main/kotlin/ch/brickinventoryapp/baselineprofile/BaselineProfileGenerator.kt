package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * The app's Baseline Profile: cold start, then what people do most, signed in: the main tabs, scrolling and searching
 * the gallery, a set's detail and its build list, wishlist, vouchers, settings and the scanner, and once the first
 * start with its sign-in. Without a server the app
 * opens setup, so all but the start need one: it comes as instrumentation arguments ([TestAccount]; README), never
 * from the repository. The emulator runs in English, hence the English labels.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {

    @get:Rule
    val rule = BaselineProfileRule()

    /**
     * Also the startup profile, which orders the code in the APK: only what a cold start with the gallery needs. The
     * sign-in therefore happens before anything is recorded; within the recording it would put setup, login and
     * certificate code in front, which a start uses once in the app's life.
     */
    @Test
    fun startup() {
        val account = TestAccount.fromArguments()
        if (account != null) signedInBeforehand(account)
        rule.collect(packageName = PACKAGE, includeInStartupProfile = true) {
            pressHome()
            startActivityAndWait()
            if (account != null) {
                check(device.wait(Until.hasObject(By.text(TABS)), WAIT_MS)) { "not signed in; on screen: ${screenDump()}" }
            }
            device.waitForIdle()
        }
    }

    /** The first start of all, from an empty app: few rounds, as each signs in anew. */
    @Test
    fun firstStart() {
        val account = TestAccount.fromArguments()
        assumeNotNull(account)
        rule.collect(packageName = PACKAGE, maxIterations = 2, stableIterations = 1) {
            device.executeShellCommand("pm clear $PACKAGE")
            pressHome()
            startActivityAndWait()
            signIn(checkNotNull(account))
        }
    }

    @Test
    fun mainTabs() = journey {
        for (tab in listOf("Catalog", "Finance", "More", TABS)) openTab(tab)
        for (switch in listOf("Parts", "Minifigures", "Sets")) openTab(switch)
    }

    @Test
    fun galleryAndSetDetail() = journey {
        openTab("Sets")
        flingList(times = 2)
        typeInto(SAMPLE_SEARCH)
        openSet(Pattern.compile("$SAMPLE_SET.*"))
        // In sight below the set's name, before anything is scrolled away.
        val contents = device.wait(Until.findObject(By.text(CONTENTS)), WAIT_MS)
        checkNotNull(contents) { "no link to the build list; on screen: ${screenDump()}" }.click()
        device.wait(Until.gone(By.text(CONTENTS)), WAIT_MS)
        device.waitForIdle()
        flingList(times = 1)
        device.pressBack()
        device.wait(Until.hasObject(By.text(CONTENTS)), WAIT_MS)
        flingList(times = 1)
    }

    @Test
    fun wishlistVouchersAndSettings() = journey {
        openTab("Wishlist")
        device.waitForIdle()
        visitFromMore("Vouchers")
        visitFromMore("Account & settings")
    }

    /** As far as the scanner itself: the emulator's camera shows no barcode, and the permission dialog is Android's. */
    @Test
    fun scanner() = journey {
        device.executeShellCommand("pm grant $PACKAGE android.permission.CAMERA")
        openTab("Sets")
        open(By.desc(ADD_SET), shows = By.text(SCAN))
        open(By.text(SCAN), shows = By.desc("Close"))
        device.pressBack()
    }

    private fun journey(steps: MacrobenchmarkScope.() -> Unit) {
        val account = TestAccount.fromArguments()
        assumeNotNull(account)
        rule.collect(packageName = PACKAGE, maxIterations = JOURNEY_ROUNDS) {
            pressHome()
            startActivityAndWait()
            signIn(checkNotNull(account))
            openTab(TABS)
            steps()
        }
    }

    private fun signedInBeforehand(account: TestAccount) = MacrobenchmarkScope(PACKAGE, launchWithClearTask = true).run {
        pressHome()
        startActivityAndWait()
        signIn(account)
    }

    private companion object {
        /** The nightly run has an hour; by default a journey that never settles repeats 15 times. */
        const val JOURNEY_ROUNDS = 5

        /** A set of the sample collection with parts (test/helpers/inventory.js). */
        const val SAMPLE_SET = "Titanic"

        /** Not the whole name, or the filled search field would be found as the set. */
        const val SAMPLE_SEARCH = "Titani"

        /** gallery_add_set and gallery_scan_barcode */
        const val ADD_SET = "Add set"
        const val SCAN = "Scan barcode"

        /** detail_show_contents */
        const val CONTENTS = "Show parts & minifigures"
    }
}
