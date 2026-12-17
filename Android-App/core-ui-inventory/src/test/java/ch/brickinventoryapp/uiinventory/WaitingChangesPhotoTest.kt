package ch.brickinventoryapp.uiinventory

import android.content.Context
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataapi.stock.Baseline.HeldChange
import ch.brickinventoryapp.dataapi.stock.Baseline.WaitingChange
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryValues
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.level
import ch.brickinventoryapp.uiinventory.outbox.WaitingChangesDialog
import ch.brickinventoryapp.uiinventory.outbox.WaitingList
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale
import java.util.TimeZone

/**
 * The outbox list behind its bar and the comparison of a conflict: what the server did not take over, what
 * still waits, and server against own values side by side — at normal font, dark, and 200 % on the phone.
 *
 * Counter-checks (to be seen red when the references are recorded): the comparison's server column left
 * empty → verifyRoborazziDebug red “waiting-compare”; the held section's hint dropped → red “waiting-list”;
 * the font not reaching the dialog window → red in dialogPhoto at 200 % (PhotoStudio checks the scale).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WaitingChangesPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val studio = PhotoStudio(compose)
    private val before = Locale.getDefault()
    private val zone = TimeZone.getDefault()

    init {
        // “gespeichert am …” shows the time of day; the photo must not depend on the machine's zone.
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Zurich"))
    }

    @After
    fun tearDown() {
        Locale.setDefault(before)
        TimeZone.setDefault(zone)
    }

    private val list = WaitingList(
        changes = listOf(
            WaitingChange(7, WaitingChange.Kind.SET_ADDED, "10276-1", SAVED, 1),
            WaitingChange(8, WaitingChange.Kind.SET_QUANTITY, "10001-1", SAVED + 60_000L, -1),
        ).map { it.shown() },
        held = listOf(
            HeldChange(
                3,
                WaitingChange.Kind.PART_CHANGED,
                "3001",
                SAVED,
                conflict = true,
                mine = EntryValues(quantity = 4, unitPrice = Money.from(2.0), condition = Condition.NEW),
                server = EntryValues(quantity = 3, unitPrice = Money.from(5.0), condition = Condition.USED, version = "12"),
            ),
            HeldChange(
                4,
                WaitingChange.Kind.FIGURE_DELETED,
                "sw0001",
                SAVED,
                conflict = false,
                mine = EntryValues(deleted = true),
                message = "keine Berechtigung",
                httpCode = 403,
            ),
        ).map { it.shown() },
    ) {}

    private fun listPhoto(dark: Boolean, font: Float) {
        val name = level("waiting-list", font)
        studio.showDialog(name, dark = dark, font = font) { WaitingChangesDialog(list, onClose = {}) }
        studio.dialogPhoto(name, "classic", dark, "phone", font)
    }

    private fun comparePhoto(dark: Boolean, font: Float) {
        val name = level("waiting-compare", font)
        studio.showDialog(name, dark = dark, font = font) { WaitingChangesDialog(list, onClose = {}) }
        compose.onNode(hasText(ctx.getString(R.string.outbox_server_state)) and hasClickAction()).performClick()
        studio.dialogOpening()
        studio.dialogPhoto(name, "classic", dark, "phone", font)
    }

    @Test fun waitingList() = listPhoto(dark = false, font = 1f)

    @Test fun waitingListDark() = listPhoto(dark = true, font = 1f)

    @Test fun waitingListFont200() = listPhoto(dark = false, font = 2f)

    @Test fun compareConflict() = comparePhoto(dark = false, font = 1f)

    @Test fun compareConflictDark() = comparePhoto(dark = true, font = 1f)

    @Test fun compareConflictFont200() = comparePhoto(dark = false, font = 2f)

    private companion object {
        /** 26.10.2026, 08:33 in Zurich: a fixed moment, so the saved times stay the same. */
        const val SAVED = 1_793_000_000_000L
    }
}
