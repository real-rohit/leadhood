// Collects the English text of the public website and the server's error
// messages, so every app language can translate them (see
// scripts/export-te-messages.mjs). Uses the TypeScript parser from
// frontend/node_modules.
//
// - Website: every visible text of the public pages (home, pricing, features,
//   industries, tools, contact, legal pages): JSX text, text attributes and
//   prose string literals. The page translator (frontend/src/i18n/PageTranslator.tsx)
//   swaps these texts on the page; the home page's own `t()` keys use the
//   English values of frontend/src/i18n/landing.ts.
// - Server: the fixed message of every `throw new …Exception('…')` in the
//   backend. Web (api.ts) and app (friendlyError) show them in the reader's language.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** Public website folders and files (relative to frontend/src). */
const SITE_PATHS = [
  'components/marketing',
  'i18n/landing-sections',
  'lib/marketing-pages.ts',
  'app/page.tsx',
  'app/pricing',
  'app/faq',
  'app/features',
  'app/industries',
  'app/how-it-works',
  'app/problem',
  'app/contact',
  'app/tools',
  'app/privacy',
  'app/terms',
  'app/refund-policy',
  'app/shipping-policy',
  'app/data-deletion',
  'app/unsubscribe',
  // M5: the Meta pixel consent banner on the business's hosted pages.
  'components/site-pixel',
];

/** Text attributes a visitor can see or hear. */
const TEXT_ATTRS = new Set(['title', 'alt', 'placeholder', 'aria-label', 'label', 'description', 'content']);
/** Attributes that never hold visible text. */
const CODE_ATTRS = new Set(['className', 'class', 'style', 'href', 'src', 'id', 'key', 'rel', 'target', 'type', 'name', 'role', 'htmlFor', 'value', 'lang', 'dir', 'viewBox', 'd', 'fill', 'stroke', 'xmlns', 'sizes', 'srcSet', 'as', 'method', 'action', 'autoComplete', 'inputMode', 'pattern']);

const ENTITIES = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', middot: '·', rarr: '→', larr: '←', times: '×', copy: '©' };
/** JSX text with HTML entities decoded, as the browser shows it. */
const decode = (s) =>
  String(s).replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(parseInt(e.slice(e[1] === 'x' || e[1] === 'X' ? 2 : 1), e[1] === 'x' || e[1] === 'X' ? 16 : 10)) : (ENTITIES[e] ?? m),
  );

export const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

/** Looks like words a person reads (not a class name, path, key or URL). */
export function isProse(s) {
  const t = norm(s);
  if (t.length < 2 || !/\p{L}/u.test(t)) return false;
  if (/^(https?:|mailto:|tel:|wa\.me|\/|#|\.|@)/.test(t)) return false;
  if (/^[\w.-]+\.(png|jpe?g|webp|svg|mp4|css|js|ts|tsx|json)$/i.test(t)) return false;
  if (/^[a-z0-9]+([_.:/-][a-z0-9]+)+$/.test(t)) return false; // slug-ish / key.path / class-name
  if (/^[a-z][a-zA-Z0-9]*$/.test(t)) return false; // identifier
  if (/^[A-Z0-9_]+$/.test(t) && t.length > 3 && t.includes('_')) return false; // CONST_NAME
  if (/^(mkt|emp)[\w-]*( [\w-]+)*$/.test(t)) return false; // our class names
  if (/^[\w-]+( [\w-]+)+$/.test(t) && !/[A-Z]/.test(t) && t.includes('-')) return false; // "a-b c-d" class lists
  if (/^(use client|use server|use strict)$/.test(t)) return false;
  if (/^[\d\s.,:%+-]+$/.test(t)) return false;
  if (/^\(.*px\)$/.test(t) || /^\?\w+=$/.test(t)) return false; // media query, query string
  return true;
}

function filesUnder(dir, out = []) {
  const st = statSync(dir, { throwIfNoEntry: false });
  if (!st) return out;
  if (st.isFile()) {
    if (/\.(tsx?|mjs)$/.test(dir) && !/\.(spec|test)\./.test(dir)) out.push(dir);
    return out;
  }
  for (const name of readdirSync(dir)) filesUnder(join(dir, name), out);
  return out;
}

function loadTs(root) {
  const req = createRequire(resolve(root, 'frontend/package.json'));
  return req('typescript');
}

/** Visible English text of one source file. */
function textsOf(ts, file, add) {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const isHindiDict = (node) => {
    // Skip the Hindi halves of the landing dictionaries (`employeeHi = { … }`, `const hi = …`).
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && /(^hi$|Hi$|^extras$)/.test(p.name.text)) return true;
    }
    return false;
  };
  const attrName = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isJsxAttribute(p)) return p.name.getText(src);
      if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isBlock(p)) return null;
    }
    return null;
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxText(node)) {
      const t = norm(decode(node.text));
      if (t && /\p{L}/u.test(t)) add(t);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      // object keys, imports, `typeof x === 'string'`, element access
      const isKey = parent && ts.isPropertyAssignment(parent) && parent.name === node;
      const isCompare = parent && ts.isBinaryExpression(parent);
      const isCallArg = parent && ts.isCallExpression(parent) && /^(require|import|t|useT|addEventListener|getItem|setItem|removeItem|querySelector|querySelectorAll|getElementById|matchMedia|createElement|track|startsWith|endsWith|includes|split|replace|join|test|get|has|set|delete|scrollToId)$/.test(parent.expression.getText(src).split('.').pop() || '');
      const attr = attrName(node);
      const okAttr = attr === null || TEXT_ATTRS.has(attr) || !CODE_ATTRS.has(attr);
      if (!isKey && !isCompare && !isCallArg && okAttr && !isHindiDict(node) && isProse(node.text)) {
        // Texts with {placeholders} are kept as written; t() fills them after translating.
        add(norm(node.text));
      }
    } else if (ts.isTemplateExpression(node)) {
      // `…${x}…`: the fixed parts are separate texts on the page.
      for (const part of [node.head, ...node.templateSpans.map((s) => s.literal)]) {
        if (isProse(part.text) && !isHindiDict(node)) add(norm(part.text));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
}

/** English text of the public website. */
export function siteEnglish(root) {
  const ts = loadTs(root);
  const out = new Set();
  const add = (t) => out.add(t);
  const base = resolve(root, 'frontend/src');
  for (const p of SITE_PATHS) for (const f of filesUnder(resolve(base, p))) textsOf(ts, f, add);
  // The home page dictionary (English half of frontend/src/i18n/landing.ts).
  textsOf(ts, resolve(base, 'i18n/landing.ts'), add);
  return out;
}

/**
 * Files whose fixed messages are system messages (shown in every language, Hinglish too).
 * prospecting.constants.ts and email-marketing.constants.ts hold the reasons a list or a cold campaign stops
 * (thrown, and shown on the page).
 */
const SYSTEM_PATHS = [
  'frontend/src/utils/api.ts',
  'backend/src/core/filters/http-exception.filter.ts',
  'backend/src/modules/prospecting/prospecting.constants.ts',
  'backend/src/modules/email-marketing/email-marketing.constants.ts',
  'backend/src/modules/video-studio/studio-avatar.messages.ts',
  'backend/src/modules/video-studio/studio-trust.messages.ts',
];

const EXCEPTION = /new\s+(?:BadRequest|NotFound|Forbidden|Unauthorized|Conflict|UnprocessableEntity|InternalServerError|ServiceUnavailable|PayloadTooLarge|NotAcceptable|Gone|PreconditionFailed|TooManyRequests|RequestTimeout|Http|Method(?:Not)?Allowed|ImATeapot|BadGateway|GatewayTimeout)(?:Exception)?\(\s*(['"`])((?:\\.|(?!\1).)*?)\1/gs;

/** Fixed messages of the backend's thrown HTTP errors. */
export function serverErrorEnglish(root) {
  const out = new Set();
  const dir = resolve(root, 'backend/src');
  for (const f of filesUnder(dir)) {
    if (/\.spec\.|\/scripts\//.test(f)) continue;
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(EXCEPTION)) {
      if (m[1] === '`' && m[2].includes('${')) continue; // built at run time
      const t = norm(m[2].replace(/\\(['"`])/g, '$1').replace(/\\n/g, ' '));
      if (isProse(t)) out.add(t);
    }
  }
  const ts = loadTs(root);
  for (const p of SYSTEM_PATHS) textsOf(ts, resolve(root, p), (t) => out.add(t));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(process.argv[1], '../../..');
  const site = siteEnglish(root);
  const server = serverErrorEnglish(root);
  console.log(`site: ${site.size}, server errors: ${server.size}`);
  if (process.argv.includes('--print')) console.log(JSON.stringify({ site: [...site], server: [...server] }, null, 1));
  void relative;
}
