package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

/**
 * Frame times while flinging through the set gallery and while opening a set, signed in to the test server
 * ([TestAccount]) whose account holds 600 sets with an image each (PROFILE_SETS, scripts/ops/profile-account.js).
 * Without a server there is no gallery, so the tests are skipped rather than measuring the setup screen.
 */
@RunWith(AndroidJUnit4::class)
class GalleryScrollBenchmark {

    @get:Rule
    val rule = MacrobenchmarkRule()

    @Test
    fun scrollGallery() = inGallery { flingList(FLINGS) }

    /** From the tap to the detail: its first frame composes the image, the numbers and the price chart at once. */
    @Test
    fun openSetDetail() = inGallery {
        openSet(SEEDED_SET)
        device.waitForIdle()
    }

    private fun inGallery(measured: MacrobenchmarkScope.() -> Unit) {
        val account = TestAccount.fromArguments()
        assumeNotNull(account)
        rule.measureRepeated(
            packageName = PACKAGE,
            metrics = listOf(FrameTimingMetric()),
            compilationMode = CompilationMode.Partial(),
            iterations = ITERATIONS,
            startupMode = StartupMode.WARM,
            setupBlock = {
                pressHome()
                startActivityAndWait()
                signIn(checkNotNull(account))
                openTab(TABS)
                openTab("Sets")
                // Synced, not the empty state or a spinner being measured.
                check(device.wait(Until.hasObject(By.text(SEEDED_SET)), SYNC_MS)) { "no seeded sets; on screen: ${screenDump()}" }
                device.waitForIdle()
            },
        ) { measured() }
    }

    private companion object {
        const val ITERATIONS = 5
        const val FLINGS = 6
        const val SYNC_MS = 60_000L

        /** The names profile-account.js gives the seeded sets; the newest stand first in the gallery. */
        val SEEDED_SET: Pattern = Pattern.compile("Bench set \\d+.*")
    }
}
