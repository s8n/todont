// Port of packages/shared/src/quickadd.ts.
//
// Quick Add: one line of text in, a task's fields out.
//
//   buy milk tomorrow 5pm #shopping list /dairy @errand p2 {fri} !30m for 20m
//
// Project and section names may contain spaces, so they are matched against
// the names that exist (longest first) rather than cut at the next space.

package zone.ave.todont.logic

import zone.ave.todont.data.Recurrence

data class NamedRef(val id: String, val name: String, val projectId: String? = null)

data class QuickAddContext(
    val today: DateStr,
    val projects: List<NamedRef> = emptyList(),
    /** Sections of every project; only those of the chosen project are matched. */
    val sections: List<NamedRef> = emptyList(),
    /** People who can be assigned with +name. */
    val users: List<NamedRef> = emptyList(),
    /** Project the task goes to when the text names none. */
    val defaultProjectId: String? = null,
    /** Set to false to leave dates in the title. */
    val dates: Boolean = true,
    /** Exact phrases (as matched) that should stay in the title. */
    val ignore: List<String> = emptyList(),
)

data class Span(val start: Int, val end: Int, val kind: String)

data class QuickAddReminder(val kind: String, val at: String?, val minutesBefore: Int?)

data class QuickAddResult(
    var title: String = "",
    var projectId: String? = null,
    var sectionId: String? = null,
    val labels: MutableList<String> = mutableListOf(),
    var priority: Int? = null,
    var dueDate: DateStr? = null,
    var dueTime: String? = null,
    var recurrence: Recurrence? = null,
    var deadline: DateStr? = null,
    var durationMin: Int? = null,
    var assigneeId: String? = null,
    val reminders: MutableList<QuickAddReminder> = mutableListOf(),
    /** Where each recognized piece sits in the input, for highlighting. */
    val spans: MutableList<Span> = mutableListOf(),
)

private fun isSpace(s: String, i: Int): Boolean = i < 0 || i >= s.length || isJsSpace(s[i])

/** Longest candidate whose name the text continues with at `pos`, on a word boundary. */
private fun matchName(lower: String, pos: Int, items: List<NamedRef>): NamedRef? {
    var best: NamedRef? = null
    for (it in items) {
        val name = it.name.jsTrim().lowercase()
        if (name.isEmpty() || !lower.startsWith(name, pos) || !isSpace(lower, pos + name.length)) continue
        if (best == null || name.length > best.name.jsTrim().length) best = it
    }
    return best
}

private val DURATION = jsRegex("^(\\d+(?:\\.\\d+)?)\\s?(minutes?|mins?|m|hours?|hrs?|h)(?=\\s|$)")

private fun matchDuration(s: String): Pair<Int, Int>? {
    val m = DURATION.find(s) ?: return null
    val n = m.g(1)!!.toDouble()
    // Math.round: halves go up.
    val min = if (m.g(2)!!.startsWith("h")) Math.floor(n * 60 + 0.5) else Math.floor(n + 0.5)
    if (min > Int.MAX_VALUE) return null
    return if (min > 0) Pair(m.value.length, min.toInt()) else null
}

private val LINK_START = jsRegex("^(https?:\\/\\/|\\[)")
private val LABEL = jsRegex("^@([^\\s@#]+)")
private val PRIORITY = jsRegex("^p([1-4])(?=\\s|$)")

fun parseQuickAdd(text: String, ctx: QuickAddContext): QuickAddResult {
    val lower = text.lowercase()
    val res = QuickAddResult()
    val ignore = ctx.ignore.map { it.lowercase() }.toSet()
    val ignored = { start: Int, end: Int -> ignore.contains(lower.jsSlice(start, end)) }
    val wordStarts = ArrayList<Int>()
    for (i in text.indices) {
        if (!isSpace(text, i) && isSpace(text, i - 1)) wordStarts.add(i)
    }

    // The project decides which sections can match, so find it first.
    var projectSpan: Span? = null
    for (i in wordStarts) {
        if (text[i] != '#') continue
        val p = matchName(lower, i + 1, ctx.projects)
        if (p != null && !ignored(i, i + 1 + p.name.jsTrim().length)) {
            res.projectId = p.id
            projectSpan = Span(i, i + 1 + p.name.jsTrim().length, "project")
            break
        }
    }
    val projectId = res.projectId ?: ctx.defaultProjectId
    val sections = ctx.sections.filter { it.projectId == projectId }

    var dateSeen = false
    var pos = 0
    for (i in wordStarts) {
        if (i < pos) continue
        val add = { len: Int, kind: String ->
            if (ignored(i, i + len)) false
            else {
                res.spans.add(Span(i, i + len, kind))
                pos = i + len
                true
            }
        }
        if (projectSpan != null && i == projectSpan.start) {
            res.spans.add(projectSpan)
            pos = projectSpan.end
            continue
        }
        val ch = text[i]
        val rest = lower.jsSlice(i)
        // Leave links alone; a URL can contain any of the trigger characters.
        if (LINK_START.containsMatchIn(rest)) continue

        if (ch == '@') {
            val m = LABEL.find(text.jsSlice(i))
            if (m != null && add(m.value.length, "label")) {
                if (!res.labels.contains(m.g(1)!!)) res.labels.add(m.g(1)!!)
                continue
            }
        }
        if (ch == '/' && res.sectionId == null) {
            val s = matchName(lower, i + 1, sections)
            if (s != null && add(1 + s.name.jsTrim().length, "section")) {
                res.sectionId = s.id
                continue
            }
        }
        if (ch == '+' && res.assigneeId == null) {
            val u = matchName(lower, i + 1, ctx.users)
            if (u != null && add(1 + u.name.jsTrim().length, "assignee")) {
                res.assigneeId = u.id
                continue
            }
        }
        if (res.priority == null) {
            val m = PRIORITY.find(rest)
            if (m != null && add(2, "priority")) {
                res.priority = m.g(1)!!.toInt()
                continue
            }
        }
        if (!ctx.dates) continue

        if (ch == '{' && res.deadline == null) {
            val close = rest.indexOf('}')
            if (close > 1) {
                val inner = rest.jsSlice(1, close).jsTrim()
                val d = matchDate(inner, ctx.today)
                if (d != null && d.first == inner.length && isSpace(rest, close + 1) && add(close + 1, "deadline")) {
                    res.deadline = d.second
                    continue
                }
            }
        }
        if (ch == '!' && rest.length > 1) {
            val body = rest.jsSlice(1)
            val dur = matchDuration(body)
            if (dur != null && add(1 + dur.first, "reminder")) {
                res.reminders.add(QuickAddReminder("before", null, dur.second))
                continue
            }
            val dm = matchDatePhrase(body, ctx.today)
            if (dm != null && dm.recurrence == null && dm.date != null && dm.time != null && add(1 + dm.len, "reminder")) {
                res.reminders.add(QuickAddReminder("at", "${dm.date}T${dm.time}", null))
                continue
            }
        }
        if (res.durationMin == null && rest.startsWith("for ")) {
            val dur = matchDuration(rest.jsSlice(4))
            if (dur != null && add(4 + dur.first, "duration")) {
                res.durationMin = dur.second
                continue
            }
        }
        if (!dateSeen) {
            val dm = matchDatePhrase(rest, ctx.today)
            if (dm != null && add(dm.len, "date")) {
                dateSeen = true
                res.dueDate = dm.date
                res.dueTime = dm.time
                res.recurrence = dm.recurrence
                continue
            }
        }
    }

    // The title is whatever was not recognized.
    val title = StringBuilder()
    var at = 0
    res.spans.sortBy { it.start }
    for (sp in res.spans) {
        title.append(text.jsSlice(at, sp.start))
        at = sp.end
    }
    title.append(text.jsSlice(at))
    res.title = title.toString().collapseSpaces().jsTrim()
    return res
}

private val BULLET = jsRegex("^\\s*(?:[-*•]|\\[[ x]?\\])\\s+")

/**
 * The lines that came into a one-line field when its text went from `before`
 * to `after`, without their bullets: each becomes a task of its own, as in the
 * web app. Empty when it was only the Enter key.
 */
fun pastedLines(before: String, after: String): List<String> {
    val head = before.commonPrefixWith(after)
    val tail = before.substring(head.length).commonSuffixWith(after.substring(head.length))
    return after.substring(head.length, after.length - tail.length).split('\n', '\r').map { it.replace(BULLET, "").jsTrim() }.filter { it.isNotEmpty() }
}
