package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import ch.brickinventoryapp.ui.util.fmtInt

/**
 * „n/max“ below a field with a length limit. Without it, typing past the limit just stopped, and
 * nothing said why; the field marks itself as an error once [length] reaches [max].
 */
@Composable
public fun LengthCount(length: Int, max: Int, modifier: Modifier = Modifier) {
    Text("${fmtInt(length)}/${fmtInt(max)}", modifier.fillMaxWidth(), textAlign = TextAlign.End)
}

/** Whether a field holding [length] of [max] characters is full; it then shows the error colour. */
public fun lengthFull(length: Int, max: Int): Boolean = length >= max
