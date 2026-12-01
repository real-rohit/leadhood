import { parse, type Node as AcornNode } from 'acorn';
import { fullAncestor } from 'acorn-walk';

/**
 * Static runtime check for a custom dashboard page: finds what would throw while the page runs,
 * without running it (dashboard HTML is tenant / AI code, so the server never executes it).
 *
 * - scripts that do not parse,
 * - names the scripts use that nothing declares (a helper the AI dropped: `restore is not defined`),
 * - `window.ventaiq.<x>` members the bridge does not have,
 * - `getElementById('x')` / `$('x')` for an id that appears nowhere in the page.
 *
 * Library globals (Chart, d3, …) are fine: callers compare a rewrite with the page it replaces and
 * only count what the rewrite broke (see `newScriptProblems`).
 */

/** Members of `window.ventaiq` in the SDK v2 runtime (frontend custom-dashboards/runtime.ts). */
export const BRIDGE_MEMBERS = new Set([
  'version',
  'callTool',
  'mutate',
  'db',
  'download',
  'user',
  'open',
  'onBack',
  'subscribe',
  'unsubscribe',
  'live',
  'connection',
  'onConnection',
]);

/** Browser + JS built-ins and common CDN library globals a dashboard may use without declaring. */
const KNOWN_GLOBALS = new Set(
  (
    'undefined NaN Infinity globalThis window self top parent frames document navigator location history screen ' +
    'console localStorage sessionStorage indexedDB caches crypto performance customElements visualViewport ' +
    'setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback ' +
    'cancelIdleCallback queueMicrotask structuredClone fetch alert confirm prompt print open close focus blur ' +
    'postMessage addEventListener removeEventListener dispatchEvent getComputedStyle matchMedia getSelection scrollTo ' +
    'scrollBy scroll scrollX scrollY pageXOffset pageYOffset innerWidth innerHeight outerWidth outerHeight ' +
    'devicePixelRatio name status event opener closed frameElement origin isSecureContext atob btoa escape unescape ' +
    'encodeURI encodeURIComponent decodeURI decodeURIComponent isNaN isFinite parseInt parseFloat eval ' +
    'Object Function Array Number Boolean String Symbol BigInt Math JSON Date RegExp Error TypeError RangeError ' +
    'SyntaxError ReferenceError EvalError URIError AggregateError Promise Proxy Reflect Map Set WeakMap WeakSet ' +
    'WeakRef FinalizationRegistry ArrayBuffer SharedArrayBuffer DataView Atomics Int8Array Uint8Array ' +
    'Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array BigInt64Array ' +
    'BigUint64Array Intl TextEncoder TextDecoder URL URLSearchParams Blob File FileReader FormData Headers Request ' +
    'Response AbortController AbortSignal Event CustomEvent KeyboardEvent MouseEvent PointerEvent TouchEvent ' +
    'FocusEvent InputEvent WheelEvent ErrorEvent MessageEvent EventTarget Node Element HTMLElement ' +
    'HTMLInputElement HTMLSelectElement HTMLTextAreaElement HTMLButtonElement HTMLCanvasElement HTMLImageElement ' +
    'HTMLAnchorElement HTMLDivElement HTMLTableElement HTMLTemplateElement SVGElement Text DocumentFragment ' +
    'NodeList HTMLCollection DOMParser XMLSerializer DOMRect Range Selection MutationObserver ResizeObserver ' +
    'IntersectionObserver Image Audio Option Notification WebSocket XMLHttpRequest Worker BroadcastChannel ' +
    'MessageChannel CSS CSSStyleSheet ClipboardItem Path2D ImageData OffscreenCanvas createImageBitmap ' +
    'arguments require module exports ' +
    // Libraries dashboards load from cdnjs / jsdelivr / unpkg.
    'Chart ChartDataLabels d3 echarts Plotly ApexCharts Highcharts google dayjs moment luxon XLSX Papa jsPDF jspdf ' +
    'html2canvas html2pdf lodash Sortable L marked DOMPurify Alpine Vue React ReactDOM htm preact lucide feather ' +
    'Swiper Tabulator flatpickr Fuse Mustache Handlebars confetti anime gsap Hammer QRCode JsBarcode ExcelJS saveAs ' +
    'JSZip Quill tippy Popper bootstrap jQuery Grid gridjs Litepicker Choices Toastify Swal Shepherd countUp ' +
    'CountUp ProgressBar Masonry Isotope imagesLoaded mermaid katex hljs Prism'
  ).split(/\s+/),
);

export interface ScriptCheck {
  /** Script blocks that do not parse (message per block). */
  syntaxErrors: string[];
  /** Names used but declared nowhere (and not a known global). */
  undefinedNames: string[];
  /** `ventaiq.<x>` members that do not exist on the bridge. */
  unknownBridge: string[];
  /** Element ids read by literal that appear nowhere in the page. */
  missingIds: string[];
}

/** Classic inline scripts (no src, JS type). Module scripts are parsed as modules. */
export function pageScripts(html: string): { code: string; module: boolean }[] {
  const out: { code: string; module: boolean }[] = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i
      .exec(attrs)?.[1]
      ?.toLowerCase();
    if (
      type &&
      !['text/javascript', 'application/javascript', 'module'].includes(type)
    )
      continue;
    out.push({ code: m[2], module: type === 'module' });
  }
  return out;
}

type Anc = AcornNode & Record<string, unknown>;

function addPattern(p: Anc | null | undefined, into: Set<string>) {
  if (!p) return;
  switch (p.type) {
    case 'Identifier':
      into.add(p.name as string);
      break;
    case 'ObjectPattern':
      for (const prop of p.properties as Anc[])
        addPattern(
          (prop.type === 'RestElement' ? prop.argument : prop.value) as Anc,
          into,
        );
      break;
    case 'ArrayPattern':
      for (const el of p.elements as Anc[]) addPattern(el, into);
      break;
    case 'RestElement':
      addPattern(p.argument as Anc, into);
      break;
    case 'AssignmentPattern':
      addPattern(p.left as Anc, into);
      break;
  }
}

/** Is this Identifier a read of a variable (not a property name, label or declaration key)? */
function isReference(id: Anc, parent: Anc | undefined): boolean {
  if (!parent) return true;
  switch (parent.type) {
    case 'MemberExpression':
      return parent.object === id || (parent.computed as boolean);
    case 'Property':
      // { a: b } → b only; { a } shorthand → a is a read; in patterns the value is a binding.
      if (parent.value === id) return true;
      return parent.computed as boolean;
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return parent.computed === true && parent.key === id;
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'MetaProperty':
      return false;
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'ExportSpecifier':
      return false;
    default:
      return true;
  }
}

/** Ids the page can have: id="…" in markup or JS strings, plus ids set from script (el.id = 'x'). */
function pageIds(html: string): Set<string> {
  const ids = new Set<string>();
  const re =
    /\bid\s*=\s*\\?["'`]([^"'`\\\s$]+)|\.id\s*=\s*["'`]([^"'`]+)["'`]|setAttribute\(\s*["']id["']\s*,\s*["'`]([^"'`]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) ids.add(m[1] || m[2] || m[3]);
  return ids;
}

export function checkDashboardScripts(html: string): ScriptCheck {
  const syntaxErrors: string[] = [];
  const declared = new Set<string>();
  const used = new Set<string>();
  const bridge = new Set<string>();
  const assignedGlobals = new Set<string>();
  // `typeof foo === 'function'` is how a page tests for an optional helper before calling it.
  const typeofGuarded = new Set<string>();
  // Page code shares one global scope across its <script> blocks, so collect everything first.
  pageScripts(html).forEach(({ code, module }, i) => {
    let ast: AcornNode;
    try {
      ast = parse(code, {
        ecmaVersion: 'latest',
        sourceType: module ? 'module' : 'script',
        allowHashBang: true,
      });
    } catch (e) {
      syntaxErrors.push(
        `script ${i + 1}: ${(e as Error).message.slice(0, 120)}`,
      );
      return;
    }
    fullAncestor(ast, (node, _state, ancestors) => {
      const n = node as Anc;
      const parent = ancestors[ancestors.length - 2] as Anc | undefined;
      switch (n.type) {
        case 'VariableDeclarator':
          addPattern(n.id as Anc, declared);
          break;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression':
          if (n.id) declared.add((n.id as Anc).name as string);
          for (const p of n.params as Anc[]) addPattern(p, declared);
          break;
        case 'ClassDeclaration':
        case 'ClassExpression':
          if (n.id) declared.add((n.id as Anc).name as string);
          break;
        case 'CatchClause':
          addPattern(n.param as Anc, declared);
          break;
        case 'ImportSpecifier':
        case 'ImportDefaultSpecifier':
        case 'ImportNamespaceSpecifier':
          declared.add((n.local as Anc).name as string);
          break;
        case 'AssignmentExpression': {
          // window.foo = … / globalThis.foo = … / self.foo = … declare page globals.
          const left = n.left as Anc;
          if (left.type === 'MemberExpression' && !left.computed) {
            const obj = left.object as Anc;
            if (
              obj.type === 'Identifier' &&
              ['window', 'globalThis', 'self'].includes(obj.name as string)
            ) {
              assignedGlobals.add((left.property as Anc).name as string);
            }
          }
          // Sloppy-mode implicit global: foo = 1 at any level.
          if (left.type === 'Identifier')
            assignedGlobals.add(left.name as string);
          break;
        }
        case 'MemberExpression': {
          if (n.computed) break;
          const obj = n.object as Anc;
          const prop = (n.property as Anc).name as string;
          const isBridge =
            (obj.type === 'Identifier' && obj.name === 'ventaiq') ||
            (obj.type === 'MemberExpression' &&
              !obj.computed &&
              ((obj.property as Anc).name as string) === 'ventaiq' &&
              (obj.object as Anc).type === 'Identifier' &&
              ['window', 'globalThis', 'self', 'parent', 'top'].includes(
                (obj.object as Anc).name as string,
              ));
          if (isBridge && prop) bridge.add(prop);
          break;
        }
        case 'UnaryExpression':
          if (
            n.operator === 'typeof' &&
            (n.argument as Anc).type === 'Identifier'
          )
            typeofGuarded.add((n.argument as Anc).name as string);
          break;
        case 'Identifier':
          if (isReference(n, parent)) used.add(n.name as string);
          break;
      }
    });
  });

  // Inline handlers (onclick="foo(…)") in markup and in HTML built by script call page globals.
  const handler =
    /\bon[a-z]+\s*=\s*\\?["']\s*(?:return\s+|await\s+)?([A-Za-z_$][\w$]*)\s*\(/g;
  let h: RegExpExecArray | null;
  while ((h = handler.exec(html))) used.add(h[1]);

  const undefinedNames = [...used]
    .filter(
      (n) =>
        !declared.has(n) &&
        !assignedGlobals.has(n) &&
        !typeofGuarded.has(n) &&
        !KNOWN_GLOBALS.has(n) &&
        n !== 'ventaiq',
    )
    .sort();
  const unknownBridge = [...bridge]
    .filter((m) => !BRIDGE_MEMBERS.has(m))
    .sort();

  const ids = pageIds(html);
  const missing = new Set<string>();
  const byId = /(?:getElementById|\$)\(\s*["'`]([A-Za-z][\w-]*)["'`]\s*\)/g;
  let g: RegExpExecArray | null;
  while ((g = byId.exec(html))) if (!ids.has(g[1])) missing.add(g[1]);
  const bySel = /querySelector\(\s*["'`]#([A-Za-z][\w-]*)["'`]\s*\)/g;
  while ((g = bySel.exec(html))) if (!ids.has(g[1])) missing.add(g[1]);

  return {
    syntaxErrors,
    undefinedNames,
    unknownBridge,
    missingIds: [...missing].sort(),
  };
}

/**
 * Problems a rewrite brought in: what breaks in `newHtml` that did not already fail the same way in
 * `oldHtml` (a CDN global or an id the old page also lacked is not the rewrite's fault).
 */
export function newScriptProblems(oldHtml: string, newHtml: string): string[] {
  const a = checkDashboardScripts(oldHtml);
  const b = checkDashboardScripts(newHtml);
  const problems: string[] = [];
  b.syntaxErrors.forEach((s) => problems.push(`does not parse: ${s}`));
  const names = b.undefinedNames.filter((n) => !a.undefinedNames.includes(n));
  if (names.length)
    problems.push(
      `uses names nothing defines: ${names.slice(0, 12).join(', ')}`,
    );
  const bridge = b.unknownBridge.filter((n) => !a.unknownBridge.includes(n));
  if (bridge.length)
    problems.push(
      `calls bridge methods that do not exist: ${bridge.map((m) => `ventaiq.${m}`).join(', ')}`,
    );
  const ids = b.missingIds.filter((n) => !a.missingIds.includes(n));
  if (ids.length)
    problems.push(
      `reads elements the page does not have: ${ids
        .slice(0, 12)
        .map((i) => `#${i}`)
        .join(', ')}`,
    );
  return problems;
}
