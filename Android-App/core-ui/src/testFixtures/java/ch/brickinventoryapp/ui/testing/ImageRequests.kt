package ch.brickinventoryapp.ui.testing

import android.content.Context
import androidx.core.graphics.createBitmap
import coil3.ImageLoader
import coil3.asImage
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.ImageResult
import coil3.request.SuccessResult
import kotlinx.coroutines.Dispatchers

/**
 * An ImageLoader that answers every request with a blank bitmap and remembers the address: a
 * screen test sees which address a tile asked for, without network. On the main looper, so the
 * requests are in [addresses] once the composition is idle.
 */
class ImageRequests(context: Context) {
    val addresses = mutableListOf<String>()

    val loader: ImageLoader = ImageLoader.Builder(context).components {
        add(
            Interceptor { chain ->
                addresses += chain.request.data.toString()
                answer(chain)
            }
        )
    }.coroutineContext(Dispatchers.Main.immediate).interceptorCoroutineContext(Dispatchers.Main.immediate).build()

    private fun answer(chain: Interceptor.Chain): ImageResult =
        SuccessResult(
            image = createBitmap(4, 4).asImage(),
            request = chain.request,
            dataSource = DataSource.MEMORY_CACHE
        )
}
