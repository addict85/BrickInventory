package ch.brickinventoryapp.data.cache

import java.io.File
import java.security.MessageDigest

/** Name of the area in the store: hashed, so that neither address nor token stand on disk. */
internal fun areaName(area: String): String =
    MessageDigest.getInstance("SHA-256").digest(area.toByteArray()).joinToString("") { "%02x".format(it) }.take(32)

/**
 * The former response cache (`api-*`) has lain fallow since the single store. It
 * held responses of an account; what nobody reads any more should not be left lying around.
 */
internal fun cleanOldResponseStore(vararg folder: File) {
    for (o in folder) o.listFiles()?.filter { it.isDirectory && it.name.startsWith("api-") }?.forEach { it.deleteRecursively() }
}
