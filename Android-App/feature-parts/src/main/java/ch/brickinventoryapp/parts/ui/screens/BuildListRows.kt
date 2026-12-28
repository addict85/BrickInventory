package ch.brickinventoryapp.parts.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.parts.ui.ColorGroup
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.NumberStepper
import ch.brickinventoryapp.ui.components.ProductImage
import ch.brickinventoryapp.ui.components.StepperTexts
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.partName
import ch.brickinventoryapp.ui.components.rememberImageRequest
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.LocalStatusColors
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.colorFromHex
import ch.brickinventoryapp.ui.theme.windowSurface
import ch.brickinventoryapp.ui.util.fmtInt
import coil3.ImageLoader

/** PDF of the finished list; an error comes as a dialog. The export runs in the ViewModel. */
@Composable
internal fun PdfButton(exportRunning: Boolean, pdfError: String?, onExport: () -> Unit, onErrorSeen: () -> Unit) {
    if (pdfError != null) {
        val title = stringResource(R.string.partslist_pdf_error_title)
        androidx.compose.material3.AlertDialog(
            containerColor = windowSurface(),
            onDismissRequest = onErrorSeen,
            modifier = Modifier.semantics { paneTitle = title },
            confirmButton = { TextButton(onClick = onErrorSeen) { Text(stringResource(R.string.common_ok)) } },
            title = { Text(title, Modifier.semantics { heading() }) },
            text = { Text(pdfError) }
        )
    }
    // Outlined like every secondary action: the tinted surface was barely visible above the background in the light theme.
    OutlinedButton(
        onClick = onExport,
        enabled = !exportRunning,
        colors = secondaryButtonColors(),
        border = secondaryButtonBorder(!exportRunning),
    ) {
        // Only the icon turns into a spinner, the label stays (as above).
        if (exportRunning) {
            CircularProgressIndicator(
                Modifier.size(16.dp),
                strokeWidth = 2.dp
            )
        } else {
            Icon(Icons.Default.PictureAsPdf, null, Modifier.size(withFont(16.dp)))
        }
        Spacer(Modifier.width(Spacing.tiny))
        Text(stringResource(R.string.common_pdf))
    }
}

/** Header of a color group: color dot, name and how many parts and types it has; [colorName] null = minifigures. */
@Composable
internal fun ColorGroupsHeader(colorName: String?, colorParts: List<PlPart>) {
    val quantities = androidx.compose.ui.platform.LocalResources.current
    val color = colorTranslator()
    Row(verticalAlignment = Alignment.CenterVertically) {
        val hex = colorParts.first().colorHex
        if (hex != null && !colorParts.first().isFig) {
            Box(
                Modifier.size(14.dp).clip(CircleShape)
                    .background(colorFromHex(hex) ?: Color.Gray)
            )
            Spacer(Modifier.width(6.dp))
        }
        val displayName = when {
            colorName == null -> stringResource(R.string.detail_minifigs)
            colorName.isEmpty() -> stringResource(R.string.partslist_no_color)
            else -> color(colorName)
        }
        Text(
            displayName,
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary
        )
        Spacer(Modifier.width(Spacing.small))
        // Agreement with %2$d (the types) — %1$d carries
        // only an "×" and no word.
        Text(
            quantities.getQuantityString(
                R.plurals.partslist_group_summary,
                colorParts.size,
                colorParts.sumOf { it.quantity },
                colorParts.size
            ),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
    HorizontalDivider(Modifier.padding(top = Spacing.tiny), color = MaterialTheme.colorScheme.primaryContainer)
}

@Composable
internal fun PartListRow(
    part: PlPart,
    serverUrl: String,
    imageLoader: ImageLoader,
    /** Corrects what is there; null while nothing is known about it yet. */
    onPresent: ((PartialKey, Int) -> Unit)? = null,
) {
    val edit: (@Composable () -> Unit)? = onPresent?.takeIf { part.present != null }?.let { { PresentStepper(part, it) } }
    val below = largeFont()
    // part.imageUrl is already resolved (ui/PartList.kt); a second
    // resolveThumbUrl() would wrap the proxy address a second time. Only a relative path
    // gets the server prepended.
    val imgUrl = remember(part.imageUrl, serverUrl) {
        part.imageUrl?.let { url ->
            if (url.startsWith("/")) "$serverUrl$url" else url
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(vertical = Spacing.tiny),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        // Image
        ProductImage(
            model = rememberImageRequest(imgUrl),
            imageLoader = imageLoader,
            contentDescription = part.partName,
            modifier = Modifier.size(48.dp).clip(MaterialTheme.shapes.small),
            contentScale = ContentScale.Fit,
            fallbackSize = 24.dp,
        )
        // Info
        Column(Modifier.weight(1f)) {
            // BL-ID (primary) and RB-ID (secondary)
            val displayId = part.blPartNumber ?: part.partNumber
            // Not tappable on its own, hence not in the color of links (as on the set tile).
            Text(
                displayId,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontWeight = FontWeight.SemiBold
            )
            if (part.blPartNumber != null && part.blPartNumber != part.partNumber) {
                Text(
                    stringResource(R.string.partslist_rb_prefix, part.partNumber),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Text(
                partName(part.partName),
                style = MaterialTheme.typography.bodySmall,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            QuantitiesPills(part, edited = edit != null)
            // Beside the text there is no room for both at large font.
            if (below) edit?.invoke()
        }
        if (!below) edit?.invoke()
    }
}

@Composable
private fun PresentStepper(part: PlPart, onPresent: (PartialKey, Int) -> Unit) {
    val present = part.present ?: 0
    val name = "${part.blPartNumber ?: part.partNumber} ${partName(part.partName)}"
    val label = stringResource(R.string.partslist_have)
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        // The field says the same with the part's number; read aloud alone, the word would hang in the air.
        Text(
            label,
            Modifier.clearAndSetSemantics {},
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        NumberStepper(
            present,
            max = part.quantity,
            StepperTexts(
                name = "$label: $name",
                state = stringResource(R.string.partslist_have_state, fmtInt(present), fmtInt(part.quantity)),
                fewer = stringResource(R.string.partslist_have_fewer, name),
                more = stringResource(R.string.partslist_have_more, name),
            ),
            onValue = { onPresent(part.key, it) },
        )
    }
}

/**
 * What the list needs and what is in stock, spelled out instead of "×12" and "✓ 8":
 * without a legend nobody could read which number was which. Below the name instead of next to it,
 * so that at large font the name does not shrink to one word per line.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuantitiesPills(part: PlPart, edited: Boolean) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(Spacing.tiny),
        verticalArrangement = Arrangement.spacedBy(Spacing.tiny)
    ) {
        // Neutral: a tint here (red for minifigures in the default look) read as „missing“.
        Pill(
            stringResource(R.string.partslist_needed, fmtInt(part.quantity)),
            MaterialTheme.colorScheme.surfaceVariant,
            MaterialTheme.colorScheme.onSurfaceVariant
        )
        // The number beside says how many are there; the pill what that means.
        if (edited) {
            if (part.missing > 0) {
                Pill(
                    missingText(part.missing),
                    MaterialTheme.colorScheme.errorContainer,
                    MaterialTheme.colorScheme.onErrorContainer,
                    Icons.Default.Warning
                )
            }
            return@FlowRow
        }
        // Green if it is enough, otherwise red with the shortfall: "can I build this?" at a glance.
        part.present?.let { have ->
            val suffices = have >= part.quantity
            Pill(
                if (suffices) {
                    stringResource(R.string.partslist_present, fmtInt(have))
                } else {
                    stringResource(R.string.partslist_present_of, fmtInt(have), fmtInt(part.quantity))
                },
                if (suffices) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.errorContainer,
                if (suffices) LocalStatusColors.current.success else MaterialTheme.colorScheme.onErrorContainer,
                // The sign too, not only the color: red and green look alike to some.
                if (suffices) Icons.Default.Check else Icons.Default.Warning,
            )
        }
    }
}

@Composable
private fun Pill(text: String, surface: Color, font: Color, sign: ImageVector? = null) {
    // The outline carries the color where the ground is the row's own.
    val edge = if (sign == null) null else BorderStroke(1.dp, font.copy(alpha = 0.5f))
    Surface(color = surface, contentColor = font, shape = MaterialTheme.shapes.small, border = edge) {
        Row(
            Modifier.padding(horizontal = Spacing.small, vertical = Spacing.hairline),
            Arrangement.spacedBy(Spacing.tiny),
            Alignment.CenterVertically
        ) {
            if (sign != null) Icon(sign, null, Modifier.size(withFont(14.dp)))
            Text(text, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
        }
    }
}

/** The legend above the list, once the stock has been entered. */
@Composable
internal fun BuildListsLegend() {
    Text(
        stringResource(R.string.partslist_legend),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
}

/**
 * Parts by color, minifigures as their own group at the end (key null): they have
 * no color and otherwise stood between the parts under „(Keine Farbe)“.
 */
internal fun buildListsGroups(parts: List<PlPart>): List<ColorGroup> {
    val afterNumber = Comparator<PlPart> { a, b ->
        comparePartNumbers(a.blPartNumber ?: a.partNumber, b.blPartNumber ?: b.partNumber)
    }
    val (figures, parts) = parts.partition { it.isFig }
    val colors = parts.groupBy { it.colorName }.entries
        .sortedWith(compareBy(plColorCollator) { it.key })
        .map { (color, list) -> ColorGroup(color, list.sortedWith(afterNumber)) }
    return if (figures.isEmpty()) colors else colors + ColorGroup(null, figures.sortedWith(afterNumber))
}

// PartListViewModel.exportPartsPdf runs the PDF export via a WorkManager worker.
