package dev.argolf.phonecam.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object PhoneCamColors {
  val background = Color(0xFF08121D)
  val surface = Color(0xFF0F2233)
  val accent = Color(0xFF7DD3FC)
}

private val PhoneCamColorScheme = darkColorScheme(
  primary = Color(0xFF7DD3FC),
  onPrimary = Color(0xFF08121D),
  secondary = Color(0xFF4ADE80),
  background = PhoneCamColors.background,
  surface = PhoneCamColors.surface,
  onBackground = Color(0xFFE2E8F0),
  onSurface = Color(0xFFE2E8F0),
)

@Composable
fun PhoneCamTheme(content: @Composable () -> Unit) {
  MaterialTheme(colorScheme = PhoneCamColorScheme, content = content)
}
