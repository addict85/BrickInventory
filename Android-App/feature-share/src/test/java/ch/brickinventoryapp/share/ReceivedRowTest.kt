package ch.brickinventoryapp.share

import android.content.Context
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.screens.ReceivedScreen
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A row under „Shared with me“ tells TalkBack that it is a button and what a double tap does, and opens its share.
 *
 * Counter-check (seen red): `Modifier.clickable { onOpen(share.id) }` again → red “a button that opens the details”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp")
class ReceivedRowTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `a received share is a button that opens the details`() {
        val opened = mutableListOf<String>()
        val share = ReceivedShare("s1", "brick.example", null, "Anna", setOf(SharedView.SETS), false, "")
        compose.setContent {
            BrickInventoryManagerTheme { ReceivedScreen(listOf(share), onOpen = { opened += it }, onRemove = {}, onBack = {}) }
        }
        val row = compose.onNodeWithTag("share-s1").fetchSemanticsNode()
        assertEquals("a button that opens the details", Role.Button, row.config.getOrNull(SemanticsProperties.Role))
        assertEquals(ctx.getString(R.string.cd_details_open), row.config.getOrNull(SemanticsActions.OnClick)?.label)
        compose.onNodeWithTag("share-s1").performClick()
        assertEquals(listOf("s1"), opened)
    }
}
