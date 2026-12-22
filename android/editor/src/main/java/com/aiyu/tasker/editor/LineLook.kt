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
import kotlinx.serialization.json.jsonPrimitive

internal fun Span.text(key: String): String = attrs[key]?.jsonPrimitive?.content.orEmpty()

/** Shows marks as they look, and behind each `$142` the title of what it stands for. */
internal class LineLook(private val line: Line, private val colors: ColorScheme, private val services: EditorServices) : VisualTransformation {
    /** Where something is written that is not in the text: place in the field, and the letters. */
    private val extra: List<Pair<Int, String>> = line.spans.mapNotNull { s ->
        when (s.type) {
            "ref" -> services.refTitle(s.text("n").toInt())?.let { s.to + 1 to " ${it.title}" }
            "linked" -> s.to + 1 to " $${s.text("ref")}"
            else -> null
        }
    }.sortedBy { it.first }

    /** Between the field and what is shown. */
    val mapping = object : OffsetMapping {
        override fun originalToTransformed(offset: Int) = offset + extra.sumOf { (at, s) -> if (at <= offset) s.length else 0 }
        override fun transformedToOriginal(offset: Int): Int {
            var out = offset
            for ((at, s) in extra) if (at < out) out = maxOf(at, out - s.length)
            return out
        }
    }

    override fun filter(text: AnnotatedString): TransformedText {
        // The field can be a letter ahead of the line for a moment.
        if (text.text != START + line.text) return TransformedText(text, OffsetMapping.Identity)
        val shown = buildAnnotatedString {
            var at = 0
            for ((where, s) in extra) { append(text.text.substring(at, where)); append(s); at = where }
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
