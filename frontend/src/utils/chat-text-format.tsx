import { Fragment, type ReactNode } from 'react';

/**
 * WhatsApp-style formatting for chat text in the CRM: *bold*, **bold** (AI Markdown), _italic_,
 * ~strike~. Markers must hug the text, so "5 * 3" or snake_case stay as written.
 */
const TOKEN =
  /(?<![\w*])\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*(?![\w*])|(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])|(?<![\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])|(?<![\w~])~(?=\S)([^~\n]+?)(?<=\S)~(?![\w~])/g;

export function renderChatText(text: string): ReactNode {
  if (!text || !/[*_~]/.test(text)) return text;
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(<Fragment key={i++}>{text.slice(last, at)}</Fragment>);
    if (m[1] !== undefined || m[2] !== undefined) out.push(<strong key={i++}>{m[1] ?? m[2]}</strong>);
    else if (m[3] !== undefined) out.push(<em key={i++}>{m[3]}</em>);
    else out.push(<s key={i++}>{m[4]}</s>);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(<Fragment key={i++}>{text.slice(last)}</Fragment>);
  return out;
}
