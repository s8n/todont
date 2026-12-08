// Port of packages/shared/src/recurrence.ts.

package zone.ave.todont.logic

import zone.ave.todont.data.Recurrence

private fun later(a: DateStr, b: DateStr): DateStr = if (a > b) a else b

/**
 * The date a recurring task moves to when it is completed.
 *
 * `due` is the task's current due date, `today` the day it was completed.
 * Normal rules keep their rhythm from the due date and skip anything that is
 * not after today, so completing an overdue daily task lands on tomorrow.
 * "every!" rules count from the completion day instead.
 * Returns null when the rule has run past its `until` date.
 */
fun nextOccurrence(rule: Recurrence, due: DateStr?, today: DateStr): DateStr? {
    val fromCompletion = rule.fromCompletion == true
    val anchor = if (fromCompletion) today else (due ?: today)
    val after = if (fromCompletion) today else later(anchor, today)
    val interval = maxOf(1, rule.interval)
    var result: DateStr? = null

    if (rule.freq == "day" || (rule.freq == "week" && rule.weekdays.isNullOrEmpty())) {
        val step = if (rule.freq == "day") interval else interval * 7
        val k = maxOf(1, Math.floorDiv(diffDays(after, anchor), step) + 1)
        result = addDays(anchor, k * step)
    } else if (rule.freq == "week") {
        val days = rule.weekdays!!
        val anchorWeek = startOfWeek(anchor)
        var d = addDays(after, 1)
        for (i in 0 until 7 * interval + 7) {
            val weeks = Math.floorDiv(diffDays(startOfWeek(d), anchorWeek), 7)
            if (days.contains(weekday(d)) && weeks % interval == 0) {
                result = d
                break
            }
            d = addDays(d, 1)
        }
    } else if (rule.freq == "month") {
        val a = parts(anchor)
        val day = rule.monthDay ?: a.d
        for (k in 0 until 1200) {
            val t = addMonthsYM(a.y, a.m, k * interval)
            val cand = clampDay(t.y, t.m, day)
            if (cand > after) {
                result = cand
                break
            }
        }
    } else {
        val a = parts(anchor)
        val month = rule.month ?: a.m
        val day = rule.monthDay ?: a.d
        for (k in 0 until 400) {
            val cand = clampDay(a.y + k * interval, month, day)
            if (cand > after) {
                result = cand
                break
            }
        }
    }

    if (result != null && rule.until != null && result > rule.until) return null
    return result
}

/**
 * A monthly or yearly rule written without a day ("every month") takes its
 * day, and for yearly its month, from the date it is first applied to. Without
 * this the day would come from the last due date, which may have been clamped
 * (Jan 31 -> Feb 28), and the rule would stay on the 28th from then on.
 */
fun anchorRule(rule: Recurrence, due: DateStr?): Recurrence {
    if (due == null || (rule.freq != "month" && rule.freq != "year")) return rule
    val p = parts(due)
    if (rule.freq == "month") return if (rule.monthDay != null) rule else rule.copy(monthDay = p.d)
    return rule.copy(month = rule.month ?: p.m, monthDay = rule.monthDay ?: p.d)
}

/** The first date a newly written rule falls on, counting today itself. */
fun firstOccurrence(rule: Recurrence, today: DateStr): DateStr {
    if (rule.freq == "week" && !rule.weekdays.isNullOrEmpty()) {
        var d = today
        for (i in 0 until 7) {
            if (rule.weekdays.contains(weekday(d))) return d
            d = addDays(d, 1)
        }
        return today
    }
    val t = parts(today)
    if (rule.freq == "month" && rule.monthDay != null) {
        for (k in 0 until 3) {
            val ym = addMonthsYM(t.y, t.m, k)
            val cand = clampDay(ym.y, ym.m, rule.monthDay)
            if (cand >= today) return cand
        }
    }
    if (rule.freq == "year" && rule.month != null) {
        for (k in 0 until 3) {
            val cand = clampDay(t.y + k, rule.month, rule.monthDay ?: 1)
            if (cand >= today) return cand
        }
    }
    return today
}
