package ch.brickinventoryapp.datasync.services.service

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.os.ProxyFileDescriptorCallback
import android.os.storage.StorageManager
import android.provider.OpenableColumns
import ch.brickinventoryapp.data.util.PartListGrants
import ch.brickinventoryapp.data.util.PartListVault
import ch.brickinventoryapp.data.util.readFromStorage
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.io.FileNotFoundException
import javax.inject.Inject

/**
 * Passes on the encrypted parts list without plaintext on disk (an Android component, so it lives with the
 * workers that export the list, not in the data layer):
 * a proxy descriptor reads from memory, the target app may seek in it.
 * Not exported; only whoever the chooser grants the right for this Uri may read.
 */
public class PartListsProvider : ContentProvider() {

    @EntryPoint
    @InstallIn(SingletonComponent::class)
    public interface Access {
        public fun partListVault(): PartListVault
    }

    private val reader by lazy { Handler(HandlerThread("part-list-reader").apply { start() }.looper) }

    override fun onCreate(): Boolean = true

    private fun vault(uri: Uri): Pair<PartListVault, Context> {
        val ctx = context ?: throw FileNotFoundException("No context")
        if (uri.path != "/$PART_LIST_NAME") throw FileNotFoundException("Unknown: $uri")
        return EntryPointAccessors.fromApplication(ctx, Access::class.java).partListVault() to ctx
    }

    private fun plaintext(uri: Uri): ByteArray {
        val (vault, ctx) = vault(uri)
        return vault.read(ctx.filesDir) ?: throw FileNotFoundException("No part list")
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw FileNotFoundException("Read only")
        val ctx = context ?: throw FileNotFoundException("No context")
        val memory = ctx.getSystemService(Context.STORAGE_SERVICE) as StorageManager
        return memory.openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, StorageFile(plaintext(uri)), reader)
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor {
        val (vault, ctx) = vault(uri)
        val size = vault.size(ctx.filesDir) ?: throw FileNotFoundException("No part list")
        val columns = projection?.toList() ?: listOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val values = columns.map {
            when (it) {
                OpenableColumns.DISPLAY_NAME -> PART_LIST_NAME
                OpenableColumns.SIZE -> size
                else -> null
            }
        }
        return MatrixCursor(columns.toTypedArray(), 1).apply { addRow(values) }
    }

    override fun getType(uri: Uri): String? = if (uri.path == "/$PART_LIST_NAME") "application/pdf" else null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0

    public companion object {
        /** The name under which the target app sees the parts list. */
        private const val PART_LIST_NAME = "teileliste.pdf"

        /**
         * Open the parts list, always via the system's chooser: it carries the whole inventory, and an
         * app registered as default for PDFs would otherwise get it unnoticed including read permission.
         */
        public fun selection(ctx: Context, title: String): Intent {
            val uri = partListUri(authority(ctx))
            val view = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/pdf")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            return Intent.createChooser(view, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        /**
         * Ends every read grant on the parts list once it is gone (deadline, sign-out). The chooser's grant
         * otherwise lives as long as the target app's task, and a list exported later would be readable through it.
         */
        public fun revokeGrants(ctx: Context) {
            val authority = runCatching { authority(ctx) }.getOrNull() ?: return
            ctx.revokeUriPermission(partListUri(authority), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

        private fun partListUri(authority: String): Uri =
            Uri.Builder().scheme("content").authority(authority).path(PART_LIST_NAME).build()

        // The authority is written only in the app manifest; reading it back keeps one source.
        private fun authority(ctx: Context): String {
            val pm = ctx.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(PackageManager.GET_PROVIDERS.toLong()))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(ctx.packageName, PackageManager.GET_PROVIDERS)
            }
            return info.providers.orEmpty().single { it.name == PartListsProvider::class.java.name }.authority
        }
    }
}

/** A plaintext in memory as a file; overwritten on closing. */
private class StorageFile(private val content: ByteArray) : ProxyFileDescriptorCallback() {
    override fun onGetSize(): Long = content.size.toLong()

    override fun onRead(offset: Long, size: Int, data: ByteArray): Int = readFromStorage(content, offset, size, data)

    override fun onRelease() = content.fill(0)
}

/** Sign-out in the data layer ends the chooser's grants through this, without knowing the provider. */
internal class ProviderGrants @Inject constructor(@param:ApplicationContext private val ctx: Context) : PartListGrants {
    override fun revoke() = PartListsProvider.revokeGrants(ctx)
}
