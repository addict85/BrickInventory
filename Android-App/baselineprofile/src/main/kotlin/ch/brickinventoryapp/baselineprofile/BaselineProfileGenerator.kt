package ch.brickinventoryapp.baselineprofile

import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The app's Baseline Profile: cold start, then, signed in, the main tabs. Without a server
 * the app opens setup, so the tabs need one: it comes as instrumentation arguments (`server`,
 * `user`, `password`; README), never from the repository. Without them only start-up is
 * recorded. The emulator runs in English, hence the English labels.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {

    @get:Rule
    val rule = BaselineProfileRule()

    @Test
    fun startupAndMainTabs() = rule.collect(packageName = PACKAGE, includeInStartupProfile = true) {
        pressHome()
        startActivityAndWait()
        val args = InstrumentationRegistry.getArguments()
        val server = args.getString("server") ?: return@collect
        signIn(server, args.getString("user").orEmpty(), args.getString("password").orEmpty())
        for (tab in listOf("Catalog", "Finance", "More", "Collection")) openTab(tab)
        for (switch in listOf("Parts", "Minifigures", "Sets")) openTab(switch)
    }

    private fun MacrobenchmarkScope.signIn(server: String, user: String, password: String) {
        if (!device.wait(Until.hasObject(By.text("Continue")), WAIT_MS)) return
        device.findObject(By.clazz("android.widget.EditText"))?.text = server
        device.findObject(By.text("Continue"))?.click()
        if (!device.wait(Until.hasObject(By.text("Sign in")), WAIT_MS)) return
        val fields = device.findObjects(By.clazz("android.widget.EditText"))
        fields.getOrNull(0)?.text = user
        fields.getOrNull(1)?.text = password
        device.findObject(By.text("Sign in"))?.click()
        device.wait(Until.hasObject(By.text("Collection")), WAIT_MS)
    }

    private fun MacrobenchmarkScope.openTab(label: String) {
        device.findObject(By.text(label))?.click() ?: return
        device.waitForIdle()
    }

    private companion object {
        /** The release package; the generator runs against the non-minified release build. */
        const val PACKAGE = "ch.brickinventoryapp"
        const val WAIT_MS = 15_000L
    }
}
