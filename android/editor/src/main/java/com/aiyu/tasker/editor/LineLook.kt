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
import com.aiyu.tasker.engine.text.Line
import com.aiyu.tasker.engine.text.Span
import com.aiyu.tasker.engine.text.pageIdOf
import com.aiyu.tasker.engine.text.toggle
import kotlinx.serialization.json.jsonPrimitive

internal fun Span.text(key: String): String = attrs[key]?.jsonPrimitive?.content.orEmpty()

/** Shows marks as they look, behind each `$142` the title of what it stands for, and links to pages with the title these have now. */
internal class LineLook(private val line: Line, private val colors: ColorScheme, private val services: EditorServices) : VisualTransformation {
    /** Where something else is shown than what is in the text: the letters from [from] to [to] in the field, and what replaces them. */
    private class Extra(val from: Int, val to: Int, val shown: String)
    private val extra: List<Extra> = (line.spans.mapNotNull { s ->
        when (s.type) {
            "ref" -> services.refTitle(s.text("n").toInt())?.let { Extra(s.to + 1, s.to + 1, " ${it.title}") }
            "linked" -> Extra(s.to + 1, s.to + 1, " $${s.text("ref")}")
            "link" -> pageIdOf(s.text("href"))?.let(services::page)?.let { Extra(s.from + 1, s.to + 1, "${it.icon.ifEmpty { "📄" }} ${it.title}") }
            else -> null
        }
        // The arrow of a toggle stands where the bullet would.
    } + listOfNotNull(line.toggle?.let { Extra(1, 3, "") })).sortedBy { it.from }

    /** Between the field and what is shown. */
    val mapping = object : OffsetMapping {
        override fun originalToTransformed(offset: Int) = offset + extra.sumOf { if (it.to <= offset) it.shown.length - (it.to - it.from) else if (it.from < offset) it.shown.length - (offset - it.from) else 0 }
        override fun transformedToOriginal(offset: Int): Int {
            var out = offset
            for (e in extra) if (e.from < out || e.shown.isEmpty() && e.from == out) out = if (out >= e.from + e.shown.length) out - e.shown.length + (e.to - e.from) else e.to
            return out
        }
    }

    override fun filter(text: AnnotatedString): TransformedText {
        // The field can be a letter ahead of the line for a moment.
        if (text.text != START + line.text) return TransformedText(text, OffsetMapping.Identity)
        val shown = buildAnnotatedString {
            var at = 0
            for (e in extra) { append(text.text.substring(at, e.from)); append(e.shown); at = e.to }
            append(text.text.substring(at).replace('\uFFFC', '▣'))
            for (s in line.spans) {
                val from = mapping.originalToTransformed(s.from + 1)
                addStyle(styleOf(s), from.coerceAtMost(length), mapping.originalToTransformed(s.to + 1).coerceAtMost(length))
            }
        }
        return TransformedText(shown, mapping)
    }

    private fun styleOf(s: Span): SpanStyle = when (s.type) {
        "strong" -> SpanStyle(fontWeight = FontWeight.Bold)
        "em" -> SpanStyle(fontStyle = FontStyle.Italic)
        "strike" -> SpanStyle(textDecoration = TextDecoration.LineThrough)
        "code" -> SpanStyle(fontFamily = FontFamily.Monospace, background = colors.surfaceContainerHighest)
        "link" -> SpanStyle(color = colors.primary, textDecoration = TextDecoration.Underline)
        "linked" -> SpanStyle(background = colors.tertiaryContainer, color = colors.onTertiaryContainer)
        "ref" -> SpanStyle(
            color = colors.onPrimaryContainer, background = colors.primaryContainer,
            textDecoration = if (services.refTitle(s.text("n").toInt())?.done == true) TextDecoration.LineThrough else null,
        )
        else -> SpanStyle()
    }

    /** The span at a place in what is shown, if a tap on it leads somewhere. */
    fun spanAt(shown: Int): Span? {
        val at = mapping.transformedToOriginal(shown) - 1
        return line.spans.firstOrNull { (it.type == "ref" || it.type == "link" || it.type == "linked") && at >= it.from && (at < it.to || at == it.to && shown < mapping.originalToTransformed(it.to + 1)) }
    }
}
