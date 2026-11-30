import type { WebsiteReport } from './website-check.util.js';

/**
 * G7.5: the script a business adds to its own website (a tracked WhatsApp button and a small
 * enquiry form), and what the weekly re-check compares from one week to the next.
 */

/** The script tag's address, also how the website check spots that it is installed. */
export const WIDGET_SRC = /\/api\/embed\/([A-Za-z0-9_-]{16,40})\.js/;

export type WidgetLanguage = 'english' | 'hindi';

export const WIDGET_TEXT: Record<WidgetLanguage, Record<string, string>> = {
  english: {
    chat: 'Chat on WhatsApp',
    enquire: 'Send an enquiry',
    title: 'Send us an enquiry',
    name: 'Your name',
    phone: 'Phone number',
    message: 'What are you looking for?',
    send: 'Send',
    sending: 'Sending…',
    thanks: "Thank you! We'll get back to you soon.",
    error: 'Could not send. Please try again, or chat on WhatsApp.',
    close: 'Close',
  },
  hindi: {
    chat: 'WhatsApp पर बात करें',
    enquire: 'पूछताछ भेजें',
    title: 'हमें पूछताछ भेजें',
    name: 'आपका नाम',
    phone: 'फ़ोन नंबर',
    message: 'आप क्या ढूंढ रहे हैं?',
    send: 'भेजें',
    sending: 'भेज रहे हैं…',
    thanks: 'धन्यवाद! हम जल्द ही आपसे संपर्क करेंगे।',
    error: 'नहीं भेज पाए। फिर से कोशिश करें, या WhatsApp पर बात करें।',
    close: 'बंद करें',
  },
};

export interface WidgetConfig {
  /** The tracked WhatsApp link (G1), or null to leave the button out. */
  whatsapp: string | null;
  /** Where the form posts, or null to leave the form out. */
  endpoint: string | null;
  position: 'right' | 'left';
  buttonText: string | null;
  language: WidgetLanguage;
  /** In Leadhood's own preview: nothing is sent or counted. */
  preview: boolean;
}

/** JSON that is safe inside a <script>: no "</script>", no line separators. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/** Styles live in a shadow root, so the website's CSS can't break them and they can't break it. */
const CSS = `
:host{all:initial}
*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{display:flex;flex-direction:column;gap:10px;align-items:flex-end}
.wrap.left{align-items:flex-start}
.btn{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:999px;padding:12px 18px;font-size:15px;font-weight:600;line-height:1;cursor:pointer;text-decoration:none;box-shadow:0 6px 18px rgba(0,0,0,.18)}
.wa{background:#25D366;color:#fff}
.enq{background:#fff;color:#1f2937;border:1px solid #d1d5db}
.btn:focus-visible,.send:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #2563eb;outline-offset:2px}
.panel{width:300px;max-width:calc(100vw - 36px);background:#fff;color:#111827;border-radius:14px;padding:16px;box-shadow:0 12px 32px rgba(0,0,0,.22)}
.panel[hidden]{display:none}
.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-weight:700;font-size:16px}
.x{border:0;background:none;font-size:22px;line-height:1;cursor:pointer;color:#6b7280}
label{display:block;font-size:13px;margin:8px 0 4px;color:#374151}
input,textarea{width:100%;border:1px solid #d1d5db;border-radius:8px;padding:9px 10px;font-size:15px;color:#111827;background:#fff}
textarea{min-height:70px;resize:vertical}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.send{margin-top:12px;width:100%;border:0;border-radius:8px;padding:11px;font-size:15px;font-weight:600;background:#111827;color:#fff;cursor:pointer}
.send[disabled]{opacity:.6;cursor:default}
.note{margin-top:10px;font-size:14px}
.note.err{color:#b91c1c}
`;

/**
 * The script itself, with its settings built in (no second request). Everything is created
 * with DOM calls and textContent, never HTML strings, so nothing a visitor types can run.
 */
export function widgetScript(config: WidgetConfig): string {
  const text = WIDGET_TEXT[config.language] ?? WIDGET_TEXT.english;
  const c = {
    ...config,
    t: { ...text, chat: config.buttonText?.trim() || text.chat },
    css: CSS,
  };
  return `/* Leadhood website button and enquiry form */
(function () {
  var C = ${scriptJson(c)};
  if (window.__ventaiqWidget) return;
  window.__ventaiqWidget = true;
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function start() {
    var host = el('div');
    host.setAttribute('data-ventaiq-widget', '');
    host.style.cssText = 'position:fixed;bottom:18px;' + (C.position === 'left' ? 'left' : 'right') + ':18px;z-index:2147483000';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.appendChild(el('style', '', C.css));
    var wrap = el('div', 'wrap' + (C.position === 'left' ? ' left' : ''));
    if (C.endpoint) {
      var panel = el('div', 'panel');
      panel.hidden = true;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', C.t.title);
      var head = el('div', 'head', C.t.title);
      var x = el('button', 'x', '\\u00d7');
      x.type = 'button';
      x.setAttribute('aria-label', C.t.close);
      head.appendChild(x);
      panel.appendChild(head);
      var form = el('form');
      var fields = {};
      [['name', 'text', 'name'], ['phone', 'tel', 'tel'], ['message', '', 'off']].forEach(function (f) {
        var id = 'vq-' + f[0];
        var label = el('label', '', C.t[f[0]]);
        label.htmlFor = id;
        var input = el(f[1] ? 'input' : 'textarea');
        input.id = id;
        if (f[1]) input.type = f[1];
        input.autocomplete = f[2];
        input.required = f[0] !== 'message';
        input.maxLength = f[0] === 'message' ? 2000 : f[0] === 'phone' ? 20 : 120;
        fields[f[0]] = input;
        form.appendChild(label);
        form.appendChild(input);
      });
      var hp = el('input', 'hp');
      hp.tabIndex = -1;
      hp.autocomplete = 'off';
      hp.setAttribute('aria-hidden', 'true');
      form.appendChild(hp);
      var send = el('button', 'send', C.t.send);
      send.type = 'submit';
      form.appendChild(send);
      var note = el('div', 'note');
      note.setAttribute('role', 'status');
      form.appendChild(note);
      panel.appendChild(form);
      var opened = 0;
      var toggle = el('button', 'btn enq', C.t.enquire);
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      function show(open) {
        panel.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        if (open) {
          opened = opened || Date.now();
          fields.name.focus();
        }
      }
      toggle.addEventListener('click', function () { show(panel.hidden); });
      x.addEventListener('click', function () { show(false); toggle.focus(); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        send.disabled = true;
        send.textContent = C.t.sending;
        note.className = 'note';
        note.textContent = '';
        fetch(C.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: fields.name.value,
            phone: fields.phone.value,
            message: fields.message.value,
            page: location.href.slice(0, 1000),
            website: hp.value,
            elapsedMs: Date.now() - opened,
            preview: C.preview
          })
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw new Error(b && b.message); });
        }).then(function () {
          form.reset();
          note.textContent = C.t.thanks;
        }).catch(function () {
          note.className = 'note err';
          note.textContent = C.t.error;
        }).then(function () {
          send.disabled = false;
          send.textContent = C.t.send;
        });
      });
      wrap.appendChild(panel);
      wrap.appendChild(toggle);
    }
    if (C.whatsapp) {
      var wa = el('a', 'btn wa', C.t.chat);
      wa.href = C.whatsapp;
      wa.target = '_blank';
      wa.rel = 'noopener';
      wrap.appendChild(wa);
    }
    root.appendChild(wrap);
    document.body.appendChild(host);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
`;
}

/* ------------------------------------------------------------------ weekly re-check */

export interface WatchChange {
  id:
    | 'site_down'
    | 'score_drop'
    | 'new_broken'
    | 'lost_title'
    | 'lost_description'
    | 'widget_missing';
  examples?: string[];
  params?: Record<string, number>;
}

const broken = (status: number) => status === 0 || status >= 400;

/**
 * What got worse since last week. Only changes, not problems that were already there: the
 * owner already saw those in the last check.
 */
export function watchChanges(
  previous: WebsiteReport | null,
  current: WebsiteReport | null,
  widgetInstalled: boolean,
): WatchChange[] {
  if (!current || !current.pages.length || broken(current.pages[0].status)) {
    return [{ id: 'site_down' }];
  }
  const out: WatchChange[] = [];
  if (previous && current.score <= previous.score - 10) {
    out.push({
      id: 'score_drop',
      params: { from: previous.score, to: current.score },
    });
  }
  const before = new Map((previous?.pages ?? []).map((p) => [p.url, p]));
  const newBroken = current.pages
    .filter((p) => broken(p.status))
    .filter((p) => {
      const was = before.get(p.url);
      return !was || !broken(was.status);
    })
    .map((p) => p.url);
  if (newBroken.length && previous) {
    out.push({ id: 'new_broken', examples: newBroken.slice(0, 5) });
  }
  const lost = (field: 'title' | 'description') =>
    current.pages
      .filter((p) => !broken(p.status) && !(p[field] ?? '').trim())
      .filter((p) => (before.get(p.url)?.[field] ?? '').trim())
      .map((p) => p.url);
  const lostTitles = lost('title');
  if (lostTitles.length)
    out.push({ id: 'lost_title', examples: lostTitles.slice(0, 5) });
  const lostDescriptions = lost('description');
  if (lostDescriptions.length) {
    out.push({
      id: 'lost_description',
      examples: lostDescriptions.slice(0, 5),
    });
  }
  if (widgetInstalled && current.widget === false)
    out.push({ id: 'widget_missing' });
  return out;
}

const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';

/** The notification text (notifications are written in English, like the others). */
export function watchMessage(changes: WatchChange[]): string {
  const lines = changes.map((c) => {
    const ex = c.examples?.length
      ? `: ${c.examples.slice(0, 3).map(path).join(', ')}`
      : '';
    switch (c.id) {
      case 'site_down':
        return 'Your website did not open during the weekly check.';
      case 'score_drop':
        return `The website score fell from ${c.params?.from} to ${c.params?.to}.`;
      case 'new_broken':
        return `New broken pages${ex}.`;
      case 'lost_title':
        return `Pages lost their Google title${ex}.`;
      case 'lost_description':
        return `Pages lost their search description${ex}.`;
      case 'widget_missing':
        return 'The Leadhood WhatsApp button is no longer on your website.';
    }
  });
  return lines.join(' ');
}
