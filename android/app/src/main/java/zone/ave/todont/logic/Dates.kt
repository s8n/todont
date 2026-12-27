// Port of packages/shared/src/dates.ts.
// Calendar-date arithmetic on YYYY-MM-DD strings. No time zones are involved:
// a due date is a local calendar day wherever the user happens to be.

package zone.ave.todont.logic

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZoneOffset

typealias DateStr = String

fun pad2(n: Int): String = if (n < 10) "0$n" else "$n"

fun ymd(y: Int, m: Int, d: Int): DateStr = "${y.toString().padStart(4, '0')}-${pad2(m)}-${pad2(d)}"

data class Ymd(val y: Int, val m: Int, val d: Int)

fun parts(date: DateStr): Ymd =
    Ymd(date.substring(0, 4).toInt(), date.substring(5, 7).toInt(), date.substring(8, 10).toInt())

/** Days since 1970-01-01. */
fun toDayNum(date: DateStr): Long {
    val (y, m, d) = parts(date)
    // Like Date.UTC, a day past the end of the month rolls over instead of failing.
    return LocalDate.of(y, m, 1).toEpochDay() + (d - 1)
}

fun fromDayNum(n: Long): DateStr {
    val dt = LocalDate.ofEpochDay(n)
    return ymd(dt.year, dt.monthValue, dt.dayOfMonth)
}

fun addDays(date: DateStr, n: Int): DateStr = fromDayNum(toDayNum(date) + n)

fun diffDays(a: DateStr, b: DateStr): Int = (toDayNum(a) - toDayNum(b)).toInt()

/** 0 = Monday … 6 = Sunday. */
fun weekday(date: DateStr): Int {
    // 1970-01-01 was a Thursday (3).
    return Math.floorMod(toDayNum(date) + 3, 7L).toInt()
}

fun daysInMonth(y: Int, m: Int): Int = YearMonth.of(y, m).lengthOfMonth()

/** Day `d` of the month, clamped to the month's length; -1 means the last day. */
fun clampDay(y: Int, m: Int, d: Int): DateStr {
    val len = daysInMonth(y, m)
    return ymd(y, m, if (d < 0 || d > len) len else d)
}

data class Ym(val y: Int, val m: Int)

/** Add months to a year/month pair. */
fun addMonthsYM(y: Int, m: Int, n: Int): Ym {
    val idx = y * 12 + (m - 1) + n
    return Ym(Math.floorDiv(idx, 12), Math.floorMod(idx, 12) + 1)
}

fun addMonths(date: DateStr, n: Int): DateStr {
    val (y, m, d) = parts(date)
    val t = addMonthsYM(y, m, n)
    return clampDay(t.y, t.m, d)
}

fun isValidDate(y: Int, m: Int, d: Int): Boolean = m in 1..12 && d >= 1 && d <= daysInMonth(y, m)

/** Monday of the week containing `date`. */
fun startOfWeek(date: DateStr): DateStr = addDays(date, -weekday(date))

private fun zone(timezone: String?): ZoneId =
    if (timezone.isNullOrEmpty()) ZoneId.systemDefault() else runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.systemDefault())

data class LocalParts(val date: DateStr, val time: String)

/** Local date and HH:MM for an instant in a given IANA time zone (the device's when null). */
fun localParts(timezone: String?, now: Long = System.currentTimeMillis()): LocalParts {
    val dt = LocalDateTime.ofInstant(Instant.ofEpochMilli(now), zone(timezone))
    return LocalParts(ymd(dt.year, dt.monthValue, dt.dayOfMonth), "${pad2(dt.hour)}:${pad2(dt.minute)}")
}

/** Today's date in a given IANA time zone. */
fun todayIn(timezone: String?, now: Long = System.currentTimeMillis()): DateStr = localParts(timezone, now).date

/**
 * The instant (ms since epoch) at which the wall clock in `timezone` shows
 * `date` `time`. On a DST gap this lands on the first instant after it.
 */
fun zonedToUtc(date: DateStr, time: String, timezone: String?): Long {
    val (y, m, d) = parts(date)
    val hh = time.substring(0, 2).toInt()
    val mm = time.substring(3, 5).toInt()
    val wall = LocalDate.of(y, m, 1).plusDays((d - 1).toLong()).atTime(hh, mm)
    val z = zone(timezone)
    val guess = wall.toEpochSecond(ZoneOffset.UTC) * 1000
    // Same two-step correction as the TypeScript, so both agree inside DST gaps.
    var t = guess
    repeat(2) {
        val shown = LocalDateTime.ofInstant(Instant.ofEpochMilli(t), z).withSecond(0).withNano(0)
            .toEpochSecond(ZoneOffset.UTC) * 1000
        t += guess - shown
    }
    return t
}

private val MONTHS_SHORT = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
private val DAYS_LONG = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

fun monthShort(m: Int): String = MONTHS_SHORT[m - 1]
fun dayLong(weekday: Int): String = DAYS_LONG[weekday]

/** Short human label for a due date relative to today: "Today", "Friday", "12 Dec". */
fun formatDue(date: DateStr, today: DateStr, time: String? = null): String {
    val diff = diffDays(date, today)
    var s: String
    if (diff == 0) s = "Today"
    else if (diff == 1) s = "Tomorrow"
    else if (diff == -1) s = "Yesterday"
    else if (diff > 1 && diff < 7) s = DAYS_LONG[weekday(date)]
    else {
        val (y, m, d) = parts(date)
        s = "$d ${MONTHS_SHORT[m - 1]}"
        if (y != parts(today).y) s += " $y"
    }
    return if (!time.isNullOrEmpty()) "$s $time" else s
}

/** An instant with its year and time, on this device's clock: "27 Dec 2026, 14:03". */
fun formatMoment(at: Long, timezone: String? = null): String {
    val p = localParts(timezone, at)
    val (y, m, d) = parts(p.date)
    return "$d ${monthShort(m)} $y, ${p.time}"
}
