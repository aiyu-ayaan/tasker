package com.aiyu.tasker.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.aiyu.tasker.ui.R

private val Weights = listOf(FontWeight.Normal, FontWeight.Medium, FontWeight.SemiBold, FontWeight.Bold)

private fun variable(upright: Int, italic: Int) = FontFamily(
    Weights.flatMap { w ->
        val at = FontVariation.Settings(FontVariation.weight(w.weight))
        listOf(Font(upright, w, variationSettings = at), Font(italic, w, FontStyle.Italic, variationSettings = at))
    },
)

private val JetBrains = variable(R.font.jetbrains_mono, R.font.jetbrains_mono_italic)
private val Grotesk = variable(R.font.schibsted_grotesk, R.font.schibsted_grotesk_italic)
private val Literata = variable(R.font.literata, R.font.literata_italic)
private val Plex = FontFamily(
    Font(R.font.plex_mono, FontWeight.Normal),
    Font(R.font.plex_mono_italic, FontWeight.Normal, FontStyle.Italic),
    Font(R.font.plex_mono_medium, FontWeight.Medium),
    Font(R.font.plex_mono_semibold, FontWeight.SemiBold),
    Font(R.font.plex_mono_bold, FontWeight.Bold),
)

/** Scripts that keep their joins and marks only without tight tracking. */
private val looseScripts = setOf(
    "ar", "ur", "hi", "mr", "gu", "kn", "ta", "bn", "te", "ml", "pa", "th", "ja", "ko", "zh",
)

/** Whether the Latin tight tracking is safe for [language]. */
internal fun tracked(language: String): Boolean = language !in looseScripts

/** Text one reads and writes at length, and code. */
@Immutable
data class ReadingType(val body: TextStyle, val mono: FontFamily)

internal val LocalReading = staticCompositionLocalOf { ReadingType(TextStyle.Default, FontFamily.Monospace) }

val MaterialTheme.reading: ReadingType
    @Composable @ReadOnlyComposable get() = LocalReading.current

/** `name` as in `Settings.font`. */
fun fontFamily(name: String, reading: Boolean = false): FontFamily = when (name) {
    "jetbrains" -> JetBrains
    "plex" -> Plex
    "grotesk" -> Grotesk
    "literata" -> if (reading) Literata else Grotesk
    else -> FontFamily.Default
}

internal fun readingType(name: String, spaced: Boolean = true): ReadingType {
    val mono = name == "jetbrains" || name == "plex"
    return ReadingType(
        body = TextStyle(
            fontFamily = fontFamily(name, reading = true),
            fontSize = if (mono) 15.sp else 17.sp,
            lineHeight = 1.6.em,
            letterSpacing = if (mono && spaced) (-0.02).em else 0.em,
        ),
        mono = if (name == "plex") Plex else JetBrains,
    )
}

/** A monospaced face runs wide, so it is set a little smaller and closer, as on the desktop. */
internal fun typography(name: String, spaced: Boolean = true): Typography {
    val family = fontFamily(name)
    val mono = name == "jetbrains" || name == "plex"
    val size = if (mono) 0.92f else 1f
    fun TextStyle.set(weight: FontWeight? = null, track: TextUnit? = null) = copy(
        fontFamily = family,
        fontWeight = weight ?: fontWeight,
        fontSize = fontSize * size,
        letterSpacing = track ?: if (mono && spaced) (-0.025).em else 0.em,
    )
    val tight = if (!spaced) 0.em else if (mono) (-0.05).em else (-0.02).em
    val t = Typography()
    return Typography(
        displayLarge = t.displayLarge.set(FontWeight.Bold, tight),
        displayMedium = t.displayMedium.set(FontWeight.Bold, tight),
        displaySmall = t.displaySmall.set(FontWeight.Bold, tight),
        headlineLarge = t.headlineLarge.set(FontWeight.Bold, tight),
        headlineMedium = t.headlineMedium.set(FontWeight.Bold, tight),
        headlineSmall = t.headlineSmall.set(FontWeight.Bold, tight),
        titleLarge = t.titleLarge.set(FontWeight.SemiBold, tight),
        titleMedium = t.titleMedium.set(FontWeight.SemiBold),
        titleSmall = t.titleSmall.set(FontWeight.SemiBold),
        bodyLarge = t.bodyLarge.set(),
        bodyMedium = t.bodyMedium.set(),
        bodySmall = t.bodySmall.set(),
        labelLarge = t.labelLarge.set(FontWeight.SemiBold),
        labelMedium = t.labelMedium.set(FontWeight.Medium),
        labelSmall = t.labelSmall.set(FontWeight.Medium),
    )
}

/** Counters stay in their column while they change. */
fun TextStyle.tabular(): TextStyle = copy(fontFeatureSettings = "tnum")
