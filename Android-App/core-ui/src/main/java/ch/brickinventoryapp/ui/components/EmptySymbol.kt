package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The icon above an empty state, always on the same round surface so empty states share one pattern. An
 * icon, not an emoji: emoji differ per manufacturer, ignore the theme and TalkBack reads their name.
 */
@Composable
public fun EmptySymbol(image: ImageVector, size: Dp = 40.dp) {
    Surface(
        shape = CircleShape,
        color = MaterialTheme.colorScheme.secondaryContainer,
        contentColor = MaterialTheme.colorScheme.onSecondaryContainer
    ) {
        Box(Modifier.size(size * 2), contentAlignment = Alignment.Center) {
            Icon(image, contentDescription = null, modifier = Modifier.size(size))
        }
    }
}
