// Port of packages/shared/src/nldate.ts, line for line; fixtures/nldate.json
// keeps the two honest.
//
// Natural-language dates: "tomorrow 5pm", "fri", "12 dec", "in 3 days",
// "every other monday at 9", "every! 2 weeks".
//
// Everything works on a lowercased string and matches at its start, so a
// caller can try each word position in a longer text.

package zone.ave.todont.logic

import zone.ave.todont.data.Recurrence

data class DateMatch(
    /** How many characters of the input the phrase covers. */
    val len: Int,
    val date: DateStr?,
    val time: String?,
    val recurrence: Recurrence?,
)

private const val B = "(?=\\s|$)"
private const val WD = "(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)"
private const val MON =
    "(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)"
private const val ORD = "(?:st|nd|rd|th)"

private val WD_KEYS = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")
private val MON_KEYS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")

private fun wdIndex(word: String): Int = WD_KEYS.indexOf(word.jsSlice(0, 3))
private fun monIndex(word: String): Int = MON_KEYS.indexOf(word.jsSlice(0, 3)) + 1

private val cache = HashMap<String, Regex>()
private fun rx(src: String): Regex = synchronized(cache) { cache.getOrPut(src) { jsRegex("^$src") } }

private fun skipSpace(s: String, start: Int): Int {
    var pos = start
    while (pos < s.length && isJsSpace(s[pos])) pos++
    return pos
}

private fun hm(h: Int, m: Int): String? = if (h in 0..23 && m in 0..59) "${pad2(h)}:${pad2(m)}" else null

/** A clock time at the start of `s`. `bareHour` also accepts "at 5". */
fun matchTime(s: String, bareHour: Boolean): Pair<Int, String>? {
    var m: MatchResult?
    var prefix = 0
    m = rx("(?:at|@)\\s+").find(s)
    if (m != null) prefix = m.value.length
    val r = s.jsSlice(prefix)
    m = rx("(\\d{1,2})(?:[:.](\\d{2}))?\\s?(am|pm)$B").find(r)
    if (m != null) {
        var h = m.g(1)!!.toInt()
        if (h < 1 || h > 12) return null
        if (m.g(3) == "pm" && h < 12) h += 12
        if (m.g(3) == "am" && h == 12) h = 0
        val t = hm(h, m.g(2)?.toInt() ?: 0)
        return if (t != null) Pair(prefix + m.value.length, t) else null
    }
    m = rx("(\\d{1,2}):(\\d{2})$B").find(r)
    if (m != null) {
        val t = hm(m.g(1)!!.toInt(), m.g(2)!!.toInt())
        return if (t != null) Pair(prefix + m.value.length, t) else null
    }
    m = rx("(noon|midday)$B").find(r)
    if (m != null) return Pair(prefix + m.value.length, "12:00")
    m = rx("midnight$B").find(r)
    if (m != null) return Pair(prefix + m.value.length, "00:00")
    if (prefix != 0 && bareHour) {
        m = rx("(\\d{1,2})$B").find(r)
        if (m != null) {
            val t = hm(m.g(1)!!.toInt(), 0)
            return if (t != null) Pair(prefix + m.value.length, t) else null
        }
    }
    return null
}

/** The next date on or after `today` that is day `d` of month `mo`. */
private fun upcoming(mo: Int, d: Int, today: DateStr): DateStr? {
    val y = parts(today).y
    for (k in 0 until 8) {
        if (isValidDate(y + k, mo, d)) {
            val cand = ymd(y + k, mo, d)
            if (cand >= today) return cand
        }
    }
    return null
}

private fun fullYear(text: String): Int {
    val n = text.toInt()
    return if (text.length == 2) 2000 + n else n
}

/** A time (as matchTime reads one, bare hours included) follows position `at`. */
private fun timeFollows(s: String, at: Int): Boolean {
    val next = skipSpace(s, at)
    return next > at && matchTime(s.jsSlice(next), true) != null
}

/** A calendar date at the start of `s`. */
fun matchDate(s: String, today: DateStr): Pair<Int, DateStr>? {
    var m: MatchResult?

    m = rx("(today|tod)$B").find(s)
    if (m != null) {
        if (m.g(1) == "tod" && !edgeOrTime(s, m.value.length)) return null
        return Pair(m.value.length, today)
    }
    m = rx("(tomorrow|tmrw|tmr|tom)$B").find(s)
    if (m != null) {
        // "tom" is also a name ("Call Tom"): it only means tomorrow when a time follows.
        if (m.g(1) == "tom" && !timeFollows(s, m.value.length)) return null
        return Pair(m.value.length, addDays(today, 1))
    }
    m = rx("yesterday$B").find(s)
    if (m != null) return Pair(m.value.length, addDays(today, -1))

    m = rx("next\\s+week$B").find(s)
    if (m != null) return Pair(m.value.length, addDays(startOfWeek(today), 7))
    m = rx("next\\s+month$B").find(s)
    if (m != null) {
        val t = parts(today)
        return Pair(m.value.length, addMonths(ymd(t.y, t.m, 1), 1))
    }
    m = rx("(next\\s+|this\\s+)?weekend$B").find(s)
    if (m != null) {
        var sat = addDays(startOfWeek(today), 5)
        if (sat < today) sat = addDays(sat, 7)
        if (m.g(1)?.startsWith("next") == true) sat = addDays(sat, 7)
        return Pair(m.value.length, sat)
    }
    m = rx("(end\\s+of\\s+(the\\s+)?month|eom)$B").find(s)
    if (m != null) {
        val t = parts(today)
        return Pair(m.value.length, clampDay(t.y, t.m, -1))
    }

    m = rx("next\\s+$WD$B").find(s)
    if (m != null) {
        return Pair(m.value.length, addDays(startOfWeek(today), 7 + wdIndex(m.g(1)!!)))
    }
    m = rx("(this\\s+|on\\s+)?$WD$B").find(s)
    if (m != null) {
        val word = m.g(2)!!
        // A bare short form ("sun", "sat") is too easy to hit by accident in the
        // middle of a title, so it only counts at the end or before a time.
        if (m.g(1).isNullOrEmpty() && word.length <= 3 && !edgeOrTime(s, m.value.length)) return null
        val mod = (wdIndex(word) - weekday(today) + 7) % 7
        val delta = if (mod == 0) 7 else mod
        return Pair(m.value.length, addDays(today, delta))
    }

    m = rx("in\\s+(\\d+|a|an)\\s+(days?|d|weeks?|w|months?|mo|years?|y)$B").find(s)
    if (m != null) {
        // A count too long for an Int is no date; JavaScript would produce an invalid one.
        val n = if (m.g(1) == "a" || m.g(1) == "an") 1 else (m.g(1)!!.toIntOrNull() ?: return null)
        if (n > 100_000) return null
        val u = m.g(2)!!
        val date: DateStr =
            if (u.startsWith("d")) addDays(today, n)
            else if (u.startsWith("w")) addDays(today, n * 7)
            else if (u.startsWith("mo")) addMonths(today, n)
            else addMonths(today, n * 12)
        return Pair(m.value.length, date)
    }

    m = rx("(\\d{4})-(\\d{2})-(\\d{2})$B").find(s)
    if (m != null) {
        val y = m.g(1)!!.toInt(); val mo = m.g(2)!!.toInt(); val d = m.g(3)!!.toInt()
        return if (isValidDate(y, mo, d)) Pair(m.value.length, ymd(y, mo, d)) else null
    }
    // 24.12. and 24.12.2026 (day first). A trailing dot or a year is required,
    // otherwise prices like 24.12 would turn into dates.
    m = rx("(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?$B").find(s)
    if (m != null) {
        val d = m.g(1)!!.toInt()
        val mo = m.g(2)!!.toInt()
        val g3 = m.g(3)
        if (!g3.isNullOrEmpty()) {
            val y = fullYear(g3)
            return if (isValidDate(y, mo, d)) Pair(m.value.length, ymd(y, mo, d)) else null
        }
        val date = upcoming(mo, d, today)
        return if (date != null) Pair(m.value.length, date) else null
    }
    m = rx("(\\d{1,2})$ORD?\\s+$MON(?:\\s+(\\d{4}))?$B").find(s)
        ?: rx("$MON\\s+(\\d{1,2})$ORD?(?:,?\\s+(\\d{4}))?$B").find(s)
    if (m != null) {
        val dayFirst = m.g(1)!!.any { it in '0'..'9' }
        val d = (if (dayFirst) m.g(1)!! else m.g(2)!!).toInt()
        val mo = monIndex(if (dayFirst) m.g(2)!! else m.g(1)!!)
        val g3 = m.g(3)
        if (!g3.isNullOrEmpty()) {
            return if (isValidDate(g3.toInt(), mo, d)) Pair(m.value.length, ymd(g3.toInt(), mo, d)) else null
        }
        val date = upcoming(mo, d, today)
        return if (date != null) Pair(m.value.length, date) else null
    }
    return null
}

private val EDGE_MARKER = jsRegex("^([#@/+!{]|p[1-4](?=\\s|$))")

private fun edgeOrTime(s: String, pos: Int): Boolean {
    // "At the end" includes being followed only by other Quick Add markers.
    val rest = s.jsSlice(skipSpace(s, pos))
    return rest == "" || matchTime(rest, true) != null || EDGE_MARKER.containsMatchIn(rest)
}

private val PERIOD_TIME = mapOf("mor" to "09:00", "aft" to "15:00", "eve" to "19:00", "nig" to "21:00")
private val WD_SEP = jsRegex("\\s*,\\s*and\\s+|\\s*,\\s*|\\s+and\\s+")

private fun matchRecurrence(s: String, today: DateStr): DateMatch? {
    var m: MatchResult?
    var pos: Int
    var rule: Recurrence
    var time: String? = null

    m = rx("(daily|weekly|monthly|yearly|annually)$B").find(s)
    if (m != null) {
        val freq = mapOf('d' to "day", 'w' to "week", 'm' to "month", 'y' to "year", 'a' to "year")[m.g(1)!![0]]!!
        rule = Recurrence(freq = freq, interval = 1)
        pos = m.value.length
    } else {
        m = rx("(every|ev|each)(!)?\\s+").find(s) ?: return null
        val fromCompletion = m.g(2) == "!"
        pos = m.value.length
        val r = s.jsSlice(pos)
        var b: MatchResult?
        b = rx("(?:(\\d+)\\s+|(other)\\s+)?(days?|weeks?|months?|years?|mornings?|afternoons?|evenings?|nights?)$B").find(r)
        if (b != null) {
            val interval = if (!b.g(1).isNullOrEmpty()) (b.g(1)!!.toIntOrNull() ?: return null) else if (!b.g(2).isNullOrEmpty()) 2 else 1
            val u = b.g(3)!!
            val freq = if (u.startsWith("w")) "week" else if (u.startsWith("mon")) "month" else if (u.startsWith("y")) "year" else "day"
            rule = Recurrence(freq = freq, interval = interval)
            time = PERIOD_TIME[u.jsSlice(0, 3)]
        } else if (rx("(?:weekday|workday)s?$B").find(r).also { b = it } != null) {
            rule = Recurrence(freq = "week", interval = 1, weekdays = listOf(0, 1, 2, 3, 4))
        } else if (rx("weekends?$B").find(r).also { b = it } != null) {
            rule = Recurrence(freq = "week", interval = 1, weekdays = listOf(5))
        } else if (rx("(other\\s+)?$WD((?:(?:\\s*,\\s*and\\s+|\\s*,\\s*|\\s+and\\s+)$WD)*)$B").find(r).also { b = it } != null) {
            val days = sortedSetOf(wdIndex(b!!.g(2)!!))
            for (w in WD_SEP.split(b!!.g(3) ?: "")) if (w.isNotEmpty()) days.add(wdIndex(w))
            rule = Recurrence(freq = "week", interval = if (!b!!.g(1).isNullOrEmpty()) 2 else 1, weekdays = days.toList())
        } else if (rx("last\\s+day(?:\\s+of\\s+(?:the\\s+)?month)?$B").find(r).also { b = it } != null) {
            rule = Recurrence(freq = "month", interval = 1, monthDay = -1)
        } else if (rx("(\\d{1,2})$ORD?(?:\\s+(?:of\\s+)?$MON)?$B").find(r).also { b = it } != null) {
            val d = b!!.g(1)!!.toInt()
            if (d < 1 || d > 31) return null
            val mon = b!!.g(2)
            // "every 2nd monday" (a weekday of the month) isn't supported; better left as text than read as the 2nd.
            if (mon.isNullOrEmpty() && rx("\\s*$WD$B").find(r.jsSlice(b!!.value.length)) != null) return null
            rule = if (!mon.isNullOrEmpty()) Recurrence(freq = "year", interval = 1, month = monIndex(mon), monthDay = d)
            else Recurrence(freq = "month", interval = 1, monthDay = d)
        } else if (rx("$MON\\s+(\\d{1,2})$ORD?$B").find(r).also { b = it } != null) {
            val d = b!!.g(2)!!.toInt()
            if (d < 1 || d > 31) return null
            rule = Recurrence(freq = "year", interval = 1, month = monIndex(b!!.g(1)!!), monthDay = d)
        } else {
            return null
        }
        pos += b!!.value.length
        if (fromCompletion) rule = rule.copy(fromCompletion = true)
    }

    // Optional tail: a time, a start date, an end date.
    var start: DateStr? = null
    var next = skipSpace(s, pos)
    val t = matchTime(s.jsSlice(next), true)
    if (t != null) {
        time = t.second
        pos = next + t.first
        next = skipSpace(s, pos)
    }
    m = rx("(?:starting|from)\\s+").find(s.jsSlice(next))
    if (m != null) {
        val d = matchDate(s.jsSlice(next + m.value.length), today)
        if (d != null) {
            start = d.second
            pos = next + m.value.length + d.first
            next = skipSpace(s, pos)
        }
    }
    m = rx("(?:until|till|ending)\\s+").find(s.jsSlice(next))
    if (m != null) {
        val d = matchDate(s.jsSlice(next + m.value.length), today)
        if (d != null) {
            rule = rule.copy(until = d.second)
            pos = next + m.value.length + d.first
        }
    }

    val recurrence = rule.copy(text = s.jsSlice(0, pos).jsTrim())
    return DateMatch(pos, start ?: firstOccurrence(recurrence, today), time, recurrence)
}

private val AT_SPACE = jsRegex("^at\\s")

/**
 * A date phrase at the start of `s` (which must already be lowercase).
 * Returns null if `s` does not start with one.
 */
fun matchDatePhrase(s: String, today: DateStr): DateMatch? {
    val rec = matchRecurrence(s, today)
    if (rec != null) return rec

    val d = matchDate(s, today)
    if (d != null) {
        val next = skipSpace(s, d.first)
        val t = if (next > d.first) matchTime(s.jsSlice(next), true) else null
        return if (t != null) DateMatch(next + t.first, d.second, t.second, null)
        else DateMatch(d.first, d.second, null, null)
    }

    // "at 9 tomorrow": a bare hour counts only after "at" and with a date after it,
    // so numbers in titles ("meet at 10", "room 9") stay text.
    val bare = if (AT_SPACE.containsMatchIn(s)) matchTime(s, true) else null
    if (bare != null) {
        val next = skipSpace(s, bare.first)
        val d2 = if (next > bare.first) matchDate(s.jsSlice(next), today) else null
        if (d2 != null) return DateMatch(next + d2.first, d2.second, bare.second, null)
    }
    val t = matchTime(s, false)
    if (t != null) {
        val next = skipSpace(s, t.first)
        val d2 = if (next > t.first) matchDate(s.jsSlice(next), today) else null
        return if (d2 != null) DateMatch(next + d2.first, d2.second, t.second, null)
        else DateMatch(t.first, today, t.second, null)
    }
    return null
}

/** Parse a whole string as a date phrase, as typed into a date field. */
fun parseDate(text: String, today: DateStr): DateMatch? {
    val s = text.jsTrim().lowercase().collapseSpaces()
    if (s.isEmpty()) return null
    val m = matchDatePhrase(s, today)
    return if (m != null && m.len == s.length) m else null
}
