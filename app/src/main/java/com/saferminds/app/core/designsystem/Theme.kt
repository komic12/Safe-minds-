package com.saferminds.app.core.designsystem

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private var darkPaletteEnabled by mutableStateOf(false)

private fun paletteColor(light: Color, dark: Color) =
    if (darkPaletteEnabled) dark else light

val Navy get() = paletteColor(Color(0xFF062A4B), Color(0xFFE7F0F5))
val DeepBlue get() = paletteColor(Color(0xFF075A86), Color(0xFF73BCEB))
val Cyan get() = paletteColor(Color(0xFF00D7E7), Color(0xFF55DCE6))
val Aqua get() = paletteColor(Color(0xFF1CCFC4), Color(0xFF62D8CE))
val PaleCyan get() = paletteColor(Color(0xFFE9FBFC), Color(0xFF1B343E))
val CardBlue get() = paletteColor(Color(0xFFF1FBFF), Color(0xFF1A2C36))
val Ink get() = paletteColor(Color(0xFF183248), Color(0xFFE2EBF0))
val MutedInk get() = paletteColor(Color(0xFF668092), Color(0xFFB0C0C9))
val Success get() = paletteColor(Color(0xFF18B986), Color(0xFF67D7B1))
val Warning = Color(0xFFF2C94C)
val Alert get() = paletteColor(Color(0xFFE94B5F), Color(0xFFFF8292))
val ChatOutgoing get() = paletteColor(Color(0xFFD9FDD3), Color(0xFF214B37))

private val SaferMindsColors = lightColorScheme(
    primary = DeepBlue,
    onPrimary = Color.White,
    secondary = Aqua,
    onSecondary = Navy,
    tertiary = Cyan,
    background = Color(0xFFF5FBFC),
    surface = Color.White,
    onBackground = Ink,
    onSurface = Ink,
    surfaceVariant = PaleCyan,
    onSurfaceVariant = MutedInk,
    error = Alert
)

private val SaferMindsDarkColors = darkColorScheme(
    primary = Color(0xFF73BCEB),
    onPrimary = Color(0xFF062A4B),
    secondary = Color(0xFF62D8CE),
    onSecondary = Color(0xFF062A4B),
    tertiary = Color(0xFF55DCE6),
    background = Color(0xFF101B22),
    surface = Color(0xFF17242D),
    onBackground = Color(0xFFE2EBF0),
    onSurface = Color(0xFFE2EBF0),
    surfaceVariant = Color(0xFF1B343E),
    onSurfaceVariant = Color(0xFFB0C0C9),
    error = Color(0xFFFF8292)
)

val LocalDarkMode = compositionLocalOf { false }
val LocalSetDarkMode = compositionLocalOf<(Boolean) -> Unit> { {} }

val SaferMindsShapes = androidx.compose.material3.Shapes(
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(20.dp),
    large = RoundedCornerShape(28.dp)
)

private val SaferMindsTypography = Typography().run {
    copy(
        headlineLarge = headlineLarge.copy(fontWeight = FontWeight.Bold),
        headlineMedium = headlineMedium.copy(fontWeight = FontWeight.Bold),
        titleLarge = titleLarge.copy(fontWeight = FontWeight.Bold),
        titleMedium = titleMedium.copy(fontWeight = FontWeight.SemiBold),
        labelLarge = labelLarge.copy(fontWeight = FontWeight.Bold)
    )
}

@Composable
fun SaferMindsTheme(
    darkTheme: Boolean = false,
    content: @Composable () -> Unit
) {
    SideEffect { darkPaletteEnabled = darkTheme }
    MaterialTheme(
        colorScheme = if (darkTheme) SaferMindsDarkColors else SaferMindsColors,
        typography = SaferMindsTypography,
        shapes = SaferMindsShapes,
        content = content
    )
}
