package zone.ave.todont.logic

// Port of packages/shared/src/tabs.ts: which tabs the bottom bar shows.
// Browse is always there, last, and is not part of the stored list.

val DEFAULT_TABS = listOf("inbox", "today", "upcoming")
/** Most tabs besides Browse: five in all is what fits a narrow phone. */
const val MAX_TABS = 4

/**
 * The tabs to show; `stored` is null while nothing was chosen. Projects
 * `isOpen` does not know (deleted, archived, left) are passed over without
 * being forgotten.
 */
fun bottomTabs(stored: List<String>?, isOpen: (String) -> Boolean): List<String> =
    stored?.filter { it in DEFAULT_TABS || isOpen(it) }?.distinct()?.take(MAX_TABS) ?: DEFAULT_TABS

/** `shown` with one tab switched on or off: the built-in ones first in their usual order, then projects as they were added. */
fun toggleTab(shown: List<String>, tab: String, on: Boolean): List<String> {
    val rest = shown - tab
    if (!on) return rest
    if (rest.size >= MAX_TABS) return shown
    val next = rest + tab
    return DEFAULT_TABS.filter { it in next } + next.filter { it !in DEFAULT_TABS }
}
