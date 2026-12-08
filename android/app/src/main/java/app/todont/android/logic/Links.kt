// Port of packages/shared/src/links.ts.
//
// Links in task text. Titles, descriptions and comments are markdown; the
// only markup that matters in a title is the link, so there is a small inline
// parser here instead of a full markdown dependency.

package app.todont.android.logic

data class UrlSpan(val start: Int, val end: Int, val url: String)

private val BARE_URL = jsRegex("https?:\\/\\/[^\\s<>\\[\\]\"'`]+")
private val TRAILING_PUNCT = setOf('.', ',', ';', ':', '!', '?')

/** http(s) URLs written out bare, i.e. not already part of a markdown link. */
fun findBareUrls(text: String): List<UrlSpan> {
    val out = ArrayList<UrlSpan>()
    for (m in BARE_URL.findAll(text)) {
        var url = m.value
        val start = m.range.first
        // "](" before it: the target of a markdown link. "[" or "<": link text or autolink.
        val before = text.jsSlice(maxOf(0, start - 2), start)
        if (before.endsWith("](") || before.endsWith("[") || before.endsWith("<")) continue
        // Trailing punctuation belongs to the sentence, and so does a closing
        // bracket that has no partner inside the URL.
        while (url.isNotEmpty()) {
            val last = url[url.length - 1]
            if (last in TRAILING_PUNCT) url = url.dropLast(1)
            else if (last == ')' && url.count { it == '(' } < url.count { it == ')' }) url = url.dropLast(1)
            else break
        }
        if (url.length > "https://".length) out.add(UrlSpan(start, start + url.length, url))
    }
    return out
}

private val LINK_TEXT_SPECIAL = Regex("([\\[\\]\\\\])")

private fun escapeLinkText(s: String): String =
    LINK_TEXT_SPECIAL.replace(s.collapseSpaces().jsTrim()) { "\\" + it.value }

/** Replace bare URLs that have a known title with `[title](url)`. */
fun applyLinkTitles(text: String, titles: Map<String, String?>): String {
    val spans = findBareUrls(text)
    val out = StringBuilder()
    var at = 0
    for (sp in spans) {
        val title = titles[sp.url]
        if (title.isNullOrEmpty()) continue
        val target = sp.url.replace("(", "%28").replace(")", "%29")
        out.append(text.jsSlice(at, sp.start)).append("[${escapeLinkText(title)}]($target)")
        at = sp.end
    }
    return out.append(text.jsSlice(at)).toString()
}

sealed interface Inline {
    data class Text(val text: String) : Inline
    data class Link(val text: String, val url: String) : Inline
    /** t is "bold", "italic" or "strike". */
    data class Styled(val t: String, val children: List<Inline>) : Inline
    data class Code(val text: String) : Inline
}

private val SAFE_URL = jsRegex("^(https?:|mailto:|tel:)", ignoreCase = true)
private fun safeUrl(url: String): String? = if (SAFE_URL.containsMatchIn(url)) url else null

private const val ESCAPABLE = "\\`*_~[]()"
private val RX_CODE = jsRegex("^`([^`]+)`")
private val RX_LINK = jsRegex("^\\[((?:\\\\.|[^\\]\\\\])+)\\]\\(([^)\\s]+)\\)")
private val RX_BOLD = jsRegex("^\\*\\*(?=\\S)([^]*?\\S)\\*\\*")
private val RX_STRIKE = jsRegex("^~~(?=\\S)([^]*?\\S)~~")
private val RX_ITALIC = jsRegex("^\\*(?=[^\\s*])([^*]*?[^\\s*])\\*")
private val RX_HTTP = jsRegex("^https?:\\/\\/")
private val RX_UNESCAPE = jsRegex("\\\\(.)")

/** Inline markdown: links, bare URLs, **bold**, *italic*, ~~strike~~, `code`. */
fun parseInline(src: String): List<Inline> {
    val out = ArrayList<Inline>()
    val buf = StringBuilder()
    val flush = {
        if (buf.isNotEmpty()) out.add(Inline.Text(buf.toString()))
        buf.setLength(0)
    }
    var i = 0
    while (i < src.length) {
        val c = src[i]
        val rest = src.substring(i)
        var m: MatchResult? = null
        if (c == '\\' && i + 1 < src.length && ESCAPABLE.indexOf(src[i + 1]) >= 0) {
            buf.append(src[i + 1])
            i += 2
        } else if (c == '`' && RX_CODE.find(rest).also { m = it } != null) {
            flush()
            out.add(Inline.Code(m!!.g(1)!!))
            i += m!!.value.length
        } else if (c == '[' && RX_LINK.find(rest).also { m = it } != null && safeUrl(m!!.g(2)!!) != null) {
            flush()
            out.add(Inline.Link(RX_UNESCAPE.replace(m!!.g(1)!!) { it.groupValues[1] }, m!!.g(2)!!))
            i += m!!.value.length
        } else if (c == '*' && RX_BOLD.find(rest).also { m = it } != null) {
            flush()
            out.add(Inline.Styled("bold", parseInline(m!!.g(1)!!)))
            i += m!!.value.length
        } else if (c == '~' && RX_STRIKE.find(rest).also { m = it } != null) {
            flush()
            out.add(Inline.Styled("strike", parseInline(m!!.g(1)!!)))
            i += m!!.value.length
        } else if (c == '*' && RX_ITALIC.find(rest).also { m = it } != null) {
            flush()
            out.add(Inline.Styled("italic", parseInline(m!!.g(1)!!)))
            i += m!!.value.length
        } else if (c == 'h' && RX_HTTP.containsMatchIn(rest)) {
            val sp = findBareUrls(rest).firstOrNull()
            if (sp != null && sp.start == 0) {
                flush()
                out.add(Inline.Link(sp.url, sp.url))
                i += sp.end
            } else {
                buf.append(c)
                i++
            }
        } else {
            buf.append(c)
            i++
        }
    }
    flush()
    return out
}

/** Text with the markup taken out, for notifications, search and sorting. */
fun plainText(src: String): String {
    fun walk(nodes: List<Inline>): String = nodes.joinToString("") { n ->
        when (n) {
            is Inline.Styled -> walk(n.children)
            is Inline.Text -> n.text
            is Inline.Link -> n.text
            is Inline.Code -> n.text
        }
    }
    return walk(parseInline(src))
}
