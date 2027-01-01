package com.aiyu.tasker.pages

import android.view.KeyEvent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.animation.*
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.runtime.*
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.viewinterop.AndroidView
import coil3.compose.AsyncImage
import com.aiyu.tasker.engine.canvas.*
import com.aiyu.tasker.engine.canvas.Tool
import com.aiyu.tasker.engine.logic.*
import com.aiyu.tasker.engine.model.*
import com.aiyu.tasker.engine.store.*
import com.aiyu.tasker.ui.*
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.parts.*
import com.aiyu.tasker.ui.theme.hexColor
import com.aiyu.tasker.ui.theme.tagHue
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

private val COLORS = listOf("", "#e03131", "#f08c00", "#2f9e44", "#1971c2", "#7048e8", "#c2255c", "#868e96")
private val MARKERS = listOf("#ffd43b", "#8ce99a", "#74c0fc", "#faa2c1", "#ffa94d", "#b197fc")
internal val STICKIES = listOf("#ffe08a", "#b2f2bb", "#a5d8ff", "#fcc2d7", "#ffd8a8", "#d0bfff")
private val PENS = listOf(1.5, 3.0, 5.0, 9.0)
private val SIZES = mapOf(Tool.Pen to PENS, Tool.Pencil to listOf(2.0, 4.0, 7.0, 12.0), Tool.Marker to listOf(10.0, 18.0, 28.0, 44.0), Tool.Shape to PENS)
private val RUBBERS = listOf(8.0, 16.0, 32.0, 64.0)
private val TOOLS = listOf(Tool.Pen, Tool.Pencil, Tool.Marker, Tool.Eraser, Tool.Select, Tool.Hand, Tool.Shape, Tool.Text, Tool.Sticky)
private val INKS = listOf(Tool.Pen, Tool.Pencil, Tool.Marker)
/** Not in the row on a phone, but in its menu. */
private val REST = listOf(Tool.Hand, Tool.Sticky)
private const val MAX_CARDS = 300
/** How each canvas was last seen, until the app is closed. */
private val cameras = HashMap<String, Camera>()

private val Tool.label: Int get() = when (this) {
    Tool.Select -> R.string.cv_select; Tool.Hand -> R.string.cv_hand; Tool.Pen -> R.string.cv_pen; Tool.Pencil -> R.string.cv_pencil; Tool.Marker -> R.string.cv_marker
    Tool.Eraser -> R.string.cv_eraser; Tool.Shape -> R.string.cv_shape; Tool.Text -> R.string.cv_text; Tool.Sticky -> R.string.cv_sticky
}
private val ShapeKind.label: Int get() = when (this) {
    ShapeKind.Line -> R.string.cv_shape_line; ShapeKind.Arrow -> R.string.cv_shape_arrow; ShapeKind.Rect -> R.string.cv_shape_rect
    ShapeKind.Ellipse -> R.string.cv_shape_ellipse; ShapeKind.Triangle -> R.string.cv_shape_triangle; ShapeKind.Diamond -> R.string.cv_shape_diamond
}
private val PaperKind.label: Int get() = when (this) {
    PaperKind.Blank -> R.string.cv_paper_blank; PaperKind.Dots -> R.string.cv_paper_dots; PaperKind.Grid -> R.string.cv_paper_grid; PaperKind.Lines -> R.string.cv_paper_lines
}

private val BarPlace.label: Int get() = when (this) { BarPlace.Left -> R.string.cv_bar_left; BarPlace.Right -> R.string.cv_bar_right; BarPlace.Bottom -> R.string.cv_bar_bottom }

/** What is being written. [id]: null for something new. */
private class Writing(val id: String?, val item: Placed) { var text = ""; var height = 0.0 }

/** All that a canvas shows on this device. Its [surface] says what a contact does; `Canvas.tsx` has the same. */
@Stable
private class Board(val shell: Shell, val doc: CanvasDoc, val note: Note) : SurfaceEvents {
    var camera by mutableStateOf(Camera())
    var selected by mutableStateOf(emptySet<String>())
    var writing by mutableStateOf<Writing?>(null)
    var tools by mutableStateOf(CanvasTools.read(shell.tasker.canvasTools))
        private set
    var ruler by mutableStateOf<Triple<Float, Float, Float>?>(null)
    /** Where the ring of tools is open, in the window. */
    var ring by mutableStateOf<Pt?>(null)
    /** On a phone: what the tool in hand can be set to is shown, and the tools are folded away. */
    var options by mutableStateOf(false)
    var folded by mutableStateOf(false)
    var readOnly by mutableStateOf(true)
        private set
    var panning by mutableStateOf(false)
        private set
    var space by mutableStateOf(false)
        private set
    var eraserRing by mutableStateOf(false)
        private set
    /** On a phone the three pens share a button: the one used last. */
    var pen by mutableStateOf(tools.tool.takeIf { it in INKS } ?: Tool.Pen)
        private set
    /** Counts what the others did. */
    var moved by mutableIntStateOf(0)
    var view: InkView? = null
    var others: Others? = null
    val surface = CanvasSurface(doc, this).also { s ->
        s.tools = tools
        // Asked for when a stroke begins: it lies on the window, and either may have moved.
        s.ruler = { ruler?.let { (x, y, angle) -> s.middle.let { Ruler(it.x + x / s.camera.k, it.y + y / s.camera.k, angle.toDouble()) } } }
    }

    fun change(to: CanvasTools) {
        tools = to
        if (to.tool in INKS) pen = to.tool
        surface.tools = to
        shell.tasker.canvasTools = to.write()
        view?.look(false)
    }
    fun turnRuler() { ruler = if (ruler == null) Triple(0f, 0f, -.2f) else null }
    fun pick(tool: Tool) {
        finish()
        if (tool != Tool.Select) surface.select(emptySet())
        change(tools.copy(tool = tool))
    }
    fun toggleReadOnly() {
        val next = !readOnly
        readOnly = next
        if (next) {
            finish()
            surface.select(emptySet())
            surface.mayWrite = false
            ring = null
            options = false
            folded = false
        }
    }

    fun holdSpace(on: Boolean) {
        if (space == on && surface.space == on) return
        space = on
        surface.space = on
    }

    override fun look(base: Boolean) {
        val hasRubber = surface.rubber != null
        if (eraserRing != hasRubber) eraserRing = hasRubber
        view?.look(base)
    }
    override fun camera(c: Camera) { camera = c; cameras[doc.id] = c }
    override fun selected(ids: Set<String>) { selected = ids }
    override fun penSeen() = change(tools.copy(penSeen = true))
    override fun ring(at: Pt?) { ring = at }
    override fun point(at: Pt?) { others?.point(at) }
    override fun stroke(id: String, ink: Ink?) { others?.stroke(id, ink) }
    override fun panning(on: Boolean) { panning = on }
    override fun write(at: Pt, id: String?) {
        val there = id?.let(doc.items::get) as? Placed
        val z = doc.top
        writing = Writing(id, there ?: if (tools.tool == Tool.Sticky) Sticky(z, at.x - 90, at.y - 90, 180.0, 180.0, "", tools.sticky) else Words(z, at.x, at.y - 14, 280.0, 28.0, "", "", 18.0))
            .also { it.text = wordsOf(it.item); it.height = it.item.h }
    }
    /** What was written lies on the canvas from now on; nothing written, nothing stays. */
    fun finish() {
        val w = writing ?: return
        writing = null
        val now = w.text.trimEnd().take(MAX_WORDS)
        if (now.isEmpty()) return doc.edit(if (w.id != null) mapOf(w.id to null) else emptyMap())
        if (w.id != null && now == wordsOf(w.item)) return
        doc.edit(mapOf((w.id ?: itemId()) to when (val i = w.item) { is Sticky -> i.copy(text = now, h = max(i.w, w.height)); is Words -> i.copy(text = now, h = w.height); else -> return }))
    }
    override fun open(id: String) {
        val card = doc.items[id] as? Card ?: return
        val to = card.page ?: shell.tasker.state.value.ws?.let { ws -> ws.tasks.find { it.ref == card.ref }?.id ?: ws.milestones.find { it.ref == card.ref }?.id } ?: return
        shell.tasker.reveal(to)
    }

    val chosen: List<Pair<String, CanvasItem>> get() = doc.list.filter { it.first in selected }
    fun remove() { doc.edit(selected.associateWith { null }); surface.select(emptySet()) }
    fun paste(items: List<CanvasItem>) {
        var z = doc.top
        val edit = items.associate { itemId() to moved(it, 24.0, 24.0).at(z++) }
        doc.edit(edit)
        change(tools.copy(tool = Tool.Select))
        surface.select(edit.keys)
    }
    fun recolor(c: String) = doc.edit(chosen.mapNotNull { (id, i) -> i.colored(c)?.let { id to it } }.toMap())
    fun lay(front: Boolean) {
        val all = chosen
        val lowest = min(0.0, doc.list.firstOrNull()?.second?.z ?: 0.0)
        doc.edit(all.mapIndexed { n, (id, i) -> id to i.at(if (front) doc.top + n else lowest - all.size + n) }.toMap())
    }
    fun addImage(m: ImageEntry) {
        val k = min(1.0, 480.0 / max(1, m.width))
        val w = m.width * k
        val h = m.height * k
        var (x, y) = surface.middle
        // Not exactly onto the last one, which would be hidden then.
        while (doc.items.values.any { it is Photo && kotlin.math.abs(it.x + it.w / 2 - x) < 12 && kotlin.math.abs(it.y + it.h / 2 - y) < 12 }) { x += 24; y += 24 }
        add(Photo(doc.top, x - w / 2, y - h / 2, w, h, Photo.IMAGES + m.id))
    }
    fun addCard(to: String) = surface.middle.let { add(Card(doc.top, it.x - 130, it.y - 28, 260.0, 56.0, to)) }
    private fun add(item: CanvasItem) {
        val id = itemId()
        doc.edit(mapOf(id to item))
        change(tools.copy(tool = Tool.Select))
        surface.select(setOf(id))
    }

    fun key(code: Int, e: KeyEvent): Boolean {
        val may = surface.mayWrite
        if (code == KeyEvent.KEYCODE_SPACE && !e.isCtrlPressed && !e.isAltPressed && !e.isMetaPressed) { holdSpace(true); return true }
        val dx = when (code) { KeyEvent.KEYCODE_DPAD_RIGHT -> 1; KeyEvent.KEYCODE_DPAD_LEFT -> -1; else -> 0 }
        val dy = when (code) { KeyEvent.KEYCODE_DPAD_DOWN -> 1; KeyEvent.KEYCODE_DPAD_UP -> -1; else -> 0 }
        if (dx != 0 || dy != 0) {
            val by = if (e.isShiftPressed) 32.0 else 4.0
            if (may && selected.isNotEmpty()) doc.edit(chosen.associate { (id, i) -> id to moved(i, dx * by, dy * by) }) else surface.scroll(dx * 80.0, dy * 80.0)
            return true
        }
        if (e.isCtrlPressed) {
            when (code) {
                KeyEvent.KEYCODE_EQUALS, KeyEvent.KEYCODE_PLUS -> surface.zoom(camera.k * 1.25)
                KeyEvent.KEYCODE_MINUS -> surface.zoom(camera.k * .8)
                KeyEvent.KEYCODE_0 -> surface.zoom(1.0)
                KeyEvent.KEYCODE_C -> copied = chosen.map { it.second }
                KeyEvent.KEYCODE_Z -> if (may) { if (e.isShiftPressed) doc.redo() else doc.undo() }
                KeyEvent.KEYCODE_Y -> if (may) doc.redo()
                KeyEvent.KEYCODE_V -> if (may && copied.isNotEmpty()) paste(copied)
                KeyEvent.KEYCODE_D -> if (may && selected.isNotEmpty()) paste(chosen.map { it.second })
                KeyEvent.KEYCODE_A -> if (may) { change(tools.copy(tool = Tool.Select)); surface.select(doc.list.filter { it.second !is Paper }.map { it.first }) }
                else -> return false
            }
            return true
        }
        if (!may) return false
        when (code) {
            KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_FORWARD_DEL -> if (selected.isEmpty()) return false else remove()
            KeyEvent.KEYCODE_ESCAPE -> if (ring != null) ring = null else if (selected.isEmpty()) return false else surface.select(emptySet())
            else -> pick(KEYS[code] ?: return false)
        }
        return true
    }

    companion object {
        /** So that it can be put onto another canvas. */
        var copied: List<CanvasItem> = emptyList()
        val KEYS = mapOf(
            KeyEvent.KEYCODE_V to Tool.Select, KeyEvent.KEYCODE_H to Tool.Hand, KeyEvent.KEYCODE_P to Tool.Pen, KeyEvent.KEYCODE_B to Tool.Pencil, KeyEvent.KEYCODE_M to Tool.Marker,
            KeyEvent.KEYCODE_E to Tool.Eraser, KeyEvent.KEYCODE_S to Tool.Shape, KeyEvent.KEYCODE_T to Tool.Text, KeyEvent.KEYCODE_N to Tool.Sticky,
        )
    }
}
private fun wordsOf(i: Placed): String = when (i) { is Words -> i.text; is Sticky -> i.text; else -> "" }

/** A page that is an endless surface. [people] gets who else is here, for the bar above. */
@Composable
internal fun CanvasPage(state: TaskerState, note: Note, canWrite: Boolean, modifier: Modifier, bottom: Dp, people: (List<PersonRow>) -> Unit) {
    val shell = LocalShell.current
    var doc by remember(note.id) { mutableStateOf<CanvasDoc?>(null) }
    DisposableEffect(note.id) {
        val d = shell.tasker.joinCanvas(note.id)
        doc = d
        onDispose { d.leave() }
    }
    doc?.let { d -> key(d) { Board(state, note, d, canWrite, modifier, bottom, people) } } ?: Box(modifier)
}

@Composable
private fun Board(state: TaskerState, note: Note, doc: CanvasDoc, canWrite: Boolean, modifier: Modifier, bottom: Dp, people: (List<PersonRow>) -> Unit) {
    val shell = LocalShell.current
    val b = remember { Board(shell, doc, note) }
    val version by doc.version.collectAsState()
    val canEdit = canWrite && doc.state == CanvasDoc.State.Ready
    val may = canEdit && !b.readOnly
    val density = LocalDensity.current.density
    val ink = MaterialTheme.colorScheme.onSurface
    val accent = MaterialTheme.colorScheme.primary
    val list = remember(version) { doc.list }
    val undo = remember(version) { doc.canUndo }
    val redo = remember(version) { doc.canRedo }
    val pictures = rememberImagePicker(note.projectId) { b.addImage(it) }

    LaunchedEffect(version) {
        b.view?.look(true)
        // What somebody else has deleted is not selected any more.
        if (b.selected.any { it !in doc.items }) b.surface.select(b.selected.filter { it in doc.items })
    }
    SideEffect { b.surface.mayWrite = may }
    var ready by remember { mutableStateOf(false) }
    // What was there arrives a moment later.
    LaunchedEffect(ready, doc.state) { if (ready && doc.state == CanvasDoc.State.Ready && note.id !in cameras) b.surface.showAll() }

    val live = state.boot?.live == true && !state.unsent(note.id)
    val show by rememberUpdatedState(people)
    DisposableEffect(live) {
        val o = if (live) shell.tasker.joinOthers(doc) { b.moved++; b.view?.look(false) } else null
        b.others = o
        b.view?.others = o
        onDispose { b.others = null; b.view?.others = null; show(emptyList()); o?.leave() }
    }
    val here = remember(b.moved, live) { b.others?.here.orEmpty() }
    LaunchedEffect(here) { show(here.map { (p, _) -> PersonRow(p, false, jump = { b.others?.placeOf(p.id)?.let(b.surface::goTo) }) }) }
    // Somebody's face was tapped, maybe in another view.
    LaunchedEffect(shell.jump, here) { b.others?.placeOf(shell.jump ?: return@LaunchedEffect)?.let { b.surface.goTo(it); shell.jump = null } }
    DisposableEffect(Unit) { onDispose { b.holdSpace(false); b.finish(); b.surface.stop() } }
    BackHandler(b.ring != null || b.writing != null || b.selected.isNotEmpty()) { if (b.ring != null) b.ring = null else if (b.writing != null) b.finish() else b.surface.select(emptySet()) }

    val paper = remember(version) { doc.list.lastOrNull { it.second is Paper } }
    val kind = (paper?.second as? Paper)?.kind ?: PaperKind.Dots
    val lines = MaterialTheme.colorScheme.outlineVariant
    val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val context = LocalContext.current
    val cursorKind = resolveCanvasCursor(b.tools.tool, may, b.space, b.panning, b.eraserRing)
    val cursor = remember(cursorKind, dark, density, context) { CanvasCursors.get(context, cursorKind, dark, density) }
    BoxWithConstraints(
        modifier
            .clipToBounds()
            .drawBehind { pattern(kind, b.camera, lines) }
            .onPreviewKeyEvent { ev ->
                if (b.writing != null || ev.key != Key.Spacebar) return@onPreviewKeyEvent false
                val native = ev.nativeKeyEvent
                when (ev.type) {
                    KeyEventType.KeyDown -> {
                        if (native.isCtrlPressed || native.isAltPressed || native.isMetaPressed) return@onPreviewKeyEvent false
                        b.holdSpace(true)
                        true
                    }
                    KeyEventType.KeyUp -> {
                        if (!b.space) return@onPreviewKeyEvent false
                        b.holdSpace(false)
                        true
                    }
                    else -> false
                }
            },
    ) {
        val (width, height) = maxWidth to maxHeight
        val seen = remember(b.camera, width, height) { Box(b.camera.x, b.camera.y, width.value / b.camera.k, height.value / b.camera.k).wider(60.0) }
        for ((id, i) in list) if (i is Placed && id != b.writing?.id && seen.meets(doc.boxOf(i))) key(id) { Thing(i, b, state, ink) }
        val label = stringResource(R.string.cv_surface)
        AndroidView(
            { ctx -> InkView(ctx).also { v ->
                v.surface = b.surface
                v.others = b.others
                v.onBegin = { b.finish(); b.options = false }
                v.onKey = b::key
                v.onSpace = b::holdSpace
                v.activePointerIcon = cursor.android
                v.contentDescription = label
                b.view = v
                v.addOnLayoutChangeListener { _, l, t, r, m, _, _, _, _ -> if (r > l && m > t && !ready) { cameras[note.id]?.let(b.surface::see); ready = true } }
            } },
            Modifier.fillMaxSize().pointerHoverIcon(cursor.compose),
            update = {
                it.ink = ink.toArgb()
                it.accent = accent.toArgb()
                it.activePointerIcon = cursor.android
            },
        )
        if (may) b.writing?.let { w -> key(w) { Writer(w, b, ink, height) } }
        for ((p, _) in here) b.others?.placeOf(p.id)?.let { at ->
            val name = personName(p)
            val hue = tagHue(name).toFloat()
            Row(Modifier.graphicsLayer { translationX = ((at.x - b.camera.x) * b.camera.k * density).toFloat(); translationY = ((at.y - b.camera.y) * b.camera.k * density).toFloat() }) {
                Icon(CanvasIcons.pointer, null, Modifier.size(18.dp), tint = Color.hsl(hue, .6f, .45f))
                Text(name, Modifier.padding(top = 14.dp).background(Color.hsl(hue, .6f, .32f), RoundedCornerShape(2.dp, 6.dp, 6.dp, 6.dp)).padding(horizontal = 6.dp, vertical = 1.dp), Color.White, style = MaterialTheme.typography.labelSmall, maxLines = 1)
            }
        }
        val say = when (doc.state) { CanvasDoc.State.Loading -> R.string.cv_loading; CanvasDoc.State.Failed -> R.string.cv_failed; CanvasDoc.State.Locked -> R.string.cv_locked; else -> null }
        if (say != null) Text(stringResource(say), Modifier.align(Alignment.Center).padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        val r = b.ruler
        if (r != null && may) RulerBar(b, r, width, height)
        CompositionLocalProvider(LocalBoard provides b) {
            val phone = LocalConfiguration.current.smallestScreenWidthDp < 600
            val move = MaterialTheme.motionScheme.defaultSpatialSpec<IntOffset>()
            val fade = MaterialTheme.motionScheme.defaultEffectsSpec<Float>()
            AnimatedVisibility(!(phone && may && b.folded), Modifier.align(Alignment.TopCenter), slideInVertically(move) { -it } + fadeIn(fade), slideOutVertically(move) { -it } + fadeOut(fade)) {
                ZoomBar(b, doc, may, undo, redo, Modifier.padding(8.dp))
            }
            if (doc.state == CanvasDoc.State.Ready) {
                val place = b.tools.bar
                val tools: @Composable () -> Unit = { if (may) Tools(b, note, paper, kind, pictures) else ReadOnlyTools(b, canEdit) }
                if (phone) {
                    val align = Modifier.align(Alignment.BottomCenter).imePadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp + bottom)
                    if (may) PhoneTools(b, note, paper, kind, version, pictures, align)
                    else Box(align) { ReadOnlyTools(b, canEdit) }
                } else if (place == BarPlace.Bottom) Column(Modifier.align(Alignment.BottomCenter).imePadding().padding(start = 8.dp, end = 8.dp, bottom = 8.dp + bottom), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                    if (may) Options(b, version)
                    tools()
                }
                // Upright at a side: away from the hand that writes. The settings of the tool stand towards the middle.
                else CompositionLocalProvider(LocalUpright provides true) {
                    val first = (place == BarPlace.Left) == (LocalLayoutDirection.current == LayoutDirection.Ltr)
                    // On a narrow window the bar above takes the whole width.
                    Row(
                        Modifier.align(if (place == BarPlace.Left) AbsoluteAlignment.CenterLeft else AbsoluteAlignment.CenterRight).imePadding().padding(start = 8.dp, end = 8.dp, top = if (width < 600.dp) 68.dp else 8.dp, bottom = 8.dp + bottom),
                        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
                    ) {
                        if (first) tools()
                        if (may) Options(b, version)
                        if (!first) tools()
                    }
                }
                if (may) {
                    val motion = MaterialTheme.motionScheme
                    val grown = animateFloatAsState(if (b.ring != null) 1f else 0f, if (b.ring != null) motion.defaultSpatialSpec() else motion.defaultEffectsSpec(), label = "ring")
                    val there by remember { derivedStateOf { grown.value > 0f } }
                    // Where it was last, while it closes.
                    var pen by remember { mutableStateOf(b.ring) }
                    b.ring?.let { pen = it }
                    if (b.ring != null || there) pen?.let { ToolRing(b, doc, undo, redo, it, Ring.at(it, width.value.toDouble(), height.value.toDouble()), Ring.scale(width.value.toDouble(), height.value.toDouble()).toFloat()) { grown.value } }
                }
            }
        }
    }
}

/** The pattern gets coarser before it turns into a grey area. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.pattern(kind: PaperKind, at: Camera, color: Color) {
    if (kind == PaperKind.Blank) return
    var units = 32.0
    while (units * at.k < 14) units *= 4
    val step = (units * at.k * density).toFloat()
    fun first(v: Double): Float = (-(v - kotlin.math.floor(v / units) * units) * at.k * density).toFloat()
    val xs = generateSequence(first(at.x)) { it + step }.takeWhile { it <= size.width }.toList()
    val ys = generateSequence(first(at.y)) { it + step }.takeWhile { it <= size.height }.toList()
    drawIntoCanvas { c ->
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { this.color = color.toArgb(); strokeCap = android.graphics.Paint.Cap.ROUND }
        if (kind == PaperKind.Dots) {
            paint.strokeWidth = 2 * density
            val points = FloatArray(xs.size * ys.size * 2)
            var n = 0
            for (y in ys) for (x in xs) { points[n++] = x; points[n++] = y }
            c.nativeCanvas.drawPoints(points, paint)
        } else {
            paint.strokeWidth = density
            for (y in ys) c.nativeCanvas.drawLine(0f, y, size.width, y, paint)
            if (kind == PaperKind.Grid) for (x in xs) c.nativeCanvas.drawLine(x, 0f, x, size.height, paint)
        }
    }
}

/** In its own size, then moved and enlarged like the ink. Letters are as large as on every other device, whatever the system says. */
private fun Modifier.lies(i: Placed, b: Board): Modifier = graphicsLayer {
    val k = b.camera.k
    transformOrigin = TransformOrigin(0f, 0f)
    scaleX = k.toFloat()
    scaleY = k.toFloat()
    translationX = ((i.x - b.camera.x) * k * density).toFloat()
    translationY = ((i.y - b.camera.y) * k * density).toFloat()
}.wrapContentSize(Alignment.TopStart, unbounded = true).width(i.w.coerceIn(1.0, 8000.0).dp)

@Composable
private fun letters(size: Double): TextUnit = with(Density(LocalDensity.current.density, LocalDensity.current.fontScale)) { size.coerceIn(1.0, 2000.0).dp.toSp() }

private val StickyInk = Color(0xFF2B2B2B)
@Composable
private fun wordStyle(i: Placed, ink: Color) = LocalTextStyle.current.copy(
    color = if (i is Words && i.color.isNotEmpty()) hexColor(i.color) else if (i is Sticky) StickyInk else ink,
    fontSize = letters(if (i is Words) i.size else i.w / 11), lineHeight = 1.4.em,
)
private fun Modifier.words(i: Placed): Modifier = if (i is Sticky) shadow(i).heightIn(min = i.h.coerceAtMost(8000.0).dp).padding((i.w / 11 * .7).coerceAtMost(500.0).dp) else this
private fun Modifier.shadow(i: Sticky): Modifier = graphicsLayer { shadowElevation = 3.dp.toPx(); shape = RoundedCornerShape(3.dp) }.background(hexColor(i.color.ifEmpty { STICKIES[0] }), RoundedCornerShape(3.dp))

/** What lies below the ink. */
@Composable
private fun Thing(i: Placed, b: Board, state: TaskerState, ink: Color) = when (i) {
    is Words, is Sticky -> Text(wordsOf(i), Modifier.lies(i, b).words(i), style = wordStyle(i, ink))
    is Photo -> AsyncImage(b.shell.tasker.imageUrl(i.id), null, Modifier.lies(i, b).height(i.h.coerceIn(1.0, 8000.0).dp).clip4(), contentScale = ContentScale.FillBounds)
    is Card -> {
        val ws = state.ws
        val page = i.page?.let { id -> state.pages.find { it.id == id } }
        val task = i.ref?.let { n -> ws?.tasks?.find { it.ref == n } }
        val milestone = if (task == null) i.ref?.let { n -> ws?.milestones?.find { it.ref == n } } else null
        val done = task?.let { it.status == SetStatus.Done } ?: milestone?.isDone() ?: false
        val name = page?.title?.ifBlank { stringResource(R.string.untitled_page) } ?: task?.title ?: milestone?.title ?: i.ref?.let { i.to } ?: stringResource(R.string.untitled_page)
        val size = letters(i.h / 4)
        Row(
            Modifier.lies(i, b).height(i.h.coerceIn(1.0, 4000.0).dp).background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape((i.h / 5).dp)).border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape((i.h / 5).dp)).padding(horizontal = (i.h / 4).dp),
            Arrangement.spacedBy((i.h / 7).dp), Alignment.CenterVertically,
        ) {
            Text(page?.let { it.icon.ifEmpty { "📄" } } ?: if (done) "✓" else "○", fontSize = size)
            Text(name, fontSize = size, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = if (done) TextDecoration.LineThrough else null)
        }
    }
}
private fun Modifier.clip4(): Modifier = graphicsLayer { clip = true; shape = RoundedCornerShape(4.dp) }

@Composable
private fun Writer(w: Writing, b: Board, ink: Color, window: Dp) {
    var value by remember { mutableStateOf(TextFieldValue(w.text, TextRange(w.text.length))) }
    val focus = remember { FocusRequester() }
    val density = LocalDensity.current
    LaunchedEffect(Unit) { focus.requestFocus() }
    // The keyboard does not lie over what one writes.
    val keyboard = with(density) { WindowInsets.ime.getBottom(this).toDp() }
    // And afterwards everything is where it was.
    var shifted by remember { mutableDoubleStateOf(0.0) }
    DisposableEffect(Unit) { onDispose { if (shifted > 0) b.surface.scroll(0.0, -shifted) } }
    LaunchedEffect(keyboard) {
        val below = b.surface.window(Pt(w.item.x, w.item.y + w.height)).y - (window - keyboard).value + 130
        if (keyboard > 0.dp && below > 0) { b.surface.scroll(0.0, below); shifted += below }
    }
    val hint = stringResource(R.string.cv_write_here)
    val style = wordStyle(w.item, ink)
    Box(Modifier.lies(w.item, b).onSizeChanged { w.height = it.height / density.density.toDouble() }.words(w.item)) {
        if (value.text.isEmpty()) Text(hint, style = style, color = style.color.copy(alpha = .5f))
        BasicTextField(value, { if (it.text.length <= MAX_WORDS) { value = it; w.text = it.text } }, Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = hint }, textStyle = style, cursorBrush = SolidColor(style.color))
    }
}

/** Lies on the window, not on the canvas, so that it stays when the view moves. Ink that begins next to it follows its edge. */
@Composable
private fun RulerBar(b: Board, r: Triple<Float, Float, Float>, width: Dp, height: Dp) {
    val degrees = ((r.third * 180 / PI).roundToInt() % 180 + 180) % 180
    val help = stringResource(R.string.cv_ruler_help, degrees)
    val turn = stringResource(R.string.cv_turn)
    val long = max(width.value, height.value).dp * 2
    val line = MaterialTheme.colorScheme.onSurfaceVariant
    Box(
        Modifier.graphicsLayer {
            translationX = (width.toPx() - long.toPx()) / 2 + r.first * density
            translationY = height.toPx() / 2 + (r.second - RULER_HALF.toFloat()) * density
            rotationZ = (r.third * 180 / PI).toFloat()
        }.wrapContentSize(Alignment.TopStart, unbounded = true).size(long, RULER_HALF.dp * 2)
            .background(MaterialTheme.colorScheme.surfaceContainerHighest.copy(alpha = .85f)).border(1.dp, MaterialTheme.colorScheme.outline)
            .drawBehind {
                var x = 0f
                while (x < size.width) { drawLine(line, Offset(x, 0f), Offset(x, 7.dp.toPx()), 1.dp.toPx()); drawLine(line, Offset(x, size.height - 7.dp.toPx()), Offset(x, size.height), 1.dp.toPx()); x += 10.dp.toPx() }
            }
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, _, rotation ->
                    val now = b.ruler ?: return@detectTransformGestures
                    val c = kotlin.math.cos(now.third)
                    val s = kotlin.math.sin(now.third)
                    b.ruler = Triple(now.first + (pan.x * c - pan.y * s) / density, now.second + (pan.x * s + pan.y * c) / density, now.third + (rotation * PI / 180).toFloat())
                }
            }
            .semantics { contentDescription = help; customActions = listOf(CustomAccessibilityAction(turn) { b.ruler = r.copy(third = r.third + (PI / 12).toFloat()); true }) },
        Alignment.Center,
    ) { Text("$degrees°", Modifier.background(MaterialTheme.colorScheme.surface, CircleShape).padding(horizontal = 10.dp, vertical = 2.dp), style = MaterialTheme.typography.labelMedium) }
}

/* ---- The bars */

private val LocalBoard = staticCompositionLocalOf<Board?> { null }
/** The bars stand upright, one button below the other. */
private val LocalUpright = compositionLocalOf { false }

/** The hand that holds the pen may lie on the tools: nothing it does there counts. */
private fun Modifier.noPalm(b: Board?): Modifier = if (b == null) this else pointerInput(b) {
    awaitPointerEventScope {
        var hand = false
        while (true) {
            val e = awaitPointerEvent(PointerEventPass.Initial)
            if (e.changes.any { it.changedToDown() && it.type == PointerType.Touch }) hand = hand || b.surface.palm(e.changes.first().uptimeMillis)
            if (hand) e.changes.forEach { it.consume() }
            if (e.changes.none { it.pressed }) hand = false
        }
    }
}

@Composable
private fun Bar(modifier: Modifier = Modifier, content: @Composable () -> Unit) = Surface(modifier.noPalm(LocalBoard.current), RoundedCornerShape(26.dp), MaterialTheme.colorScheme.surfaceContainer, shadowElevation = 3.dp) {
    if (LocalUpright.current) Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 6.dp).widthIn(min = 52.dp), horizontalAlignment = Alignment.CenterHorizontally) { content() }
    else Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) { content() }
}
/** On a phone everything is to be seen at once, in as many rows as it takes. */
@Composable
private fun Wrapped(content: @Composable () -> Unit) = Surface(Modifier.noPalm(LocalBoard.current), RoundedCornerShape(26.dp), MaterialTheme.colorScheme.surfaceContainer, shadowElevation = 3.dp) {
    FlowRow(Modifier.animateContentSize(MaterialTheme.motionScheme.defaultSpatialSpec()).padding(horizontal = 10.dp, vertical = 4.dp), Arrangement.Center, Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically) { content() }
}
/** Upright the buttons stand closer, so that all of them fit on a tablet. */
@Composable
private fun close(): Modifier = if (LocalUpright.current) Modifier.height(40.dp) else Modifier
/** The same for the small ones, which stand closer in a row too. */
@Composable
private fun small(): Modifier = if (LocalUpright.current) Modifier.height(40.dp) else Modifier.width(40.dp)
@Composable
private fun Act(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) = IconButton(onClick, close(), enabled) { Icon(icon, label) }
@Composable
private fun Toggle(on: Boolean, icon: ImageVector, label: String, onClick: () -> Unit) = FilledTonalIconToggleButton(on, { onClick() }, close(), colors = toggleColors()) { Icon(icon, label) }
@Composable
private fun Gap() = if (LocalUpright.current) HorizontalDivider(Modifier.width(24.dp).padding(vertical = 4.dp)) else VerticalDivider(Modifier.height(24.dp).padding(horizontal = 4.dp))
@Composable
private fun Choice(on: Boolean, label: String, onClick: () -> Unit) =
    if (!LocalUpright.current) FilterChip(on, onClick, { Text(label) }, Modifier.padding(horizontal = 4.dp))
    else Surface(on, onClick, Modifier.padding(horizontal = 6.dp, vertical = 2.dp).width(76.dp), shape = RoundedCornerShape(12.dp), color = if (on) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent) {
        Text(label, Modifier.padding(horizontal = 4.dp, vertical = 10.dp), style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center)
    }

@Composable
private fun ZoomBar(b: Board, doc: CanvasDoc, may: Boolean, undo: Boolean, redo: Boolean, modifier: Modifier) {
    Bar(modifier) {
        if (may) {
            Act(CanvasIcons.undo, stringResource(R.string.cv_undo), undo, doc::undo)
            Act(CanvasIcons.redo, stringResource(R.string.cv_redo), redo, doc::redo)
            Gap()
        }
        val k = b.camera.k
        Act(CanvasIcons.minus, stringResource(R.string.cv_zoom_out), k > MIN_ZOOM) { b.surface.zoom(k * .8) }
        val reset = stringResource(R.string.cv_zoom_reset)
        TextButton({ b.surface.zoom(1.0) }, Modifier.semantics { contentDescription = reset }, contentPadding = PaddingValues(4.dp)) { Text(stringResource(R.string.cv_percent, (k * 100).roundToInt()), maxLines = 1) }
        Act(CanvasIcons.plus, stringResource(R.string.cv_zoom_in), k < MAX_ZOOM) { b.surface.zoom(k * 1.25) }
        Act(CanvasIcons.all, stringResource(R.string.cv_zoom_all), onClick = b.surface::showAll)
    }
}

@Composable
private fun Tools(b: Board, note: Note, paper: Pair<String, CanvasItem>?, kind: PaperKind, pictures: () -> Unit) = Bar {
    val places = stringResource(R.string.cv_bar)
    val shell = b.shell
    val t = b.tools
    val cards = stringResource(R.string.cv_card)
    val papers = stringResource(R.string.cv_paper)
    for (tool in TOOLS) Toggle(t.tool == tool, CanvasIcons.of(tool), stringResource(tool.label)) { b.pick(tool) }
    Act(CanvasIcons.image, stringResource(R.string.cv_image), onClick = pictures)
    Act(CanvasIcons.card, cards) { shell.menu(cards) { cardItems(b, note) } }
    Gap()
    Toggle(b.ruler != null, CanvasIcons.ruler, stringResource(R.string.cv_ruler)) { b.turnRuler() }
    Toggle(t.inkToShape, CanvasIcons.magic, stringResource(R.string.cv_ink_to_shape)) { b.change(t.copy(inkToShape = !t.inkToShape)) }
    Toggle(t.fingerDraws, CanvasIcons.finger, stringResource(R.string.cv_touch_draws)) { b.change(t.copy(touchDraws = !t.fingerDraws)) }
    Act(CanvasIcons.paper, papers) { shell.menu(papers) { paperItems(b, note, paper, kind) } }
    Act(CanvasIcons.bar, places) { shell.menu(places) { BarPlace.entries.map { p -> MenuItem.Entry(stringResource(p.label), check = p == b.tools.bar) { b.change(b.tools.copy(bar = p)) } } } }
    Toggle(false, CanvasIcons.unlock, stringResource(R.string.cv_read_only)) { b.toggleReadOnly() }
}

@Composable
private fun ReadOnlyTools(b: Board, canEdit: Boolean) = Bar {
    Toggle(true, CanvasIcons.of(Tool.Hand), stringResource(R.string.cv_hand)) {}
    if (canEdit) {
        Gap()
        Toggle(true, CanvasIcons.lock, stringResource(R.string.cv_edit_mode)) { b.toggleReadOnly() }
    }
}

/** For a phone: one row at the bottom that folds into a button. What the tool in hand can be set to opens with a second tap on it and goes when one draws. */
@Composable
private fun PhoneTools(b: Board, note: Note, paper: Pair<String, CanvasItem>?, kind: PaperKind, version: Int, pictures: () -> Unit, modifier: Modifier) = Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    val shell = b.shell
    val t = b.tools
    val name = stringResource(R.string.cv_tools)
    val more = stringResource(R.string.more)
    val motion = MaterialTheme.motionScheme
    // Out of the row and back into it.
    val rise = fadeIn(motion.defaultEffectsSpec()) + scaleIn(motion.defaultSpatialSpec(), .8f, TransformOrigin(.5f, 1f)) + slideInVertically(motion.defaultSpatialSpec()) { it / 2 }
    val sink = fadeOut(motion.fastEffectsSpec()) + scaleOut(motion.fastSpatialSpec(), .8f, TransformOrigin(.5f, 1f)) + slideOutVertically(motion.fastSpatialSpec()) { it / 2 }
    // What was selected, for as long as its row is on the way out.
    var last by remember { mutableStateOf(b.selected) }
    if (b.selected.isNotEmpty()) last = b.selected
    AnimatedVisibility(b.selected.isNotEmpty(), enter = rise, exit = sink) { Box(Modifier.padding(bottom = 8.dp)) { Options(b, version, true, last) } }
    val sets = t.tool != Tool.Select && t.tool != Tool.Hand && t.tool != Tool.Text
    AnimatedVisibility(b.options && sets && !b.folded && b.selected.isEmpty(), enter = rise, exit = sink) { Box(Modifier.padding(bottom = 8.dp)) { Options(b, version, true, emptySet()) } }
    // The row shrinks into the button at its end, and grows out of it.
    Box(Modifier.widthIn(max = 480.dp).fillMaxWidth(), Alignment.CenterEnd) {
        Surface(Modifier.noPalm(b), RoundedCornerShape(26.dp), MaterialTheme.colorScheme.surfaceContainer, shadowElevation = 3.dp) {
            AnimatedContent(b.folded, contentAlignment = Alignment.CenterEnd, label = "tools", transitionSpec = {
                fadeIn(motion.defaultEffectsSpec()) togetherWith fadeOut(motion.fastEffectsSpec()) using SizeTransform { _, _ -> motion.defaultSpatialSpec() }
            }) { folded ->
                if (folded) Box(Modifier.size(52.dp).clickable(role = Role.Button) { b.folded = false }, Alignment.Center) { Icon(CanvasIcons.of(t.tool), stringResource(R.string.unfold, name)) }
                else Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp).height(52.dp), verticalAlignment = Alignment.CenterVertically) {
                    @Composable fun Slot(content: @Composable () -> Unit) = Box(Modifier.weight(1f), Alignment.Center) { content() }
                    fun tap(tool: Tool) { if (t.tool == tool) b.options = !b.options else { b.pick(tool); b.options = true } }
                    for (tool in listOf(b.pen, Tool.Eraser, Tool.Select, Tool.Shape, Tool.Text) + REST.filter { it == t.tool })
                        Slot { Toggle(t.tool == tool, CanvasIcons.of(tool), stringResource(tool.label)) { tap(tool) } }
                    Slot { Toggle(false, CanvasIcons.unlock, stringResource(R.string.cv_read_only)) { b.toggleReadOnly() } }
                    Slot { Act(CanvasIcons.more, more) { shell.menu(more) { moreItems(b, note, paper, kind, pictures) } } }
                    Slot { Act(CanvasIcons.fold, stringResource(R.string.fold, name)) { b.finish(); b.options = false; b.folded = true } }
                }
            }
        }
    }
}

@Composable
private fun moreItems(b: Board, note: Note, paper: Pair<String, CanvasItem>?, kind: PaperKind, pictures: () -> Unit): List<MenuItem> {
    val t = b.tools
    fun icon(i: ImageVector): @Composable () -> Unit = { Icon(i, null) }
    return REST.map { tool -> MenuItem.Entry(stringResource(tool.label), icon(CanvasIcons.of(tool)), t.tool == tool) { b.pick(tool); b.options = true } } + listOf(
        MenuItem.Entry(stringResource(R.string.cv_image), icon(CanvasIcons.image), onSelect = pictures),
        MenuItem.Entry(stringResource(R.string.cv_card), icon(CanvasIcons.card), sub = { cardItems(b, note) }),
        MenuItem.Line,
        MenuItem.Entry(stringResource(R.string.cv_ruler), icon(CanvasIcons.ruler), b.ruler != null) { b.turnRuler() },
        MenuItem.Entry(stringResource(R.string.cv_ink_to_shape), icon(CanvasIcons.magic), t.inkToShape) { b.change(t.copy(inkToShape = !t.inkToShape)) },
        MenuItem.Entry(stringResource(R.string.cv_touch_draws), icon(CanvasIcons.finger), t.fingerDraws) { b.change(t.copy(touchDraws = !t.fingerDraws)) },
        MenuItem.Entry(stringResource(R.string.cv_paper), icon(CanvasIcons.paper), sub = { paperItems(b, note, paper, kind) }),
    )
}

@Composable
private fun paperItems(b: Board, note: Note, paper: Pair<String, CanvasItem>?, kind: PaperKind): List<MenuItem> =
    PaperKind.entries.map { k -> MenuItem.Entry(stringResource(k.label), check = k == kind) { b.doc.edit(mapOf((paper?.first ?: paperId(note.id)) to Paper(0.0, k))) } }

@Composable
private fun cardItems(b: Board, note: Note): List<MenuItem> {
    val state by b.shell.tasker.state.collectAsState()
    val untitled = stringResource(R.string.untitled_page)
    // shortcut: only the first 300 tasks; the menu has to search on its own once projects with more need it.
    val all = state.pages.filter { it.projectId == note.projectId && it.id != note.id }.map { n -> MenuItem.Entry("${n.icon.ifEmpty { "📄" }} ${n.title.ifBlank { untitled }}") { b.addCard("/s/${n.id}") } } +
        state.ws?.tasks.orEmpty().asSequence().filter { it.projectId == note.projectId && it.ref != null && !it.doc && it.status != SetStatus.Done }.take(MAX_CARDS).map { MenuItem.Entry("$${it.ref} ${it.title}") { b.addCard("$${it.ref}") } }
    return if (all.isEmpty()) listOf(MenuItem.Head(stringResource(R.string.cv_no_cards))) else listOf(MenuItem.Filter(stringResource(R.string.cv_find_card))) + all
}

/** The row above the tools: what the tool in hand can be set to, or what can be done with what is selected. */
@Composable
private fun Options(b: Board, version: Int, phone: Boolean = false, selected: Set<String> = b.selected) {
    val bar: @Composable (@Composable () -> Unit) -> Unit = { if (phone) Wrapped(it) else Bar(content = it) }
    val t = b.tools
    if (selected.isNotEmpty()) return bar {
        val chosen = remember(b.selected, version) { b.chosen.map { it.second } }
        Text(stringResource(R.string.cv_selected, selected.size), Modifier.padding(horizontal = 10.dp), style = MaterialTheme.typography.labelMedium)
        Act(CanvasIcons.trash, stringResource(R.string.cv_delete), onClick = b::remove)
        Act(CanvasIcons.copy, stringResource(R.string.cv_duplicate)) { b.paste(chosen) }
        Act(CanvasIcons.front, stringResource(R.string.cv_front)) { b.lay(true) }
        Act(CanvasIcons.back, stringResource(R.string.cv_back)) { b.lay(false) }
        if (chosen.any { it is Drawn || it is Words || it is Sticky }) { Gap(); Colors(if (chosen.all { it is Sticky }) STICKIES else COLORS, null, null) { b.recolor(it) } }
    }
    when (t.tool) {
        Tool.Select, Tool.Hand, Tool.Text -> {}
        Tool.Sticky -> bar { Colors(STICKIES, t.sticky, null) { b.change(t.copy(sticky = it)) } }
        Tool.Eraser -> bar {
            for (part in listOf(false, true)) Choice(t.part == part, stringResource(if (part) R.string.cv_erase_part else R.string.cv_erase_stroke)) { b.change(t.copy(part = part)) }
            Gap()
            Sizes(RUBBERS, t.rubber) { b.change(t.copy(rubber = it)) }
        }
        else -> bar {
            val style = t.style(t.tool)!!
            if (phone && t.tool in INKS) { for (tool in INKS) Toggle(t.tool == tool, CanvasIcons.of(tool), stringResource(tool.label)) { b.pick(tool) }; Gap() }
            if (t.tool == Tool.Shape) {
                for (k in ShapeKind.entries) Toggle(t.kind == k, CanvasIcons.of(k), stringResource(k.label)) { b.change(t.copy(kind = k)) }
                Choice(t.fill, stringResource(R.string.cv_fill)) { b.change(t.copy(fill = !t.fill)) }
                Gap()
            }
            Sizes(SIZES.getValue(t.tool), style.size) { b.change(t.with(t.tool, style.copy(size = it))) }
            Gap()
            Colors(if (t.tool == Tool.Marker) MARKERS else COLORS, style.color, b.shell) { b.change(t.with(t.tool, style.copy(color = it))) }
        }
    }
}

/** How far the buttons of the ring swing while it opens: 100 degrees. */
private const val SWING = 1.75
private val AWAY = 10000.dp

/** Around the pen: outside the tools, inside what the one in hand can be set to. A colour or a width closes it, as one goes on writing then.
 *  [grown] goes from 0 to 1 as it opens: it grows out of the [pen] while the buttons swing into their places, and back. `cv-ring` in canvas.css does the same. */
@Composable
private fun BoxScope.ToolRing(b: Board, doc: CanvasDoc, undo: Boolean, redo: Boolean, pen: Pt, at: Pt, scale: Float, grown: () -> Float) {
    val t = b.tools
    val style = t.style(t.tool)
    val name = stringResource(R.string.cv_tools)
    fun set(to: CanvasTools) { b.change(to); b.ring = null }
    val colors = when { style != null -> if (t.tool == Tool.Marker) MARKERS else COLORS; t.tool == Tool.Sticky -> STICKIES; else -> emptyList() }
    val sizes = if (style != null) SIZES.getValue(t.tool) else if (t.tool == Tool.Eraser) RUBBERS else emptyList()
    val tiny = Modifier.size(34.dp)
    Surface(
        Modifier.align(AbsoluteAlignment.TopLeft).absoluteOffset((at.x - Ring.SIZE).dp, (at.y - Ring.SIZE).dp).requiredSize((2 * Ring.SIZE).dp)
            // While it closes it is only to be seen: it lies far away, where no touch reaches it, and is drawn back here.
            .then(if (b.ring != null) Modifier else Modifier.absoluteOffset(x = AWAY).drawWithContent { translate(left = -AWAY.toPx()) { this@drawWithContent.drawContent() } })
            .graphicsLayer {
            val g = grown()
            scaleX = scale * g; scaleY = scale * g; alpha = (g * 2).coerceIn(0f, 1f)
            translationX = ((pen.x - at.x) * (1 - g)).dp.toPx(); translationY = ((pen.y - at.y) * (1 - g)).dp.toPx()
        }.noPalm(b).semantics { contentDescription = name },
        CircleShape, MaterialTheme.colorScheme.surfaceContainer, shadowElevation = 6.dp,
    ) {
        Box(contentAlignment = Alignment.Center) {
            @Composable fun Spot(i: Int, n: Int, r: Double, content: @Composable () -> Unit) = Ring.place(i, n, r).let {
                Box(Modifier.absoluteOffset {
                    val turn = (grown() - 1) * SWING
                    IntOffset((it.x * cos(turn) - it.y * sin(turn)).dp.roundToPx(), (it.x * sin(turn) + it.y * cos(turn)).dp.roundToPx())
                }) { content() }
            }
            val outer = TOOLS.size + 2
            TOOLS.forEachIndexed { i, tool -> Spot(i, outer, Ring.TOOLS) {
                Toggle(t.tool == tool, CanvasIcons.of(tool), stringResource(tool.label)) { b.pick(tool); if (tool == Tool.Select || tool == Tool.Hand || tool == Tool.Text) b.ring = null }
            } }
            Spot(TOOLS.size, outer, Ring.TOOLS) { Act(CanvasIcons.undo, stringResource(R.string.cv_undo), undo, doc::undo) }
            Spot(TOOLS.size + 1, outer, Ring.TOOLS) { Act(CanvasIcons.redo, stringResource(R.string.cv_redo), redo, doc::redo) }
            val inner = colors.size + sizes.size
            colors.forEachIndexed { i, c -> Spot(i, inner, Ring.OPTIONS) { Swatch(c, (if (style != null) style.color else t.sticky) == c, tiny) { set(if (style != null) t.with(t.tool, style.copy(color = c)) else t.copy(sticky = c)) } } }
            sizes.forEachIndexed { i, n -> Spot(colors.size + i, inner, Ring.OPTIONS) { SizeDot(n, sizes.last(), (style?.size ?: t.rubber) == n, tiny) { set(if (style != null) t.with(t.tool, style.copy(size = n)) else t.copy(rubber = n)) } } }
            Act(CanvasIcons.close, stringResource(R.string.cv_close_ring)) { b.ring = null }
        }
    }
}

/** [own]: also a colour that is not in the row. */
@Composable
private fun Colors(colors: List<String>, now: String?, own: Shell?, pick: (String) -> Unit) {
    val other = stringResource(R.string.cv_own_color)
    val hint = stringResource(R.string.cv_own_color_hint)
    for (c in colors + listOfNotNull(now.takeIf { it != null && it !in colors })) Swatch(c, now == c, small()) { pick(c) }
    if (own != null) Act(CanvasIcons.plus, other) { own.menu(other) { listOf(MenuItem.Input(hint, now.orEmpty()) { v -> v.trim().let { if (it.startsWith("#")) it else "#$it" }.lowercase().takeIf(Regex("#[0-9a-f]{6}")::matches)?.let(pick) }) } }
}

@Composable
private fun Swatch(c: String, on: Boolean, modifier: Modifier, pick: () -> Unit) {
    val label = if (c.isEmpty()) stringResource(R.string.cv_color_ink) else stringResource(R.string.cv_color, c)
    IconButton(pick, modifier.semantics { contentDescription = label; selected = on }) {
        Box(Modifier.size(28.dp).then(if (on) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, CircleShape) else Modifier).padding(4.dp).background(if (c.isEmpty()) MaterialTheme.colorScheme.onSurface else hexColor(c), CircleShape))
    }
}

@Composable
private fun Sizes(sizes: List<Double>, now: Double, pick: (Double) -> Unit) { for (n in sizes) SizeDot(n, sizes.last(), n == now, small()) { pick(n) } }

@Composable
private fun SizeDot(n: Double, most: Double, on: Boolean, modifier: Modifier, pick: () -> Unit) {
    val label = stringResource(R.string.cv_size, if (n % 1 == 0.0) n.toInt().toString() else n.toString())
    IconButton(pick, modifier.semantics { contentDescription = label; selected = on }) {
        Box(Modifier.size(32.dp).background(if (on) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent, CircleShape), Alignment.Center) {
            Box(Modifier.size((4 + n / most * 14).dp).background(if (on) MaterialTheme.colorScheme.onSecondaryContainer else MaterialTheme.colorScheme.onSurfaceVariant, CircleShape))
        }
    }
}
