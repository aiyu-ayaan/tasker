package com.aiyu.tasker.editor

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.aiyu.tasker.engine.logic.TermHit
import com.aiyu.tasker.engine.logic.addLinks
import com.aiyu.tasker.engine.logic.linkOf
import com.aiyu.tasker.engine.logic.shiftOver
import com.aiyu.tasker.engine.live.LivePage
import com.aiyu.tasker.engine.live.LivePageState
import com.aiyu.tasker.engine.live.Person
import com.aiyu.tasker.engine.text.*

/** Without a key for this long one is not typing. */
const val PAUSE_MS = 1000L

/** Stands before the text of each field: a keyboard says nothing when Backspace finds nothing to delete. */
internal const val START = "\u200B"

/** The page being written, and where one writes. Everything here happens on the main thread. */
internal class EditorState {
    var doc by mutableStateOf(DocNode("doc", content = listOf(DocNode("paragraph"))))
        private set
    var lines by mutableStateOf(linesOf(doc))
        private set
    var writable by mutableStateOf(false)
    /** Not a copy that is only there to be read, even while it cannot be written in yet. */
    var editable by mutableStateOf(false)
    var people by mutableStateOf<List<Person>>(emptyList())
    /** Words of the glossary, by the path of their line. */
    var hits by mutableStateOf<Map<List<Int>, List<TermHit>>>(emptyMap())
    /** The line one writes in, and what its field holds. */
    var path by mutableStateOf<List<Int>?>(null)
        private set
    var input by mutableStateOf(TextFieldValue(START))
        private set
    /** Counts up when a line should get the focus. */
    var focusCall by mutableIntStateOf(0)
        private set
    /** Marks chosen in the toolbar for what is typed next. */
    var pending by mutableStateOf<Set<String>?>(null)
        private set

    /** A selection that reaches over several lines, in the order of the page. The caret waits at its start. */
    var range by mutableStateOf<Pair<Caret, Caret>?>(null)
        private set
    /** What was selected when it began, and the text of the lines at its ends: others may change them. */
    private var pivot: Pair<Caret, Caret>? = null
    private var ends = "" to ""
    /** The line whose field really has the focus; `path` can be ahead of it. */
    var focusedOnce: List<Int>? = null
    var page: LivePage? = null
    /** Brings a line to the top of the screen, where the page scrolls. */
    var scrollTo: (List<Int>) -> Unit = {}
    var onMarkdown: (String) -> Unit = {}
    private var written: String? = null
    private var seen = -1

    /** When the last key arrived. */
    var typedAt by mutableLongStateOf(0)
        private set
    /**
     * To replace the text of a field restarts the keyboard, and keys that arrive meanwhile are lost. So while one types, the
     * field keeps its text and what others write in the same line comes in with [catchUp] at the next pause.
     */
    private val shown: String get() = input.text.removePrefix(START)
    val behind: Boolean get() = line?.let { it.text != shown } == true
    /** The line as its field shows it. */
    fun asShown(l: Line): Line = if (l.path != path || l.text == shown) l else l.copy(
        text = shown,
        spans = l.spans.map { it.copy(from = shiftOver(l.text, shown, it.from), to = shiftOver(l.text, shown, it.to)) }.filter { it.from < it.to },
    )
    fun catchUp() {
        val l = line ?: return
        if (l.text == shown) return
        val now = shown
        fun at(p: Int) = shiftOver(now, l.text, p) + 1
        input = TextFieldValue(START + l.text, TextRange(at(selection.start), at(selection.end)))
    }

    private class Step(val doc: DocNode, val caret: Caret?, val at: Long, val typing: Boolean)
    private val undone = ArrayDeque<Step>()
    private val done = ArrayDeque<Step>()

    val line: Line? get() = lines.find { it.path == path }
    /** The selection in terms of [Line.text]. */
    val selection: TextRange get() = input.selection.let { TextRange((it.min - 1).coerceAtLeast(0), (it.max - 1).coerceAtLeast(0)) }
    private val caret: Caret? get() = path?.let { Caret(it, shiftOver(shown, line?.text ?: shown, selection.end)) }

    /* -------------------------------------------------- From outside */

    fun load(text: String) {
        if (text == written) return
        written = text
        done.clear(); undone.clear()
        show(withTrailingLine(parseMarkdown(text)), caret)
    }

    fun absorb(state: LivePageState) {
        writable = state.canWrite && !state.full
        people = state.people
        val new = state.doc ?: return
        if (state.remote == seen) return
        seen = state.remote
        show(new, state.caret.takeIf { path != null })
    }

    /** Shows a page that did not come from one's own typing. */
    private fun show(new: DocNode, at: Caret?) {
        doc = new
        lines = linesOf(new)
        if (range?.let { textsAt(lines, it) != ends } == true) range = null
        val was = path ?: return
        val same = lines.find { it.path == at?.path }
        // The line is gone, after undoing for example. Without a place to write the bar would go too, and with it the way to redo.
        val target = same ?: lines.filter { it.type != "horizontal_rule" && it.type != "embed" }.let { l -> l.lastOrNull { !isAfter(it.path, was) } ?: l.firstOrNull() }
        if (target == null) { path = null; return }
        val moved = target.path != was
        val end = (if (same != null) at!!.offset.coerceAtMost(target.text.length) else target.text.length) + 1
        // Somebody else changed another line: the keyboard must not notice.
        val typing = System.currentTimeMillis() - typedAt < PAUSE_MS
        if (moved || input.text != START + target.text && !typing) input = TextFieldValue(START + target.text, TextRange(end))
        path = target.path
        if (moved) focusCall++
    }

    private fun isAfter(a: List<Int>, b: List<Int>): Boolean = (a zip b).firstOrNull { (x, y) -> x != y }?.let { (x, y) -> x > y } ?: (a.size > b.size)

    /* -------------------------------------------------- Changing */

    /** Addresses that are pasted into an empty line become entries of the list of links. */
    var savesLinks = false

    /** The lines in the order of the screen, where done entries stand last or not at all; `null`: as in the text. */
    var order: List<List<Int>>? = null

    /** Backspace never joins a line to one that is not right above it on the screen. */
    private fun backspace(doc: DocNode, at: List<Int>): Edited {
        val e = Edits.backspace(doc, at)
        val shown = order ?: return e
        val before = linesOf(doc)
        val i = before.indexOfFirst { it.path == at }
        val joins = i > 0 && before[i].text.isNotEmpty() && linesOf(e.doc).size < before.size
        // Ticked and open lines are sorted apart: joined, the words would move into a done entry.
        fun done(l: Line) = l.frames.any { it is Frame.Bullet && it.checked == true }
        val apart = joins && (shown.getOrNull(shown.indexOf(at) - 1) != before[i - 1].path || done(before[i - 1]) != done(before[i]))
        return if (apart) Edited(doc, Caret(at, 0)) else e
    }

    /** Changes the text as Markdown, in one step to undo. */
    fun edit(change: (String) -> String) = act { doc, _ ->
        val md = serializeMarkdown(doc)
        val next = change(md)
        Edited(if (next == md) doc else parseMarkdown(next), null)
    }

    /** `op` gets the page and the caret as they are when it is carried out. */
    fun act(typing: Boolean = false, op: (DocNode, Caret) -> Edited) {
        if (!writable) return
        range = null
        if (!typing) { typedAt = 0; catchUp() }
        val at = caret ?: Caret(lines.last().path, lines.last().text.length)
        val before = Step(doc, caret, System.currentTimeMillis(), typing)
        var e = op(doc, at)
        val live = page
        if (live != null) {
            // Somebody else was quicker: once more on what they wrote.
            var tries = 0
            while (!live.edit(e.doc, seen)) {
                if (tries++ > 5) return
                absorb(live.state.value)
                e = op(doc, caret ?: Caret(lines.last().path, lines.last().text.length))
            }
        } else if (e.doc != doc) {
            val last = done.lastOrNull()
            if (!(typing && last?.typing == true && before.at - lastTyped < 700)) done += before
            if (done.size > 200) done.removeFirst()
            undone.clear()
            lastTyped = before.at
        }
        take(e)
    }
    private var lastTyped = 0L

    private fun take(e: Edited, value: TextFieldValue? = null) {
        val ends = withTrailingLine(e.doc)
        val changed = ends != doc
        doc = ends
        if (changed) lines = linesOf(ends)
        pending = e.marks
        val c = e.caret
        if (c != null) {
            val text = lines.first { it.path == c.path }.text
            val other = c.path != path
            path = c.path
            input = value ?: TextFieldValue(START + text, TextRange(c.offset + 1))
            if (other) focusCall++
        } else line?.let { if (input.text != START + it.text) input = input.copy(START + it.text) }
        page?.setCaret(caret)
        if (changed && page == null) serializeMarkdown(doc).let { written = it; onMarkdown(it) }
    }

    fun undo() { typedAt = 0; range = null; page?.undo() ?: step(done, undone) }
    fun redo() { typedAt = 0; range = null; page?.redo() ?: step(undone, done) }
    private fun step(from: ArrayDeque<Step>, to: ArrayDeque<Step>) {
        val s = from.removeLastOrNull() ?: return
        to += Step(doc, caret, 0, false)
        take(Edited(s.doc, s.caret))
    }

    /* -------------------------------------------------- Typing */

    /** Goes up when a key changes the lines themselves, as Enter and Backspace at the start do. */
    var turn by mutableIntStateOf(0)
        private set
    private var last: Pair<List<Int>, String>? = null

    /** `drawnAt`: [turn] when the field was drawn. */
    fun typed(at: List<Int>, new: TextFieldValue, drawnAt: Int = turn) {
        // A field can report the same key twice before it is drawn again. Its line is another one by then, or gone, and would lose its text.
        if (drawnAt != turn && last == at to new.text) return
        last = at to new.text
        if (at != path) focus(at, 0)
        if (line == null) return
        typedAt = System.currentTimeMillis()
        val old = input
        // Not the line itself: that can be ahead by what others wrote.
        val had = shown
        // Nothing selected yet: the keys do what they always do.
        if (range?.let { it.first == it.second } == true && new.text != old.text) range = null
        // With a selection over lines, Backspace at the start of the first one takes the selection.
        if (range != null && !new.text.startsWith(START) && START + new.text == old.text) {
            replaceRange("")
            turn++
            return
        }
        if (!new.text.startsWith(START) && old.selection.collapsed && START + new.text == old.text) {
            act { doc, c -> backspace(doc, c.path) }
            turn++
            return
        }
        // A selection may have reached over the sign at the start.
        val lead = if (new.text.startsWith(START)) 1 else 0
        val text = new.text.substring(lead).replace(START, "")
        val caretAt = (new.selection.end - lead).coerceIn(0, text.length)
        val new1 = TextFieldValue(START + text, TextRange((new.selection.start + 1 - lead).coerceIn(1, text.length + 1), caretAt + 1), new.composition?.takeIf { lead == 1 })
        if (text == had) {
            // The caret was moved: that ends a selection over lines.
            range?.let { if (caretAt != it.first.offset || new.selection.start - lead != it.first.offset) range = null }
            input = new1
            pending = null
            page?.setCaret(caret)
            return
        }
        // What was typed ends at the caret; so in "aab" it is clear which "a" is new.
        val tail = text.length - caretAt
        val to = if (tail <= had.length && had.endsWith(text.substring(caretAt))) had.length - tail
            else had.length - had.commonSuffixWith(text).length.coerceAtMost(minOf(had.length, text.length))
        val from = had.substring(0, to).commonPrefixWith(text.substring(0, text.length - (had.length - to)).ifEmpty { "" }).length
        val insert = text.substring(from, text.length - (had.length - to))
        if (range != null) {
            replaceRange(insert)
            turn++
            return
        }
        // The caret stays behind a saved link, so the next one that is pasted there counts too.
        val afterLink = from == had.length && line?.spans?.any { it.type == "link" && it.from == 0 && it.to == had.length } == true
        val links = if (savesLinks && (had.isBlank() || afterLink) && insert.length > 8) insert.trim().split(Regex("\\s+")).map(::linkOf) else emptyList()
        if (links.isNotEmpty() && null !in links) {
            edit { addLinks(it, links.filterNotNull()) }
            // The field has the address already, the line has not.
            line?.let { input = TextFieldValue(START + it.text, TextRange(it.text.length + 1)) }
            turn++
            return
        }
        val marks = pending
        var key = false
        var plain = false
        act(typing = true) { doc, c ->
            // Asked again when somebody was quicker, so it looks at the line as it is then.
            val there = linesOf(doc).find { it.path == c.path }?.text ?: had
            val a = shiftOver(had, there, from)
            val b = shiftOver(had, there, to).coerceAtLeast(a)
            plain = false
            // What is shown as one piece goes as one.
            val whole = if (insert.isEmpty() && b == a + 1) linesOf(doc).find { it.path == c.path }?.let { oneAt(it, a) } else null
            when {
                whole != null && whole.first == 0 && linesOf(doc).first { it.path == c.path }.let { it.sign > 0 && it.toggle == null } -> Edits.dropColumn(doc, c.path.dropLast(1))
                whole != null -> Edits.replace(doc, c.path, whole.first, whole.last, "")
                insert == "\n" -> Edits.enter(if (a < b) Edits.replace(doc, c.path, a, b, "").doc else doc, Caret(c.path, a))
                insert == "\t" && linesOf(doc).find { it.path == c.path }?.type in setOf("table_cell", "table_header") -> Edits.nextCell(doc, c.path)
                '\n' in insert -> Edits.paste(doc, c.path, a, b, insert)
                else -> Edits.replace(doc, c.path, a, b, insert, marks).also { key = insert.isNotEmpty(); plain = true }
            }
        }
        // As it was typed, with what the keyboard is still composing.
        if (plain) input = new1 else turn++
        if (key && line?.text == text) {
            caret?.let { Edits.shortcut(doc, it) }?.let { act { doc, c -> Edits.shortcut(doc, c) ?: Edited(doc, c) } }
        } else if (line?.text == text) input = new1
    }

    /** From and to of the page link, button or person, or the sign of a toggle or column, that the letter at `at` is part of. */
    private fun oneAt(line: Line, at: Int): IntRange? =
        line.spans.find { it.type == "link" && at in it.from until it.to && it.text("href").let { h -> pageIdOf(h) != null || buttonOf(h) != null || personIdOf(h) != null } }?.let { it.from..it.to }
            ?: (0..line.sign).takeIf { at < line.sign }

    fun focus(at: List<Int>, offset: Int, ask: Boolean = false) {
        if (path != at) {
            range = null
            val text = lines.find { it.path == at }?.text ?: return
            path = at
            input = TextFieldValue(START + text, TextRange(offset.coerceAtMost(text.length) + 1))
            pending = null
        }
        if (ask) focusCall++
        page?.setCaret(caret)
    }

    fun blur(at: List<Int>) {
        if (path != at) return
        range = null
        path = null
        page?.setCaret(null)
    }

    /* -------------------------------------------------- Over several lines */

    private fun textsAt(lines: List<Line>, r: Pair<Caret, Caret>) = (lines.find { it.path == r.first.path }?.text ?: "") to (lines.find { it.path == r.second.path }?.text ?: "")

    /** Begins with what is selected, or at the caret; [extendTo] takes it to another line. */
    fun selectLines() {
        catchUp()
        val at = path ?: return
        val r = selection.let { Caret(at, it.start) to Caret(at, it.end) }
        pivot = r
        choose(r)
    }

    fun extendTo(at: Caret) {
        val (a, b) = pivot ?: return
        if (range == null) return
        choose((if (at < a) at else a) to (if (b < at) at else b))
    }

    private fun choose(r: Pair<Caret, Caret>) {
        val from = r.first
        val text = lines.find { it.path == from.path }?.text ?: return
        val moved = path != from.path
        path = from.path
        input = TextFieldValue(START + text, TextRange(from.offset + 1))
        pending = null
        range = r
        ends = textsAt(lines, r)
        if (moved) focusCall++
        page?.setCaret(from)
    }

    fun endSelection() { range = null }

    /** One change on the selection, which is one step to undo. Nothing happens if somebody has changed its ends. */
    private fun onRange(op: (DocNode, Caret, Caret) -> Edited) {
        val r = range ?: return
        val were = ends
        act { d, c -> if (textsAt(linesOf(d), r) == were) op(d, r.first, r.second) else Edited(d, c) }
    }

    fun rangeText(): String = range?.let { rangeMarkdown(doc, it.first, it.second) }.orEmpty()

    /** Typing, pasting and deleting: the selection becomes `insert`. */
    fun replaceRange(insert: String) = onRange { d, a, b ->
        val e = deleteRange(d, a, b)
        val at = e.caret!!
        when {
            insert.isEmpty() -> e
            insert == "\n" -> Edits.enter(e.doc, at)
            '\n' in insert -> Edits.paste(e.doc, at.path, at.offset, at.offset, insert)
            else -> Edits.replace(e.doc, at.path, at.offset, at.offset, insert)
        }
    }

    /** Marks and colours leave the letters where they are, so the selection stays. */
    private fun style(op: (DocNode, Caret, Caret) -> DocNode) {
        val r = range ?: return
        onRange { d, a, b -> Edited(op(d, a, b), a) }
        range = r.takeIf { textsAt(lines, r) == ends }
    }
    fun markRange(type: String) = style { d, a, b -> toggleRange(d, a, b, type) }
    fun colourRange(colour: Colour?) = style { d, a, b -> com.aiyu.tasker.engine.text.colourRange(d, a, b, colour) }

    /* -------------------------------------------------- Toolbar */

    /** With a selection the marks of it, else what the next letter would get. */
    fun has(mark: String): Boolean {
        pending?.let { if (selection.collapsed) return mark in it }
        val l = line ?: return false
        val s = selection
        return l.spans.any { it.type == mark && if (s.collapsed) s.start > it.from && s.start <= it.to else it.from <= s.start && it.to >= s.end }
    }

    fun mark(type: String) {
        catchUp()
        val s = selection
        if (s.collapsed) {
            val now = pending ?: MARKS.filter(::has).toSet()
            pending = if (type in now) now - type else now + type
        } else keepingSelection { doc, c -> Edits.toggleMark(doc, c.path, c.offset - s.length, c.offset, type) }
    }

    fun link(href: String?) {
        catchUp()
        val s = selection
        val span = line?.spans?.find { it.type == "link" && s.start >= it.from && s.end <= it.to }
        val (from, to) = if (s.collapsed) (span ?: return).let { it.from to it.to } else s.start to s.end
        keepingSelection { doc, c -> Edits.setLink(doc, c.path, from, to, href) }
    }

    /** `null` is the ordinary colour. Without a selection it is that of the line. */
    fun colour(colour: Colour?) {
        catchUp()
        val s = selection
        if (s.collapsed) act { doc, c -> linesOf(doc).first { it.path == c.path }.text.let { Edits.setColour(doc, c.path, signLength(it).coerceAtMost(it.length), it.length, colour).copy(caret = c) } }
        else keepingSelection { doc, c -> Edits.setColour(doc, c.path, c.offset - s.length, c.offset, colour) }
    }

    /** For what takes a while or takes the focus: goes on where the caret was when it began, if that place is still there. */
    fun later(): ((DocNode, Caret) -> Edited) -> Unit {
        val at = caret
        return { op -> act { d, c -> op(d, at?.takeIf { a -> linesOf(d).any { it.path == a.path && it.text.length >= a.offset } } ?: c) } }
    }

    /** Puts something below the line with this link, wherever that is by now. The caret stays. */
    fun below(line: Line, href: String, op: (DocNode, List<Int>, Caret) -> Edited) {
        val writing = path != null
        act { d, c ->
            val with = linesOf(d).filter { l -> l.spans.any { it.type == "link" && it.text("href") == href } }
            val there = with.find { it.path == line.path } ?: with.firstOrNull()
            if (there == null) Edited(d, null) else op(d, there.path, c).let { if (writing) it else it.copy(caret = null) }
        }
    }

    val isEmpty: Boolean get() = lines.all { it.type == "paragraph" && it.text.isBlank() }

    /** What the AI is to be asked about. Set by the bar; the question itself is kept in `Shell.ai`, which outlives this. */
    var asking by mutableStateOf<AiSpot?>(null)
    fun ask() {
        catchUp()
        // Nobody stands in the text: it is about the whole, and the answer goes to the end.
        val at = path ?: return lines.last().let { l -> asking = aiSpot(doc, l.path, l.text.length, l.text.length) }
        asking = selection.let { aiSpot(doc, at, it.start, it.end) }
    }
    /** `false`: nothing was changed, because what was asked about is not there any more. */
    fun takeAnswer(spot: AiSpot, answer: String, replace: Boolean): Boolean {
        var taken = false
        act { d, c ->
            val e = if (replace) replaceWithAnswer(d, spot, answer) else insertAnswer(d, spot, answer)
            taken = e != null
            e ?: Edited(d, c)
        }
        return taken
    }

    /** The place a task was made of refers to it from now on. */
    /** [was]: what stood there; the number may have been long in coming. */
    fun linkTask(at: List<Int>, from: Int, to: Int, ref: Int, was: String) = act { doc, _ ->
        if (linesOf(doc).any { it.path == at && it.text.length >= to && it.text.substring(from, to) == was }) Edits.link(doc, at, from, to, ref) else Edited(doc, null)
    }

    private fun keepingSelection(op: (DocNode, Caret) -> Edited) {
        val before = input
        act(op = op)
        if (input.text == before.text) input = before
    }

    companion object { val MARKS = listOf("strong", "em", "strike", "code") }
}
