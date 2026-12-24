package com.aiyu.tasker.engine.logic

/** How much room the window has. All widths here are in dp; `Adaptive.kt` hands them to Compose. */
enum class Widths { Compact, Medium, Expanded, Large }

/** [projects]: they stay open beside the rail. [beside]: width of the part at the side, 0 if what is open fills the screen. */
data class Panes(val widths: Widths, val projects: Boolean, val beside: Int)

private const val RAIL = 80
private const val PROJECTS = 300
private const val MAIN = 360

/** The one place that decides. [open]: a task or page is open. [folded]: the projects were folded away. */
fun panes(width: Int, height: Int, open: Boolean, folded: Boolean): Panes {
    val widths = when {
        width < 600 || height < 480 -> Widths.Compact // a phone lying down is still a phone
        width < 840 -> Widths.Medium
        width < 1200 -> Widths.Expanded
        else -> Widths.Large
    }
    val room = width - RAIL
    val wish = if (!open) 0 else when (widths) {
        Widths.Compact -> 0
        Widths.Medium -> if (width >= 720) room / 2 else 0
        Widths.Expanded -> 400
        Widths.Large -> 440
    }
    // The main part never gets narrower than 360; the projects give way before the part at the side does.
    val beside = if (wish == 0) 0 else minOf(wish, room - MAIN)
    return Panes(widths, widths == Widths.Large && !folded && room - PROJECTS - beside >= MAIN, beside)
}
