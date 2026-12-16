package ch.brickinventoryapp.account

import android.content.Context
import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.core.app.ActivityOptionsCompat
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.CsvUploadUiState
import ch.brickinventoryapp.account.ui.screens.CsvImportCard
import ch.brickinventoryapp.model.domain.CsvFailedRowView
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LocalMessages
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream

/**
 * Saving the refused rows of an import says on the app's message host whether the file was written; a failed
 * write is no longer silent (before, only success showed, as a Toast).
 *
 * Counter-check (seen red): the failure branch dropped again (`if (written) showSnackbar(saved)`)
 *   → red “a failed write says so”.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "de-rCH-w411dp-h891dp")
class FailedRowsSaveTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val target: Uri = Uri.parse("content://documents/failed-rows.csv")

    /** Answers the file picker at once with [target]. */
    private val picker = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(
                requestCode: Int,
                contract: ActivityResultContract<I, O>,
                input: I,
                options: ActivityOptionsCompat?,
            ) {
                dispatchResult(requestCode, target)
            }
        }
    }

    private fun saveInto(stream: OutputStream) {
        shadowOf(ctx.contentResolver).registerOutputStream(target, stream)
        val state = CsvUploadUiState(
            kind = CsvImportKind.SETS,
            outcome = CsvResultView(2, 1, 0, 1, listOf(CsvFailedRowView(4, "abc", "Das ist keine Setnummer"))),
        )
        val host = SnackbarHostState()
        compose.setContent {
            BrickInventoryManagerTheme {
                CompositionLocalProvider(LocalMessages provides host, LocalActivityResultRegistryOwner provides picker) {
                    Scaffold(snackbarHost = { MessageHost(host) }) { inner ->
                        Column(Modifier.padding(inner).verticalScroll(rememberScrollState())) {
                            CsvImportCard(state, onFile = { _, _ -> }, onClose = {})
                        }
                    }
                }
            }
        }
        compose.onNodeWithText(ctx.getString(R.string.csv_failed_rows_save)).performScrollTo().performClick()
        compose.waitForIdle()
    }

    @Test
    fun `a written file says so`() {
        val out = ByteArrayOutputStream()
        saveInto(out)
        compose.onNodeWithText(ctx.getString(R.string.csv_failed_rows_saved)).assertExists()
        assertEquals("\"row\",\"item\",\"error\"", out.toString(Charsets.UTF_8).lineSequence().first())
    }

    @Test
    fun `a failed write says so`() {
        saveInto(object : OutputStream() {
            override fun write(b: Int) = throw IOException("Speicher voll")
            override fun write(b: ByteArray, off: Int, len: Int) = throw IOException("Speicher voll")
        })
        compose.onNodeWithText(ctx.getString(R.string.csv_failed_rows_not_saved)).assertExists()
    }
}
