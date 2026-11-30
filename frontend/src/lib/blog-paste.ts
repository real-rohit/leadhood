/**
 * G10.3: cleans HTML pasted from Google Docs, Word and web pages before the editor reads it.
 * Their styling (fonts, colours, sizes) never reaches the post; real bold and italic stay.
 * Pure string work, so it is tested without a browser (scripts/check-blog-paste.ts).
 */
export function cleanPastedHtml(html: string): string {
  let out = html
    // Word's conditional comments, comments, and style/meta/xml blocks.
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|xml|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(meta|link)\b[^>]*>/gi, '')
    .replace(/<\/?o:p\b[^>]*>/gi, '')
    .replace(/<\/?w:[^>]*>/gi, '');

  // Google Docs wraps everything in <b style="font-weight:normal" id="docs-internal-guid-…">,
  // which would make the whole paste bold.
  out = out.replace(/<b\b[^>]*id="docs-internal-guid[^"]*"[^>]*>([\s\S]*)<\/b>/i, '$1');
  out = out.replace(/<b\b[^>]*font-weight:\s*(normal|400)[^>]*>([\s\S]*?)<\/b>/gi, '$2');

  // Bold / italic / underline written as styled spans become real marks.
  out = out.replace(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi, (_m, attrs: string, inner: string) => {
    const style = (attrs.match(/style="([^"]*)"/i)?.[1] ?? '').toLowerCase();
    let text = inner;
    if (/font-weight:\s*(bold|[6-9]00)/.test(style)) text = `<strong>${text}</strong>`;
    if (/font-style:\s*italic/.test(style)) text = `<em>${text}</em>`;
    if (/text-decoration[^;]*underline/.test(style)) text = `<u>${text}</u>`;
    return text;
  });

  // Styling attributes go; links, images and table spans stay.
  out = out
    .replace(/\s(style|class|id|dir|lang|align|face|color|size|width|height|bgcolor|valign|border|cellpadding|cellspacing)="[^"]*"/gi, '')
    .replace(/\s(style|class|id|dir|lang|align)='[^']*'/gi, '')
    .replace(/<\/?(font|span)\b[^>]*>/gi, '')
    // Word marks bullets with a symbol in the text of each "list paragraph".
    .replace(/<p>\s*(?:·|•|§|o)\s*(?:&nbsp;|\s)+/gi, '<p>')
    .replace(/(&nbsp;){2,}/g, ' ');
  return out.trim();
}
