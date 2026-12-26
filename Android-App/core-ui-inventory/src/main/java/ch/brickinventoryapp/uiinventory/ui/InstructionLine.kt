package ch.brickinventoryapp.uiinventory.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import java.net.URI

/**
 * One building instruction in a set's detail. The owner's detail and a share's guest draw it alike: the whole row
 * opens it, the icon on the right is only a hint. [trailing] sits beside the tappable row, not inside it, so a
 * mistap on the owner's delete button cannot open the instruction. Of the [address] only the host shows: where it
 * leads to matters, the path of a PDF tells nobody anything.
 */
@Composable
public fun InstructionLine(
    title: String,
    address: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    trailing: @Composable () -> Unit = {},
) {
    Row(
        modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.medium)
    ) {
        Row(
            Modifier
                .weight(1f)
                // clickable before padding: the padding belongs to the tap area and the ripple covers the row.
                .clickable(role = Role.Button, onClickLabel = stringResource(R.string.cd_instruction_open), onClick = onOpen)
                .heightIn(min = 48.dp)
                .padding(vertical = Spacing.tiny),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.medium)
        ) {
            PdfTile()
            Column(Modifier.weight(1f)) {
                Text(
                    title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    hostOf(address),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Box(Modifier.size(36.dp), Alignment.Center) {
                Icon(
                    Icons.AutoMirrored.Filled.OpenInNew,
                    null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
        trailing()
    }
}

/** The PDF icon at the front of the row; only a hint, not tappable on its own. */
@Composable
private fun PdfTile() {
    Surface(
        shape = Shapes.tile,
        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.5f),
        modifier = Modifier.size(38.dp)
    ) {
        Box(Modifier.fillMaxSize(), Alignment.Center) {
            Icon(
                Icons.Default.PictureAsPdf,
                null,
                tint = MaterialTheme.colorScheme.error,
                modifier = Modifier.size(20.dp)
            )
        }
    }
}

/** „lego.com“ of „https://www.lego.com/…/6555087.pdf“; whatever has no host stays as it is. */
private fun hostOf(address: String): String =
    runCatching { URI(address.trim()).host }.getOrNull()?.removePrefix("www.")?.takeIf { it.isNotEmpty() } ?: address
