package app.todont.android.ui.common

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
import app.todont.android.logic.Inline
import app.todont.android.logic.parseInline
import app.todont.android.ui.theme.extra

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
