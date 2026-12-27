package zone.ave.todont.ui.common

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import zone.ave.todont.logic.Inline
import zone.ave.todont.logic.parseInline
import zone.ave.todont.ui.theme.extra

private fun AnnotatedString.Builder.render(nodes: List<Inline>, link: Color, codeBg: Color, clickable: Boolean) {
    for (n in nodes) when (n) {
        is Inline.Text -> append(n.text)
        is Inline.Code -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = codeBg)) { append(n.text) }
        is Inline.Link -> {
            val style = SpanStyle(color = link, textDecoration = TextDecoration.Underline)
            // A link shows its text; the address only matters when tapped.
            if (clickable) withLink(LinkAnnotation.Url(n.url, TextLinkStyles(style))) { append(n.text) }
            else withStyle(style) { append(n.text) }
        }
        is Inline.Styled -> withStyle(
            when (n.t) {
                "bold" -> SpanStyle(fontWeight = FontWeight.Bold)
                "italic" -> SpanStyle(fontStyle = FontStyle.Italic)
                else -> SpanStyle(textDecoration = TextDecoration.LineThrough)
            },
        ) { render(n.children, link, codeBg, clickable) }
    }
}

/** Inline markdown as styled text: links by their text, bold, italic, strike, code. */
@Composable
fun inlineMarkdown(src: String, clickableLinks: Boolean = true): AnnotatedString {
    val link = extra.link
    val codeBg = MaterialTheme.colorScheme.surfaceVariant
    return remember(src, link, codeBg, clickableLinks) {
        buildAnnotatedString { render(parseInline(src), link, codeBg, clickableLinks) }
    }
}

private val LIST_ITEM = Regex("^\\s*[-*]\\s+(.*)$")

/** A description or comment: inline markdown, with lines that start with "- " or "* " as bullets. */
@Composable
fun MarkdownText(src: String, style: TextStyle, modifier: Modifier = Modifier) {
    // Runs of plain lines stay one text; each list item is its own, so that it wraps beside its bullet.
    val blocks = remember(src) {
        buildList<Pair<Boolean, String>> {
            for (line in src.split('\n')) {
                val item = LIST_ITEM.find(line)?.groupValues?.get(1)
                val last = lastOrNull()
                if (item != null) add(true to item)
                else if (last != null && !last.first) set(lastIndex, false to last.second + "\n" + line)
                else add(false to line)
            }
        }
    }
    Column(modifier) {
        for ((bullet, text) in blocks) {
            if (!bullet) Text(inlineMarkdown(text), style = style)
            else Row(Modifier.padding(top = 2.dp)) {
                Text("•", Modifier.width(18.dp).padding(start = 4.dp), style = style)
                Text(inlineMarkdown(text), style = style)
            }
        }
    }
}
