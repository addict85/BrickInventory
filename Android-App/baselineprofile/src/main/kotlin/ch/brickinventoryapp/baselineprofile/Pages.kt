package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until

/** Opens [entry] of the page "More", which may lie below the fold, and goes back. */
internal fun MacrobenchmarkScope.visitFromMore(entry: String) {
    openTab("More")
    device.wait(Until.hasObject(By.scrollable(true)), WAIT_MS)
    repeat(TAP_TRIES) {
        if (!device.hasObject(By.text(entry))) device.findObject(By.scrollable(true))?.scroll(Direction.DOWN, HALF)
    }
    open(By.text(entry), shows = By.desc(BACK))
    device.pressBack()
}

/** Taps [target] and waits for [shows]: a profile without this page would pass unnoticed. */
internal fun MacrobenchmarkScope.open(target: BySelector, shows: BySelector) {
    check(device.wait(Until.hasObject(target), WAIT_MS)) { "no $target; on screen: ${screenDump()}" }
    tap(target)
    check(device.wait(Until.hasObject(shows), WAIT_MS)) { "$target did not open; on screen: ${screenDump()}" }
    device.waitForIdle()
}

private const val HALF = 0.5f
