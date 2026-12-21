package ch.brickinventoryapp.dataremote.device

import android.app.Activity

/**
 * The activity a tapped notification opens. The data layer does not know the app;
 * the app passes its class in via Hilt (di/AppModule.kt).
 */
public class StartDestination(public val activity: Class<out Activity>)
