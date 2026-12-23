package ch.brickinventoryapp.app

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.app.di.ScreenOffReceiver
import ch.brickinventoryapp.app.di.UnlockReceiver
import ch.brickinventoryapp.dataremote.device.TokenAdoption
import ch.brickinventoryapp.dataremote.di.Scopes
import ch.brickinventoryapp.model.util.LockWipe
import dagger.Lazy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * Screen off and unlocking: with a secure lock screen the secrets leave memory when the screen goes off and come
 * back after unlocking. Without a lock screen the Keystore hands them out anyway, so dropping them would only cost
 * reloading.
 *
 * Counter-checks:
 *   A  ScreenOffReceiver without the isDeviceSecure check → red „without a lock screen the secrets stay …“
 *   B  UnlockReceiver not restoring → red „with a lock screen the secrets leave on screen off and return on unlock“
 */
@RunWith(RobolectricTestRunner::class)
class ScreenLockReceiversTest {

    private val ctx = ApplicationProvider.getApplicationContext<Context>()
    private val lockWipe = LockWipe()
    private var wiped = 0
    private var restored = 0

    // The follow-up jobs (token level, widget) are their own concern; a finished scope leaves them out.
    private val scopes = Scopes(CoroutineScope(Job().apply { cancel() }), Dispatchers.Unconfined, Dispatchers.Unconfined)
    private val unusedAdoption = Lazy<TokenAdoption> { error("not reached in a finished scope") }

    init {
        lockWipe.register(wipe = { wiped++ }, restore = { restored++ })
    }

    private fun secure(on: Boolean) = shadowOf(ctx.getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(on)

    @Test
    fun `with a lock screen the secrets leave on screen off and return on unlock`() {
        secure(true)
        ScreenOffReceiver(Lazy { lockWipe }).onReceive(ctx, Intent(Intent.ACTION_SCREEN_OFF))
        assertEquals(1, wiped)
        UnlockReceiver(Lazy { lockWipe }, scopes, unusedAdoption).onReceive(ctx, Intent(Intent.ACTION_USER_PRESENT))
        assertEquals(1, restored)
    }

    @Test
    fun `without a lock screen the secrets stay on screen off`() {
        secure(false)
        ScreenOffReceiver(Lazy { lockWipe }).onReceive(ctx, Intent(Intent.ACTION_SCREEN_OFF))
        assertEquals(0, wiped)
    }
}
