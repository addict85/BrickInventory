package ch.brickinventoryapp.ui.testing

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.core.graphics.createBitmap
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowInfoTrackerDecorator
import androidx.window.layout.WindowLayoutInfo
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import org.junit.Assert.assertTrue
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowDialog
import java.time.Duration
import java.util.Locale

/**
 * Shows a screen the way the reference images were taken and photographs it into the module's
 * src/test/screenshots, `<screen>[-variant]_<design>_<light|dark>_<device>.png`. Every area's
 * photo test goes through here, so a photo moved between modules keeps its pixels.
 * [settle] drives the sample world until its data is there (SampleWorld.settle).
 */
class PhotoStudio(
    private val compose: ComposeContentTestRule,
    private val settle: (name: String, ready: () -> Boolean, condition: () -> Any?) -> Unit = { _, _, _ -> },
) {
    /** Workbench is a dark design without a light version; `light` in the name would mislead. */
    fun path(name: String, design: String, dark: Boolean, device: String) =
        "src/test/screenshots/${name}_${design}_${if (dark || design == "workbench") "dark" else "light"}_$device.png"

    /**
     * Shows [content] and waits for the data; the caller takes the photo so it can tap first
     * (a dialog) or stop the clock (loading). [font] also goes into the configuration, because
     * a dialog has its own window and LocalDensity does not reach into it.
     */
    fun show(
        name: String,
        design: String = "classic",
        dark: Boolean = false,
        device: String = "phone",
        language: String? = GERMAN,
        font: Float = 1f,
        ready: () -> Boolean = { true },
        condition: () -> Any? = { null },
        wait: Boolean = true,
        content: @Composable () -> Unit,
    ) {
        val mask = DEVICES.getValue(device)
        RuntimeEnvironment.setQualifiers(if (language != null) "$language-$mask" else mask)
        if (font != 1f) RuntimeEnvironment.setFontScale(font)
        if (language != null) Locale.setDefault(Locale.forLanguageTag(language.replace("-r", "-")))
        if (wait) settle(name, ready, condition)
        compose.setContent {
            BrickInventoryManagerTheme(theme = photoDesign(design), dark = dark) {
                val density = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(density.density, font)) {
                    Surface(color = MaterialTheme.colorScheme.background) { content() }
                }
            }
        }
        if (wait) {
            settle("$name (shown)", ready, condition)
            compose.waitForIdle()
        }
    }

    /** The grid of the main screens: German, the system font size, no density of its own. */
    fun showInGrid(
        name: String,
        design: String,
        dark: Boolean,
        device: String,
        ready: () -> Boolean,
        condition: () -> Any?,
        content: @Composable () -> Unit
    ) {
        RuntimeEnvironment.setQualifiers("$GERMAN-" + DEVICES.getValue(device))
        Locale.setDefault(Locale.forLanguageTag("de-CH"))
        settle(name, ready, condition)
        compose.setContent {
            BrickInventoryManagerTheme(theme = photoDesign(design), dark = dark) {
                Surface(color = MaterialTheme.colorScheme.background) { content() }
            }
        }
        // Screens partly load more on appearing; those responses come via the main looper too.
        settle("$name (shown)", ready, condition)
        compose.waitForIdle()
    }

    /**
     * The window as a foldable half opened with the fold across its middle (tabletop posture). Every
     * WindowInfoTracker reports that fold until [flat]; call it in @After.
     */
    // The decorator is the hook androidx.window's own test rule uses; a fixture shared by every photo test can't
    // be a JUnit rule of each test, and it never reaches the app.
    @SuppressLint("RestrictedApi")
    fun halfOpened() {
        WindowInfoTracker.overrideDecorator(object : WindowInfoTrackerDecorator {
            override fun decorate(tracker: WindowInfoTracker): WindowInfoTracker = object : WindowInfoTracker {
                // The screen's size, not the view's: the view is not laid out yet when the gallery first asks.
                override fun windowLayoutInfo(activity: Activity): Flow<WindowLayoutInfo> {
                    val screen = activity.resources.displayMetrics
                    val middle = screen.heightPixels / 2
                    return flowOf(WindowLayoutInfo(listOf(TabletopFold(Rect(0, middle, screen.widthPixels, middle)))))
                }
            }
        })
    }

    /** Back to a window without a fold. */
    @SuppressLint("RestrictedApi")
    fun flat() = WindowInfoTracker.reset()

    /** The language before loading: a ViewModel that forms its sentence while loading uses it. */
    fun germanBeforeLoading() {
        RuntimeEnvironment.setQualifiers(GERMAN)
        Locale.setDefault(Locale.forLanguageTag("de-CH"))
    }

    /** A fixed clock in fixed steps: the image does not depend on how far an animation was. */
    fun pause() {
        compose.mainClock.autoAdvance = false
        repeat(20) {
            compose.mainClock.advanceTimeBy(100)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    fun photo(name: String, design: String = "classic", dark: Boolean = false, device: String = "phone") =
        compose.onRoot().captureRoboImage(path(name, design, dark, device))

    /**
     * Photographs the open dialog. At a large font it first checks that the font arrives in the
     * dialog window, and draws the window itself: a text field there never comes to rest.
     */
    fun dialogPhoto(name: String, design: String, dark: Boolean, device: String, font: Float) {
        if (font == 1f) {
            compose.onNode(isDialog()).captureRoboImage(path(name, design, dark, device))
            return
        }
        val looper = shadowOf(Looper.getMainLooper())
        repeat(10) {
            compose.mainClock.advanceTimeBy(50)
            looper.idle()
        }
        val window = ShadowDialog.getLatestDialog().window!!.decorView
        val root = composeRoot(window) ?: error("$name: no Compose in the dialog window")
        val scales = mutableListOf<Float>()
        fun collect(n: SemanticsNode) {
            val outcome = mutableListOf<TextLayoutResult>()
            n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(outcome)
            outcome.firstOrNull()?.layoutInput?.density?.fontScale?.let { scales += it }
            n.children.forEach { collect(it) }
        }
        collect(root.semanticsOwner.unmergedRootSemanticsNode)
        assertTrue("$name: font does not reach the dialog (scales $scales)", scales.isNotEmpty() && scales.all { it >= font - 0.05f })
        // captureRoboImage(View) looks for the view in the activity and misses the dialog window.
        val image = createBitmap(window.width, window.height)
        window.draw(Canvas(image))
        image.captureRoboImage(path(name, design, dark, device))
    }

    /**
     * A dialog with a text field never comes to rest if it is there while composing. So first
     * the surface, then open it on the UI thread with the clock stopped; its window arises via
     * the main looper.
     */
    fun showDialog(
        name: String,
        dark: Boolean = false,
        device: String = "phone",
        font: Float = 1f,
        dialog: @Composable () -> Unit
    ) {
        val open = mutableStateOf(false)
        show(name, dark = dark, device = device, font = font, wait = false) { if (open.value) dialog() }
        compose.mainClock.autoAdvance = false
        compose.runOnUiThread {
            open.value = true
            Snapshot.sendApplyNotifications()
        }
        repeat(3) {
            compose.mainClock.advanceTimeBy(200)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    /** After a tap that opens a dialog: its window arises via the main looper, not the Compose clock. */
    fun dialogOpening() {
        compose.mainClock.autoAdvance = false
        repeat(3) {
            compose.mainClock.advanceTimeBy(200)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    /** The Compose root in a window tree, without waiting for rest. */
    fun composeRoot(v: View): ViewRootForTest? = when (v) {
        is ViewRootForTest -> v
        is ViewGroup -> (0 until v.childCount).firstNotNullOfOrNull { composeRoot(v.getChildAt(it)) }
        else -> null
    }

    /** A sheet from below has its own window without dialog semantics: the root that shows [text]. */
    fun sheetPhoto(text: String, name: String, design: String, dark: Boolean, device: String) {
        compose.onNode(isRoot() and hasAnyDescendant(hasText(text))).captureRoboImage(path(name, design, dark, device))
    }

    /** The sheet's frames follow the looper's clock: the Compose clock alone left it halfway up. */
    fun sheetRaise() {
        compose.mainClock.autoAdvance = false
        repeat(30) {
            compose.mainClock.advanceTimeBy(50)
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        }
    }

    companion object {
        const val GERMAN = "de-rCH"
        const val ENGLISH = "en-rGB"
        const val FRENCH = "fr-rCH"
        const val ITALIAN = "it-rCH"

        val DEVICES = mapOf(
            "phone" to "w411dp-h891dp-port-xxhdpi",
            "tablet" to "w1280dp-h800dp-land-xhdpi",
            "narrow" to "w360dp-h740dp-port-xxhdpi",
            "landscape" to "w891dp-h411dp-land-xxhdpi",
            // A book-style foldable's inner screen turned so the hinge runs across ([halfOpened]).
            "tabletop" to "w701dp-h841dp-port-xhdpi",
            // The same inner screen opened flat, held the usual way round.
            "foldable" to "w841dp-h701dp-land-xhdpi",
            // Store listing (PlayStorePhotoTest): Play takes 9:16 and sides at most twice the other.
            "store-phone" to "w411dp-h731dp-port-xxhdpi",
            "store-tablet7" to "w600dp-h960dp-port-xhdpi",
            "store-tablet10" to "w800dp-h1280dp-port-xhdpi",
        )

        /** The name with `-font200` at large font, otherwise as it is. */
        fun level(name: String, font: Float) = if (font == 2f) "$name-font200" else name
    }
}

/** A fold across the window, half opened (which counts as separating): what a book-style foldable reports on a table. */
private class TabletopFold(override val bounds: Rect) : FoldingFeature {
    override val isSeparating: Boolean get() = true
    override val occlusionType: FoldingFeature.OcclusionType get() = FoldingFeature.OcclusionType.NONE
    override val orientation: FoldingFeature.Orientation get() = FoldingFeature.Orientation.HORIZONTAL
    override val state: FoldingFeature.State get() = FoldingFeature.State.HALF_OPENED
}

/** The design as in the photo's name: the English enum name (`color-fan`), not the stored identifier. */
fun photoDesign(name: String): Design =
    checkNotNull(Design.entries.firstOrNull { it.name.lowercase().replace('_', '-') == name }) { name }
