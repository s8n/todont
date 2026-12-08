// Port of packages/shared/src/filter.ts.
//
// Saved-filter query language, close to Todoist's:
//
//   p1 & today
//   (@waiting | @next) & #work & !subtask
//   overdue, today, no date        <- commas make separate groups

package app.todont.android.logic

import app.todont.android.data.Task

class FilterContext(
    val today: DateStr,
    /** The user running the filter. */
    val me: String,
    val projectName: (String) -> String?,
    val sectionName: (String) -> String?,
    val userName: (String) -> String?,
    /** Whether the project has more than one member. */
    val isShared: (String) -> Boolean,
    /** Local calendar date of a timestamp, for `created:` terms. */
    val dateOf: (Long) -> DateStr,
)

typealias Pred = (Task, FilterContext) -> Boolean

class FilterGroup(
    /** The source text of this comma-separated part. */
    val text: String,
    val test: Pred,
)

class FilterError(message: String) : Exception(message)

/** k is one of & | ! ( ) or "term". */
private class Tok(val k: String, val text: String = "")

private fun tokenize(src: String): List<Tok> {
    val out = ArrayList<Tok>()
    val buf = StringBuilder()
    val flush = {
        val t = buf.toString().jsTrim()
        if (t.isNotEmpty()) out.add(Tok("term", t))
        buf.setLength(0)
    }
    var i = 0
    while (i < src.length) {
        val c = src[i]
        if (c == '\\' && i + 1 < src.length) {
            buf.append(src[++i])
        } else if (c == '&' || c == '|' || c == '(' || c == ')') {
            flush()
            out.add(Tok(c.toString()))
        } else if (c == '!' && buf.toString().jsTrim().isEmpty()) {
            out.add(Tok("!"))
        } else {
            buf.append(c)
        }
        i++
    }
    flush()
    return out
}

private fun wildcard(pattern: String): (String?) -> Boolean {
    val p = pattern.jsTrim().lowercase()
    if (!p.contains('*')) return { s -> s?.jsTrim()?.lowercase() == p }
    val re = Regex("^" + p.split('*').joinToString(".*") { if (it.isEmpty()) "" else Regex.escape(it) } + "\\z")
    return { s -> s != null && re.containsMatchIn(s.jsTrim().lowercase()) }
}

private val REL_DAYS = jsRegex("^([+-]?\\d+)\\s+days?$")

private fun dateArg(text: String, today: DateStr): DateStr {
    val s = text.jsTrim().lowercase()
    val rel = REL_DAYS.find(s)
    if (rel != null) {
        val n = rel.g(1)!!.toIntOrNull() ?: throw FilterError("\"${text.jsTrim()}\" is not a date")
        return addDays(today, n)
    }
    val m = matchDate(s, today)
    if (m == null || m.first != s.length) throw FilterError("\"${text.jsTrim()}\" is not a date")
    return m.second
}

private val T_PRIORITY = jsRegex("^p([1-4])$")
private val T_SEARCH = jsRegex("^search:(.*)$")
private val T_ASSIGNED = jsRegex("^assigned to:(.*)$")
private val T_NEXT_DAYS = jsRegex("^(?:next )?(\\d+) days?$")
private val T_PAST_DAYS = jsRegex("^-(\\d+) days?$")
private val T_FIELD = jsRegex("^(due|date|deadline|created)(?: (before|after))?:(.*)$")
private val HASHES = Regex("^#+")

private fun term(raw: String): Pred {
    val s = raw.lowercase().collapseSpaces().jsTrim()

    if (s == "all" || s == "view all") return { _, _ -> true }
    if (s == "overdue" || s == "over due" || s == "od") return { t, c -> !t.dueDate.isNullOrEmpty() && t.dueDate < c.today }
    if (s == "no date" || s == "no due date") return { t, _ -> t.dueDate.isNullOrEmpty() }
    if (s == "no time") return { t, _ -> !t.dueDate.isNullOrEmpty() && t.dueTime.isNullOrEmpty() }
    if (s == "recurring") return { t, _ -> t.recurrence != null }
    if (s == "no priority") return { t, _ -> t.priority == 4 }
    if (s == "no labels" || s == "no label") return { t, _ -> t.labels.isEmpty() }
    if (s == "no section") return { t, _ -> t.sectionId.isNullOrEmpty() }
    if (s == "no deadline") return { t, _ -> t.deadline.isNullOrEmpty() }
    if (s == "subtask") return { t, _ -> !t.parentId.isNullOrEmpty() }
    if (s == "assigned") return { t, _ -> !t.assigneeId.isNullOrEmpty() }
    if (s == "shared") return { t, c -> c.isShared(t.projectId) }

    var m: MatchResult?
    m = T_PRIORITY.find(s)
    if (m != null) {
        val p = m.g(1)!!.toInt()
        return { t, _ -> t.priority == p }
    }
    if (s.startsWith("@")) {
        val w = wildcard(s.substring(1))
        return { t, _ -> t.labels.any { l -> w(l) } }
    }
    if (s.startsWith("#")) {
        val w = wildcard(HASHES.replace(s, ""))
        return { t, c -> w(c.projectName(t.projectId)) }
    }
    if (s.startsWith("/")) {
        val w = wildcard(s.substring(1))
        return { t, c -> !t.sectionId.isNullOrEmpty() && w(c.sectionName(t.sectionId)) }
    }
    m = T_SEARCH.find(s)
    if (m != null) {
        val q = m.g(1)!!.jsTrim()
        return { t, _ -> t.title.lowercase().contains(q) || t.description.lowercase().contains(q) }
    }
    m = T_ASSIGNED.find(s)
    if (m != null) {
        val who = m.g(1)!!.jsTrim()
        if (who == "me") return { t, c -> t.assigneeId == c.me }
        if (who == "others") return { t, c -> !t.assigneeId.isNullOrEmpty() && t.assigneeId != c.me }
        val w = wildcard(who)
        return { t, c -> !t.assigneeId.isNullOrEmpty() && w(c.userName(t.assigneeId)) }
    }
    m = T_NEXT_DAYS.find(s)
    if (m != null) {
        val n = m.g(1)!!.toIntOrNull() ?: throw FilterError("\"$s\" is not a date")
        return { t, c -> !t.dueDate.isNullOrEmpty() && t.dueDate >= c.today && t.dueDate < addDays(c.today, n) }
    }
    m = T_PAST_DAYS.find(s)
    if (m != null) {
        val n = m.g(1)!!.toIntOrNull() ?: throw FilterError("\"$s\" is not a date")
        return { t, c -> !t.dueDate.isNullOrEmpty() && t.dueDate < c.today && t.dueDate >= addDays(c.today, -n) }
    }
    m = T_FIELD.find(s)
    if (m != null) {
        val field = m.g(1)!!
        val rel = m.g(2)
        val arg = m.g(3)!!
        dateArg(arg, "2000-01-01") // surface a bad date when the filter is saved, not when it runs
        return fun(t: Task, c: FilterContext): Boolean {
            val v = (if (field == "deadline") t.deadline else if (field == "created") c.dateOf(t.createdAt) else t.dueDate)
            if (v.isNullOrEmpty()) return false
            val d = dateArg(arg, c.today)
            return if (rel == "before") v < d else if (rel == "after") v > d else v == d
        }
    }
    // Anything else has to be a date: "today", "fri", "12 dec", "next week".
    dateArg(s, "2000-01-01")
    return { t, c -> t.dueDate == dateArg(s, c.today) }
}

private class Parser(val toks: List<Tok>) {
    var i = 0
    fun peek(): Tok? = toks.getOrNull(i)

    fun or(): Pred {
        var left = and()
        while (peek()?.k == "|") {
            i++
            val l = left
            val r = and()
            left = { t, c -> l(t, c) || r(t, c) }
        }
        return left
    }

    fun and(): Pred {
        var left = not()
        while (peek()?.k == "&") {
            i++
            val l = left
            val r = not()
            left = { t, c -> l(t, c) && r(t, c) }
        }
        return left
    }

    fun not(): Pred {
        val t = peek() ?: throw FilterError("The filter ends where a term was expected")
        if (t.k == "!") {
            i++
            val inner = not()
            return { task, c -> !inner(task, c) }
        }
        if (t.k == "(") {
            i++
            val inner = or()
            if (peek()?.k != ")") throw FilterError("Missing closing bracket")
            i++
            return inner
        }
        if (t.k == "term") {
            i++
            return term(t.text)
        }
        throw FilterError("Unexpected \"${t.k}\"")
    }
}

private fun parseExpr(toks: List<Tok>): Pred {
    val parser = Parser(toks)
    val p = parser.or()
    if (parser.i < toks.size) throw FilterError("Unexpected \"${toks[parser.i].k}\"")
    return p
}

/** Split on top-level commas (not inside brackets, not escaped). */
private fun splitGroups(src: String): List<String> {
    val out = ArrayList<String>()
    var depth = 0
    val buf = StringBuilder()
    var i = 0
    while (i < src.length) {
        val c = src[i]
        if (c == '\\' && i + 1 < src.length) {
            buf.append(c).append(src[++i])
            i++
            continue
        }
        if (c == '(') depth++
        if (c == ')') depth--
        if (c == ',' && depth == 0) {
            out.add(buf.toString())
            buf.setLength(0)
        } else buf.append(c)
        i++
    }
    out.add(buf.toString())
    return out.map { it.jsTrim() }.filter { it.isNotEmpty() }
}

/** Parse a filter query. Throws FilterError with a message fit to show the user. */
fun parseFilter(query: String): List<FilterGroup> {
    val groups = splitGroups(query)
    if (groups.isEmpty()) throw FilterError("The filter is empty")
    return groups.map { text -> FilterGroup(text, parseExpr(tokenize(text))) }
}

/** Returns null if the query is valid, otherwise the reason it is not. */
fun filterError(query: String): String? =
    try {
        parseFilter(query)
        null
    } catch (e: FilterError) {
        e.message
    }
