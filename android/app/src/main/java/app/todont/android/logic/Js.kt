// Small pieces of JavaScript behaviour the ports depend on. The TypeScript
// regexes are kept verbatim and translated here, so a port can be compared
// with its source line by line.

package app.todont.android.logic

// What JavaScript's \s matches. Java's \s is ASCII-only by default.
private const val WS =
    " \\t\\n\\u000B\\f\\r\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF"

fun isJsSpace(c: Char): Boolean = when (c) {
    ' ', '\t', '\n', '\u000B', '\u000C', '\r', ' ', ' ', ' ', ' ', ' ', ' ', '　', '﻿' -> true
    else -> c in ' '..' '
}

/**
 * Compile a JavaScript regex source for java.util.regex: `\s` and `\S` get
 * JavaScript's whitespace set, `$` means end of input (never "before a final
 * newline"), `[^]` means any character, and a `[` inside a class is literal.
 */
fun jsRegex(src: String, ignoreCase: Boolean = false): Regex {
    val out = StringBuilder()
    var inClass = false
    var i = 0
    while (i < src.length) {
        val c = src[i]
        if (c == '\\' && i + 1 < src.length) {
            when (val n = src[i + 1]) {
                's' -> out.append(if (inClass) WS else "[$WS]")
                'S' -> {
                    check(!inClass) { "\\S inside a class is not supported" }
                    out.append("[^$WS]")
                }
                else -> out.append(c).append(n)
            }
            i += 2
            continue
        }
        if (inClass) {
            when (c) {
                ']' -> { inClass = false; out.append(c) }
                '[' -> out.append("\\[")
                '&' -> out.append("\\&")
                else -> out.append(c)
            }
        } else if (c == '[') {
            if (src.startsWith("[^]", i)) {
                out.append("[\\s\\S]")
                i += 3
                continue
            }
            inClass = true
            out.append(c)
        } else if (c == '$') {
            out.append("\\z")
        } else {
            out.append(c)
        }
        i++
    }
    return if (ignoreCase) Regex(out.toString(), RegexOption.IGNORE_CASE) else Regex(out.toString())
}

fun String.jsTrim(): String {
    var a = 0
    var b = length
    while (a < b && isJsSpace(this[a])) a++
    while (b > a && isJsSpace(this[b - 1])) b--
    return substring(a, b)
}

/** String.prototype.slice for non-negative indexes: clamps instead of throwing. */
fun String.jsSlice(start: Int, end: Int = length): String {
    val a = start.coerceIn(0, length)
    val b = end.coerceIn(0, length)
    return if (a >= b) "" else substring(a, b)
}

private val SPACES = jsRegex("\\s+")

/** `s.replace(/\s+/g, ' ')` */
fun String.collapseSpaces(): String = SPACES.replace(this, " ")

/** A capture group's text, or null if it did not take part (JavaScript's undefined). */
fun MatchResult.g(i: Int): String? = groups[i]?.value
