// Shared helpers for the VentaIQ Capture extension specs (run by the backend jest config; see
// extensions/ventaiq-capture/README.md "Specs"). The extension files are plain browser scripts, so a
// spec loads them as text and puts what they declare on the test's global object.
const fs = require('fs');
const path = require('path');

const EXT = path.resolve(__dirname, '..');
const REPO = path.resolve(EXT, '../..');

/** Runs an extension script in this spec's global scope and puts `names` (its top-level consts) on globalThis. */
function load(rel, names = []) {
  const code = fs.readFileSync(path.join(EXT, rel), 'utf8');
  // eslint-disable-next-line no-new-func
  const out = new Function(`${code}\n;return { ${names.join(', ')} };`)();
  Object.assign(globalThis, out);
  return out;
}

/** A chrome.storage area in memory. */
function memStore() {
  const m = {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    _m: m,
    get: async (k) => {
      if (k == null) return clone(m);
      const keys = Array.isArray(k) ? k : typeof k === 'string' ? [k] : Object.keys(k);
      const o = {};
      for (const x of keys) if (x in m) o[x] = clone(m[x]);
      return o;
    },
    set: async (o) => {
      Object.assign(m, clone(o));
    },
    remove: async (k) => {
      for (const x of [].concat(k)) delete m[x];
    },
  };
}

/** The backend SITE_RULES object (same parse as scripts/build-capture-extension.mjs). */
function backendSiteRules() {
  const vm = require('vm');
  const file = path.join(REPO, 'backend/src/modules/ai-employees/device/site-rules.data.ts');
  const text = fs.readFileSync(file, 'utf8');
  const at = text.indexOf('export const SITE_RULES');
  const literal = text
    .slice(text.indexOf('=', at) + 1)
    .replace(/\}\s*as\s+const\s*;?\s*$/, '}')
    .replace(/;\s*$/, '');
  return JSON.parse(JSON.stringify(vm.runInNewContext(`(${literal})`, Object.create(null))));
}

const listener = () => ({ addListener: () => undefined, removeListener: () => undefined });

module.exports = { EXT, REPO, load, memStore, backendSiteRules, listener };
