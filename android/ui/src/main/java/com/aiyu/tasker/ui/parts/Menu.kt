package com.aiyu.tasker.ui.parts

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aiyu.tasker.ui.R
import com.aiyu.tasker.ui.theme.clickHaptics
import kotlinx.coroutines.launch

/** The entries of the desktop's context menus (`src/client/ui/Menu.tsx`). */
sealed interface MenuItem {
    data object Line : MenuItem
    data class Head(val text: String) : MenuItem
    /** Small buttons in one row, like the priority. */
    data class Chips(val label: String, val chips: List<Chip>) : MenuItem
    /** A text field; done hands the text over and closes the menu. */
    data class Input(val placeholder: String, val value: String = "", val onSubmit: (String) -> Unit) : MenuItem
    /** A search field that hides what does not contain the text. */
    data class Filter(val placeholder: String) : MenuItem
    data class Entry(
        val label: String,
        val icon: (@Composable () -> Unit)? = null,
        val check: Boolean = false,
        val enabled: Boolean = true,
        val danger: Boolean = false,
        /** The menu stays open, for labels. */
        val keep: Boolean = false,
        val sub: (@Composable () -> List<MenuItem>)? = null,
        val onSelect: () -> Unit = {},
    ) : MenuItem
}

data class Chip(val label: String, val on: Boolean = false, val icon: (@Composable () -> Unit)? = null, val onSelect: () -> Unit)

/** [items] is composed, so ticks follow the state while the menu stays open. */
data class MenuSpec(val title: String, val items: @Composable () -> List<MenuItem>)

/** Long menus do not fit beside a finger, so every menu is a sheet; a submenu slides in from the side. */
@Composable
fun MenuSheet(spec: MenuSpec, onClose: () -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val stack = remember(spec) { mutableStateListOf(spec) }
    val close: () -> Unit = { scope.launch { sheet.hide() }.invokeOnCompletion { onClose() } }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = sheet, modifier = Modifier.clickHaptics()) {
        AnimatedContent(
            stack.toList(),
            transitionSpec = {
                val into = if (targetState.size >= initialState.size) 1 else -1
                (slideInHorizontally { into * it / 4 } + fadeIn()) togetherWith (slideOutHorizontally { -into * it / 4 } + fadeOut())
            },
            label = "submenu",
        ) { pages ->
            val page = pages.last()
            Column {
                Row(Modifier.fillMaxWidth().padding(start = if (pages.size > 1) 8.dp else 24.dp, end = 24.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (pages.size > 1) IconButton({ stack.removeAt(stack.lastIndex) }) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back))
                    }
                    Text(page.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                MenuList(page.items(), { stack.add(it) }, close)
            }
        }
    }
}

@Composable
private fun MenuList(items: List<MenuItem>, open: (MenuSpec) -> Unit, close: () -> Unit) {
    var filter by remember { mutableStateOf("") }
    val shown = if (filter.isBlank()) items else items.filter { it !is MenuItem.Entry || it.label.contains(filter.trim(), ignoreCase = true) }
    val indent = items.any { it is MenuItem.Entry && it.check }
    LazyColumn(Modifier.heightIn(max = 560.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
        items(shown) { item ->
            when (item) {
                MenuItem.Line -> HorizontalDivider(Modifier.padding(vertical = 6.dp, horizontal = 24.dp))
                is MenuItem.Head -> Text(
                    item.text, Modifier.padding(start = 24.dp, end = 24.dp, top = 14.dp, bottom = 4.dp).semantics { heading() },
                    MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium,
                )
                is MenuItem.Chips -> ChipRow(item, close)
                is MenuItem.Input -> MenuInput(item, close)
                is MenuItem.Filter -> OutlinedTextField(
                    filter, { filter = it }, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp),
                    placeholder = { Text(item.placeholder) }, singleLine = true, shape = MaterialTheme.shapes.medium,
                )
                is MenuItem.Entry -> EntryRow(item, indent, open, close)
            }
        }
    }
}

@Composable
private fun EntryRow(item: MenuItem.Entry, indent: Boolean, open: (MenuSpec) -> Unit, close: () -> Unit) = Row(
    Modifier.fillMaxWidth()
        .clickable(item.enabled) {
            val sub = item.sub
            if (sub != null) open(MenuSpec(item.label, sub)) else {
                item.onSelect()
                if (!item.keep) close()
            }
        }
        .alpha(if (item.enabled) 1f else 0.38f)
        .heightIn(min = 48.dp).padding(horizontal = 24.dp, vertical = 8.dp),
    horizontalArrangement = Arrangement.spacedBy(16.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    if (indent) Box(Modifier.size(20.dp)) { if (item.check) Icon(Icons.Rounded.Check, stringResource(R.string.selected), tint = MaterialTheme.colorScheme.primary) }
    item.icon?.invoke()
    Text(item.label, Modifier.weight(1f), if (item.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface, style = MaterialTheme.typography.bodyLarge)
    if (item.sub != null) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun ChipRow(item: MenuItem.Chips, close: () -> Unit) = Column(Modifier.padding(vertical = 4.dp)) {
    if (item.label.isNotEmpty()) Text(
        item.label, Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
        MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium,
    )
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 24.dp), Arrangement.spacedBy(6.dp)) {
        for (c in item.chips) ToggleButton(c.on, { c.onSelect(); close() }) {
            c.icon?.invoke()
            if (c.label.isNotEmpty()) Text(c.label, Modifier.padding(start = if (c.icon != null) 8.dp else 0.dp))
        }
    }
}

@Composable
private fun MenuInput(item: MenuItem.Input, close: () -> Unit) {
    var text by remember(item.value) { mutableStateOf(item.value) }
    val submit = { if (text.isNotBlank()) { item.onSubmit(text.trim()); close() } }
    OutlinedTextField(
        text, { text = it }, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 4.dp),
        placeholder = { Text(item.placeholder) }, singleLine = true, shape = MaterialTheme.shapes.medium,
        trailingIcon = { IconButton({ submit() }, enabled = text.isNotBlank()) { Icon(Icons.Rounded.Check, stringResource(R.string.apply)) } },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions { submit() },
    )
}
