package com.aiyu.tasker.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/* The palette of the desktop client (`src/client/styles.css`), sorted into the roles of Material 3. */

internal val LightColors = lightColorScheme(
    primary = Color(0xFF1F6350), onPrimary = Color.White,
    primaryContainer = Color(0xFFDCEBE5), onPrimaryContainer = Color(0xFF123F32),
    inversePrimary = Color(0xFF74C2A8),
    secondary = Color(0xFF55605C), onSecondary = Color.White,
    secondaryContainer = Color(0xFFDCEBE5), onSecondaryContainer = Color(0xFF17201D),
    tertiary = Color(0xFF8E5C0E), onTertiary = Color.White,
    tertiaryContainer = Color(0xFFF4E6CB), onTertiaryContainer = Color(0xFF543504),
    error = Color(0xFFB23A2A), onError = Color.White,
    errorContainer = Color(0xFFF8E1DC), onErrorContainer = Color(0xFF7A2014),
    background = Color.White, onBackground = Color(0xFF17201D),
    surface = Color.White, onSurface = Color(0xFF17201D),
    surfaceVariant = Color(0xFFE9EDED), onSurfaceVariant = Color(0xFF55605C),
    surfaceTint = Color(0xFF1F6350),
    surfaceBright = Color.White, surfaceDim = Color(0xFFDFE4E3),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF7F9F9),
    surfaceContainer = Color(0xFFF0F2F2), surfaceContainerHigh = Color(0xFFE9EDED),
    surfaceContainerHighest = Color(0xFFE2E7E6),
    outline = Color(0xFF76807C), outlineVariant = Color(0xFFDFE4E3),
    inverseSurface = Color(0xFF212627), inverseOnSurface = Color(0xFFE6EAE8),
)

internal val DarkColors = darkColorScheme(
    primary = Color(0xFF74C2A8), onPrimary = Color(0xFF0F211B),
    primaryContainer = Color(0xFF21413A), onPrimaryContainer = Color(0xFFBFE6D8),
    inversePrimary = Color(0xFF1F6350),
    secondary = Color(0xFFA5AFAB), onSecondary = Color(0xFF141718),
    secondaryContainer = Color(0xFF21413A), onSecondaryContainer = Color(0xFFE6EAE8),
    tertiary = Color(0xFFE6AE58), onTertiary = Color(0xFF2A1C04),
    tertiaryContainer = Color(0xFF382C15), onTertiaryContainer = Color(0xFFF3D7A4),
    error = Color(0xFFE57A66), onError = Color(0xFF2E0D07),
    errorContainer = Color(0xFF3A201B), onErrorContainer = Color(0xFFF6C3B9),
    background = Color(0xFF1A1E1F), onBackground = Color(0xFFE6EAE8),
    surface = Color(0xFF1A1E1F), onSurface = Color(0xFFE6EAE8),
    surfaceVariant = Color(0xFF2A3031), onSurfaceVariant = Color(0xFFA5AFAB),
    surfaceTint = Color(0xFF74C2A8),
    surfaceBright = Color(0xFF363D3E), surfaceDim = Color(0xFF141718),
    surfaceContainerLowest = Color(0xFF141718), surfaceContainerLow = Color(0xFF1E2324),
    surfaceContainer = Color(0xFF212627), surfaceContainerHigh = Color(0xFF2A3031),
    surfaceContainerHighest = Color(0xFF333A3B),
    outline = Color(0xFF818B88), outlineVariant = Color(0xFF2F3637),
    inverseSurface = Color(0xFFE6EAE8), inverseOnSurface = Color(0xFF17201D),
)

/** What Material has no role for: the colours a status, a priority or a label speaks with. */
@Immutable
data class TaskColors(
    val ok: Color,
    val info: Color,
    val checklist: Color,
    val unclear: Color,
    val unclearSoft: Color,
    val onUnclearSoft: Color,
    val prio1: Color,
    val prio2: Color,
    val prio3: Color,
    val dark: Boolean,
)

internal val LightTaskColors = TaskColors(
    ok = Color(0xFF2F7D4F), info = Color(0xFF2F6FB2), checklist = Color(0xFFC9951C),
    unclear = Color(0xFF6F5AA6), unclearSoft = Color(0xFFE7E0F4), onUnclearSoft = Color(0xFF45366F),
    prio1 = Color(0xFFB23A2A), prio2 = Color(0xFFA86C12), prio3 = Color(0xFF7C8580), dark = false,
)
internal val DarkTaskColors = TaskColors(
    ok = Color(0xFF6CC08C), info = Color(0xFF6FA8DC), checklist = Color(0xFFE6AE58),
    unclear = Color(0xFFAE9BE0), unclearSoft = Color(0xFF2C2540), onUnclearSoft = Color(0xFFD9CEF6),
    prio1 = Color(0xFFE57A66), prio2 = Color(0xFFE6AE58), prio3 = Color(0xFF8C9590), dark = true,
)

internal val LocalTaskColors = staticCompositionLocalOf { LightTaskColors }

val MaterialTheme.taskColors: TaskColors
    @Composable @ReadOnlyComposable get() = LocalTaskColors.current

/** The same name has the same hue everywhere, as `tagHue` in `src/client/ui/colors.ts`. */
fun tagHue(tag: String): Int = tag.fold(0) { h, c -> (h * 31 + c.code) % 360 }

/** Fill and text of a label. */
@Composable
@ReadOnlyComposable
fun tagColors(tag: String): Pair<Color, Color> {
    val hue = tagHue(tag).toFloat()
    val dark = LocalTaskColors.current.dark
    return Color.hsl(hue, 0.45f, if (dark) 0.21f else 0.91f) to Color.hsl(hue, 0.45f, if (dark) 0.80f else 0.30f)
}

/** `#2f7d4f` as the server stores it. */
fun hexColor(hex: String?): Color =
    runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(Color.Gray)
