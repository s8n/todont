// Links in task text. Titles, descriptions and comments are markdown; the
// only markup that matters in a title is the link, so there is a small inline
// parser here instead of a full markdown dependency.

export interface UrlSpan {
  start: number;
  end: number;
  url: string;
}

/** http(s) URLs written out bare, i.e. not already part of a markdown link. */
export function findBareUrls(text: string): UrlSpan[] {
  const out: UrlSpan[] = [];
  const re = /https?:\/\/[^\s<>\[\]"'`]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let url = m[0];
    const start = m.index;
    // "](" before it: the target of a markdown link. "[" or "<": link text or autolink.
    const before = text.slice(Math.max(0, start - 2), start);
    if (before.endsWith('](') || before.endsWith('[') || before.endsWith('<')) continue;
    // Trailing punctuation belongs to the sentence, and so does a closing
    // bracket that has no partner inside the URL.
    for (;;) {
      const last = url[url.length - 1]!;
      if (/[.,;:!?]/.test(last)) url = url.slice(0, -1);
      else if (last === ')' && url.split('(').length < url.split(')').length) url = url.slice(0, -1);
      else break;
    }
    if (url.length > 'https://'.length) out.push({ start, end: start + url.length, url });
  }
  return out;
}

function escapeLinkText(s: string): string {
  return s.replace(/\s+/g, ' ').trim().replace(/([\[\]\\])/g, '\\$1');
}

/** Replace bare URLs that have a known title with `[title](url)`. */
export function applyLinkTitles(text: string, titles: Record<string, string | null | undefined>): string {
  const spans = findBareUrls(text);
  let out = '';
  let at = 0;
  for (const sp of spans) {
    const title = titles[sp.url];
    if (!title) continue;
    const target = sp.url.replace(/\(/g, '%28').replace(/\)/g, '%29');
    out += text.slice(at, sp.start) + `[${escapeLinkText(title)}](${target})`;
    at = sp.end;
  }
  return out + text.slice(at);
}

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'link'; text: string; url: string }
  | { t: 'bold' | 'italic' | 'strike'; children: Inline[] }
  | { t: 'code'; text: string };

function safeUrl(url: string): string | null {
  return /^(https?:|mailto:|tel:)/i.test(url) ? url : null;
}

/** Inline markdown: links, bare URLs, **bold**, *italic*, ~~strike~~, `code`. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', text: buf });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if (c === '\\' && i + 1 < src.length && /[\\`*_~\[\]()]/.test(src[i + 1]!)) {
      buf += src[i + 1];
      i += 2;
    } else if (c === '`' && (m = /^`([^`]+)`/.exec(rest))) {
      flush();
      out.push({ t: 'code', text: m[1]! });
      i += m[0].length;
    } else if (c === '[' && (m = /^\[((?:\\.|[^\]\\])+)\]\(([^)\s]+)\)/.exec(rest)) && safeUrl(m[2]!)) {
      flush();
      out.push({ t: 'link', text: m[1]!.replace(/\\(.)/g, '$1'), url: m[2]! });
      i += m[0].length;
    } else if (c === '*' && (m = /^\*\*(?=\S)([^]*?\S)\*\*/.exec(rest))) {
      flush();
      out.push({ t: 'bold', children: parseInline(m[1]!) });
      i += m[0].length;
    } else if (c === '~' && (m = /^~~(?=\S)([^]*?\S)~~/.exec(rest))) {
      flush();
      out.push({ t: 'strike', children: parseInline(m[1]!) });
      i += m[0].length;
    } else if (c === '*' && (m = /^\*(?=[^\s*])([^*]*?[^\s*])\*/.exec(rest))) {
      flush();
      out.push({ t: 'italic', children: parseInline(m[1]!) });
      i += m[0].length;
    } else if (c === 'h' && /^https?:\/\//.test(rest)) {
      const sp = findBareUrls(rest)[0];
      if (sp && sp.start === 0) {
        flush();
        out.push({ t: 'link', text: sp.url, url: sp.url });
        i += sp.end;
      } else {
        buf += c;
        i++;
      }
    } else {
      buf += c;
      i++;
    }
  }
  flush();
  return out;
}

/** Text with the markup taken out, for notifications, search and sorting. */
export function plainText(src: string): string {
  const walk = (nodes: Inline[]): string =>
    nodes
      .map((n) => ('children' in n ? walk(n.children) : n.text))
      .join('');
  return walk(parseInline(src));
}
