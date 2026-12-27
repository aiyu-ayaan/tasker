package com.aiyu.tasker.editor

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextGeometricTransform
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.aiyu.tasker.engine.text.*
import com.aiyu.tasker.ui.theme.noteColour
import kotlinx.serialization.json.jsonPrimitive

internal fun Span.text(key: String): String = attrs[key]?.jsonPrimitive?.content.orEmpty()

/** Shows marks as they look, behind each `$142` the title of what it stands for, and links to pages with the title these have now. */
internal class LineLook(private val line: Line, private val colors: ColorScheme, private val services: EditorServices, private val equations: List<Placed> = emptyList()) : VisualTransformation {
    /** Where something else is shown than what is in the text: the letters from [from] to [to] in the field, and what replaces them. */
    private class Extra(val from: Int, val to: Int, val shown: String)
    private val extra: List<Extra> = (line.spans.mapNotNull { s ->
        when (s.type) {
            "ref" -> services.refTitle(s.text("n").toInt())?.let { Extra(s.to + 1, s.to + 1, " ${it.title}") }
            "linked" -> Extra(s.to + 1, s.to + 1, " $${s.text("ref")}")
            "link" -> s.text("href").let { h ->
                pageIdOf(h)?.let(services::page)?.let { "${it.icon.ifEmpty { "📄" }} ${it.title}" }
                    ?: personIdOf(h)?.let { id -> services.person(id)?.let { "@${it.name}" } ?: line.text.substring(s.from, s.to) }
                    // Room on both sides, as on a button.
                    ?: buttonOf(h)?.let { "\u00A0${line.text.substring(s.from, s.to)}\u00A0" }
            }?.let { Extra(s.from + 1, s.to + 1, it) }
            else -> null
        }
        // The arrow of a toggle stands where the bullet would; a column shows no sign at all.
    } + listOfNotNull(Extra(1, 1 + line.sign, "").takeIf { line.sign > 0 })
        // A drawn equation is one blank as wide as its picture, over its source and both `$`.
        + equations.map { Extra(it.span.from, it.span.to + 2, "\u00A0") }).sortedBy { it.from }

    /** Between the field and what is shown. */
    val mapping = object : OffsetMapping {
        override fun originalToTransformed(offset: Int) = offset + extra.sumOf { if (it.to <= offset) it.shown.length - (it.to - it.from) else if (it.from < offset) it.shown.length - (offset - it.from) else 0 }
        override fun transformedToOriginal(offset: Int): Int {
            var out = offset
            for (e in extra) if (e.from < out || e.shown.isEmpty() && e.from == out) out = if (out >= e.from + e.shown.length) out - e.shown.length + (e.to - e.from) else e.to
            return out
        }
    }

    private val addresses = line.addresses
    private val coloured = if (line.type == "code_block" && !line.isMath) codeColours(line.text, line.params) else emptyList()

    private fun styleOf(kind: CodeKind): SpanStyle {
        val dark = colors.surface.luminance() < .5f
        return when (kind) {
            CodeKind.Comment -> SpanStyle(color = noteColour("gray", false, dark), fontStyle = FontStyle.Italic)
            CodeKind.Text -> SpanStyle(color = noteColour("green", false, dark))
            CodeKind.Number -> SpanStyle(color = noteColour("orange", false, dark))
            CodeKind.Keyword -> SpanStyle(color = noteColour("purple", false, dark))
        }
    }

    override fun filter(text: AnnotatedString): TransformedText {
        // The field can be a letter ahead of the line for a moment.
        if (text.text != START + line.text) return TransformedText(text, OffsetMapping.Identity)
        // A picture is shown below its line. It keeps its place in the text, but takes no room there.
        val own = StringBuilder(text.text).apply { for (p in line.spans) if (p.type == "image") setCharAt(p.from + 1, '\u200B') }
        val shown = buildAnnotatedString {
            var at = 0
            for (e in extra) { append(own.substring(at, e.from)); append(e.shown); at = e.to }
            append(own.substring(at).replace('\uFFFC', '▣'))
            fun style(s: SpanStyle, from: Int, to: Int) = addStyle(s, mapping.originalToTransformed(from + 1).coerceAtMost(length), mapping.originalToTransformed(to + 1).coerceAtMost(length))
            for (s in line.spans + addresses) style(styleOf(s), s.from, s.to)
            for (c in coloured) style(styleOf(c.kind), c.from, c.to)
            for (m in line.math) {
                style(SpanStyle(fontFamily = FontFamily.Serif, fontStyle = FontStyle.Italic, background = colors.tertiaryContainer, color = colors.onTertiaryContainer), m.from, m.to)
                for (sign in listOf(m.from - 1, m.to)) style(SpanStyle(color = colors.outline), sign, sign + 1)
            }
            for (q in equations) addStyle(SpanStyle(color = Color.Transparent, background = Color.Transparent, textGeometricTransform = TextGeometricTransform(q.stretch)), placeOf(q), placeOf(q) + 1)
        }
        return TransformedText(shown, mapping)
    }

    private fun styleOf(s: Span): SpanStyle = when (s.type) {
        "strong" -> SpanStyle(fontWeight = FontWeight.Bold)
        "em" -> SpanStyle(fontStyle = FontStyle.Italic)
        "strike" -> SpanStyle(textDecoration = TextDecoration.LineThrough)
        "code" -> SpanStyle(fontFamily = FontFamily.Monospace, background = colors.surfaceContainerHighest)
        "link" -> s.text("href").let { h ->
            val colour = colourOf(h)
            when {
                colour != null -> noteColour(colour.name, colour.back, colors.surface.luminance() < .5f).let { if (colour.back) SpanStyle(background = it) else SpanStyle(color = it) }
                buttonOf(h) != null -> SpanStyle(background = colors.primary, color = colors.onPrimary, fontWeight = FontWeight.Medium)
                personIdOf(h) != null -> SpanStyle(background = colors.secondaryContainer, color = colors.onSecondaryContainer)
                isOwnAddress(h) -> SpanStyle()
                else -> SpanStyle(color = colors.primary, textDecoration = TextDecoration.Underline)
            }
        }
        "linked" -> SpanStyle(background = colors.tertiaryContainer, color = colors.onTertiaryContainer)
        "ref" -> SpanStyle(
            color = colors.onPrimaryContainer, background = colors.primaryContainer,
            textDecoration = if (services.refTitle(s.text("n").toInt())?.done == true) TextDecoration.LineThrough else null,
        )
        else -> SpanStyle()
    }

    /** Where the blank of an equation stands in what is shown. */
    fun placeOf(equation: Placed) = mapping.originalToTransformed(equation.span.from)

    /** The span at a place in what is shown, if a tap on it leads somewhere. */
    fun spanAt(shown: Int): Span? {
        val at = mapping.transformedToOriginal(shown) - 1
        return (line.spans.filter { it.type == "ref" || it.type == "linked" || it.type == "link" && it.text("href").let { h -> !isOwnAddress(h) || buttonOf(h) != null } } + addresses + line.math).firstOrNull { at >= it.from && (at < it.to || at == it.to && shown < mapping.originalToTransformed(it.to + 1)) }
    }
}
