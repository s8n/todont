package zone.ave.todont.logic

/** The RGB value of a `#rrggbb` color (also without `#`, and `#rgb`), or null when it isn't one. */
fun parseHexColor(text: String?): Int? {
    var h = text?.trim()?.removePrefix("#") ?: return null
    if (h.length == 3) h = h.map { "$it$it" }.joinToString("")
    if (h.length != 6 || h.any { it.lowercaseChar() !in "0123456789abcdef" }) return null
    return h.toInt(16)
}

/** `#rrggbb` in lower case, the form stored in a project's, filter's or label's color. */
fun hexColor(rgb: Int): String = "#" + (rgb and 0xFFFFFF).toString(16).padStart(6, '0')
