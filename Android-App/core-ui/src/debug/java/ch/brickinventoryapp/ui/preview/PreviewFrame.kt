package ch.brickinventoryapp.ui.preview

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import ch.brickinventoryapp.model.address.AddressError
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.address.AddressView
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.ui.components.LocalAddressRules
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import coil3.ImageLoader
import java.lang.reflect.Proxy
import java.net.URI
import java.util.Locale

/**
 * The frame of every @Preview: the app's theme on its background and the composition
 * locals that MainActivity provides. Debug only, like the previews: release builds
 * carry neither sample data nor these stand-ins.
 */
@Composable
public fun PreviewFrame(dark: Boolean = false, design: Design = Design.CLASSIC, content: @Composable () -> Unit) {
    // Numbers and dates follow the device locale (appNumberLocale), which a preview's `locale = "de-rCH"`
    // does not set: the trash showed „Dec 20, 2026“ in a Swiss preview. The app sets it at start.
    Locale.setDefault(LocalConfiguration.current.locales[0])
    CompositionLocalProvider(LocalAddressRules provides PreviewAddressRules) {
        BrickInventoryManagerTheme(theme = design, dark = dark) {
            Surface(color = MaterialTheme.colorScheme.background) { content() }
        }
    }
}

/** An image loader without network: sample data carries no reachable addresses. */
@Composable
public fun previewImageLoader(): ImageLoader {
    val context = LocalContext.current
    return remember(context) { ImageLoader.Builder(context).build() }
}

/**
 * An Actions interface whose every function does nothing and answers with the type's zero
 * (false, 0, null). Screens only need the interface; a hand-written stub per screen would
 * have to follow every new action.
 */
public inline fun <reified T : Any> previewActions(): T = previewActions(T::class.java)

public fun <T : Any> previewActions(type: Class<T>): T = checkNotNull(type.cast(
    Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { proxy, method, args ->
        when (method.name) {
            "equals" -> proxy === args?.firstOrNull()
            "hashCode" -> System.identityHashCode(proxy)
            "toString" -> "previewActions(${type.simpleName})"
            else -> zero(method.returnType)
        }
    },
))

private fun zero(type: Class<*>): Any? = when (type) {
    java.lang.Boolean.TYPE -> false
    Integer.TYPE -> 0
    java.lang.Long.TYPE -> 0L
    java.lang.Float.TYPE -> 0f
    java.lang.Double.TYPE -> 0.0
    Unit::class.java -> Unit
    else -> null
}

/** Address rules for previews: https only, nothing leaves the app. */
private object PreviewAddressRules : AddressRules {
    override val development = false
    override fun normalize(input: String) = input.trim().let { if ("://" in it) it else "https://$it" }
    override fun addressError(serverUrl: String, development: Boolean) =
        if (normalize(serverUrl).startsWith("https://")) null else AddressError.PLAINTEXT
    override fun view(serverUrl: String): AddressView? =
        runCatching { URI(normalize(serverUrl)).host }.getOrNull()?.let { AddressView(it, normalize(serverUrl), false) }
    override fun plaintextLegacyStock(serverUrl: String, development: Boolean) = serverUrl.trim().startsWith("http://")
    override fun sameOrigin(a: String, b: String) = a == b
    override fun sameServer(a: String, b: String) = a == b
    override fun external(url: String?): String? = null
    override fun own(serverUrl: String, path: String): String? = null
    override fun inViewer(pdfUrl: String, serverUrl: String) = false
}
