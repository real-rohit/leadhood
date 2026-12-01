// A very small DOM for the specs of sites/pager-detect.js (the backend jest has no jsdom): the few
// members the detector uses, on top of htmlparser2 + css-select from backend/node_modules.
// One wrapper per node (a WeakMap), so `a === b` and `a.contains(b)` behave as in a browser.
const path = require('path');
const { REPO } = require('./helpers');

const from = (name) => require(require.resolve(name, { paths: [path.join(REPO, 'backend')] }));
const { parseDocument } = from('htmlparser2');
const CSS = from('css-select');
const du = from('domutils');

const wrappers = new WeakMap();
const isTag = (n) => !!n && (n.type === 'tag' || n.type === 'script' || n.type === 'style');

class El {
  constructor(node) {
    this.node = node;
    this.nodeType = isTag(node) ? 1 : 9;
  }
  get classList() {
    const list = () => String((this.node.attribs && this.node.attribs.class) || '').split(/\s+/).filter(Boolean);
    return {
      add: (c) => this.setAttribute('class', [...new Set([...list(), c])].join(' ')),
      remove: (c) => this.setAttribute('class', list().filter((x) => x !== c).join(' ')),
      contains: (c) => list().includes(c),
    };
  }
  get tagName() {
    return String(this.node.name || '').toUpperCase();
  }
  get textContent() {
    return du.textContent(this.node);
  }
  get parentElement() {
    return isTag(this.node.parent) ? wrap(this.node.parent) : null;
  }
  getAttribute(name) {
    const v = this.node.attribs ? this.node.attribs[name] : undefined;
    return v === undefined ? null : v;
  }
  hasAttribute(name) {
    return !!this.node.attribs && name in this.node.attribs;
  }
  setAttribute(name, value) {
    this.node.attribs[name] = String(value);
  }
  removeAttribute(name) {
    delete this.node.attribs[name];
  }
  querySelectorAll(selector) {
    // context: ":scope" means this element, as in a browser.
    return CSS.selectAll(selector, this.node, { context: this.node }).map(wrap);
  }
  querySelector(selector) {
    const hit = CSS.selectOne(selector, this.node, { context: this.node });
    return hit ? wrap(hit) : null;
  }
  matches(selector) {
    return isTag(this.node) && CSS.is(this.node, selector);
  }
  closest(selector) {
    for (let n = this.node; isTag(n); n = n.parent) if (CSS.is(n, selector)) return wrap(n);
    return null;
  }
  contains(other) {
    for (let n = other && other.node; n; n = n.parent) if (n === this.node) return true;
    return false;
  }
}

function wrap(node) {
  if (!wrappers.has(node)) wrappers.set(node, new El(node));
  return wrappers.get(node);
}

/** A document-like object for an HTML string. */
function dom(html) {
  return wrap(parseDocument(String(html)));
}

module.exports = { dom };
