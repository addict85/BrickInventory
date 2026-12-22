package ch.brickinventoryapp.management

import androidx.lifecycle.SavedStateHandle
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.management.ui.ManagementUiState
import ch.brickinventoryapp.management.ui.screens.CacheEvents
import ch.brickinventoryapp.management.ui.screens.MonitoringScreen
import ch.brickinventoryapp.management.ui.screens.MonitoringState
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringUiState
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringViewModel
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

/**
 * The background work page with one running and one failed job, a paused kind and both switch
 * positions, on phone and tablet; the same response as in BackgroundWorkTest.
 *
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackgroundWorkPhotoTest {

    @get:Rule
    val compose = createComposeRule()

    private val world = SampleWorld(ContextTexts(ApplicationProvider.getApplicationContext()))
    private val studio = PhotoStudio(compose) { name, ready, condition ->
        driveUntil(name, requests = { world.paths.requests.size }, condition = condition, ready = ready)
    }
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private fun backgroundPhoto(dark: Boolean, device: String) {
        world.paths.responses["/api/v2/admin/job-queue"] = """{"success":true,
            "jobs":[
              {"id":"17","type":"images","status":"running","attempts":1,"max_attempts":5,"due_at":"2026-10-30T10:00:00Z",
               "deadline_at":null,"started_at":"2026-10-30T10:00:05Z","created_at":"2026-10-30T09:59:00Z","updated_at":null,
               "progress":{"done":3,"total":12,"parts":[{"code":"text","values":{"text":"Bilder"}}]},"error_message":null,"user_id":4,"scheduled":false,"set_number":"75192-1"},
              {"id":"18","type":"prices","status":"error","attempts":3,"max_attempts":3,"due_at":"2026-10-30T11:00:00Z",
               "deadline_at":null,"started_at":null,"created_at":"2026-10-30T09:00:00Z","updated_at":null,
               "progress":null,"error_message":"BrickLink antwortet nicht","user_id":null,"scheduled":true,"set_number":null}],
            "summary":[{"type":"images","status":"running","count":1}],
            "pauses":[{"type":"prices","until_at":"2026-10-30T12:00:00Z","reason":"Kontingent"}],
            "image_demand":7,
            "job_process":{"heartbeat":null,"age_seconds":null,"running":true}}"""
        val api = world.t.api
        val vm = MonitoringViewModel(testManagementRepository(api), testAccountRepository(api), world.t.messages, SavedStateHandle())
        runBlocking { vm.loadBackground() }
        val events = CacheEvents({}, {}, { _, _ -> }, {}, {}, {}, { _, _, _ -> })
        val background = vm.background.value
        studio.show("background-work", dark = dark, device = device, wait = false) {
            // Wi-Fi allowed, the others not: both switch positions in the image.
            MonitoringScreen(
                MonitoringState(
                    MonitoringUiState(),
                    background,
                    ManagementUiState(),
                    mapOf(PrewarmNetwork.WIFI to true),
                    Design.CLASSIC,
                    0L
                ),
                vm,
                events
            )
        }
        studio.pause()
        studio.photo("background-work", dark = dark, device = device)
    }

    @Test fun backgroundWorkPhone() = backgroundPhoto(false, "phone")

    @Test fun backgroundWorkTabletDark() = backgroundPhoto(true, "tablet")
}
