import { Fragment, type ReactNode } from 'react';
import { parseInline, type Inline } from '@todont/shared';

function renderNodes(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text': return <Fragment key={i}>{n.text}</Fragment>;
      case 'code': return <code key={i}>{n.text}</code>;
      case 'bold': return <strong key={i}>{renderNodes(n.children)}</strong>;
      case 'italic': return <em key={i}>{renderNodes(n.children)}</em>;
      case 'strike': return <s key={i}>{renderNodes(n.children)}</s>;
      case 'link':
        return (
          // Clicking a link in a title should follow the link, not open the task.
          <a key={i} href={n.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
            {n.text}
          </a>
        );
    }
  });
}

/** One line of text with links, bold, italic and code. */
export function InlineText({ text }: { text: string }) {
  return <>{renderNodes(parseInline(text))}</>;
}

/** Descriptions and comments: paragraphs, line breaks, simple lists, inline markup. */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      blocks.push(
        <p key={blocks.length}>
          {para.map((l, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              <InlineText text={l} />
            </Fragment>
          ))}
        </p>,
      );
      para = [];
    }
    if (list.length) {
      blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}><InlineText text={l} /></li>)}</ul>);
      list = [];
    }
  };
  for (const line of text.split('\n')) {
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) {
      if (para.length) flush();
      list.push(item[1]!);
    } else if (!line.trim()) {
      flush();
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return <div className="md">{blocks}</div>;
}
