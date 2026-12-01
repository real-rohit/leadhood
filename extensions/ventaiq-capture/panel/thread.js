// VentaIQ Capture 1.9.0 — the panel's shared helpers and the chat thread store.
// The thread (what the person and the agent said, the cards and the activity lines) is kept in
// chrome.storage.session as viqThread (the newest 100 items), so closing and opening the panel
// brings it back. Every piece of text is put on the page with textContent: page, server and AI text
// is never parsed as HTML here.
(function (VP) {
  const ARM_MS = 600;
  const THREAD_KEY = 'viqThread';
  const THREAD_MAX = 100;

  VP.$ = (id) => document.getElementById(id);
  VP.lang = 'english';
  VP.messages = {};

  VP.send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: chrome.runtime.lastError?.message || 'No answer' }));
      } catch (err) {
        resolve({ ok: false, error: err?.message || 'No answer' });
      }
    });

  VP.must = async (msg) => {
    const r = await VP.send(msg);
    if (!r.ok) throw new Error(r.error || VP.t('extPanel.err.generic'));
    return r.data;
  };

  // ── text ──
  VP.loadMessages = async () => {
    try {
      const res = await fetch(chrome.runtime.getURL('i18n/panel.json'));
      VP.messages = (await res.json()).messages || {};
    } catch {
      VP.messages = {};
    }
  };

  /** The text of a key in the panel language (English when a language is missing); `fallback` when the key is unknown. */
  VP.t = (key, vars = {}, fallback) => {
    const e = VP.messages[key];
    let s = (e && (e[VP.lang] || e.english)) || (fallback != null ? fallback : key);
    for (const [k, v] of Object.entries(vars || {})) s = s.split(`{${k}}`).join(String(v == null ? '' : v));
    return s;
  };
  VP.has = (key) => !!VP.messages[key];

  /** Builds DOM with textContent only. */
  VP.h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'onclick') el.addEventListener('click', v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'disabled') el.disabled = !!v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(3)) {
      if (kid == null || kid === false) continue;
      el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    }
    return el;
  };

  let toastTimer = null;
  VP.toast = (text, tone = 'notice') => {
    const box = VP.$('toast');
    box.textContent = text;
    box.className = `toast ${tone}`;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (box.hidden = true), 6000);
  };

  /** Only a real click (never a script) may act. The handler gets the event while the click is still fresh. */
  VP.trusted = (fn) => async (ev) => {
    if (!ev || !ev.isTrusted) return;
    const btn = ev.currentTarget;
    if (btn) btn.disabled = true;
    try {
      await fn(ev);
    } catch (err) {
      VP.toast(err?.message || String(err), 'bad');
    } finally {
      if (btn && btn.isConnected) btn.disabled = false;
    }
  };

  /** A card whose buttons wake up 600 ms after it appears and again whenever what it shows changes. */
  const armed = new Map();
  VP.armedButtons = (key, signature, buttons) => {
    const prev = armed.get(key);
    const now = Date.now();
    if (!prev || prev.signature !== signature) armed.set(key, { signature, at: now });
    const readyAt = armed.get(key).at + ARM_MS;
    for (const b of buttons) b.disabled = now < readyAt;
    if (now < readyAt) {
      setTimeout(() => {
        for (const b of buttons) if (b.isConnected) b.disabled = false;
      }, readyAt - now + 10);
    }
    return buttons;
  };
  VP.disarm = (key) => armed.delete(key);
  VP.armedKeys = () => [...armed.keys()];

  // ── the thread ──
  let items = [];
  let saveTimer = null;
  const listeners = new Set();
  const newId = () => `t_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  function changed() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => chrome.storage.session.set({ [THREAD_KEY]: items.slice(-THREAD_MAX) }).catch(() => undefined), 200);
    for (const fn of listeners) fn(items);
  }

  VP.thread = {
    async load() {
      try {
        const s = await chrome.storage.session.get(THREAD_KEY);
        items = Array.isArray(s[THREAD_KEY]) ? s[THREAD_KEY] : [];
      } catch {
        items = [];
      }
      // Cards whose buttons could act are shown again as closed after a reload of the panel: a
      // confirm must always follow a fresh request.
      for (const it of items) if ((it.type === 'confirm' || it.type === 'form') && !it.closed) it.closed = 'expired';
      return items;
    },
    items: () => items,
    onChange: (fn) => listeners.add(fn),
    add(item) {
      const it = { id: newId(), at: Date.now(), ...item };
      items.push(it);
      if (items.length > THREAD_MAX) items = items.slice(-THREAD_MAX);
      changed();
      return it;
    },
    update(id, patch) {
      const it = items.find((x) => x.id === id);
      if (!it) return null;
      Object.assign(it, patch);
      changed();
      return it;
    },
    find: (fn) => items.find(fn),
    last: (fn) => [...items].reverse().find(fn),
    clear() {
      items = [];
      changed();
    },
    user: (text) => VP.thread.add({ type: 'user', text: String(text).slice(0, 1000) }),
    /** An agent line: a key of the panel's own text (shown in the panel language), or text from the AI. */
    agent: (textOrKey, vars, extra = {}) =>
      VP.thread.add({ type: 'agent', ...(String(textOrKey).startsWith('extPanel.') ? { textKey: textOrKey, vars: vars || {} } : { text: String(textOrKey).slice(0, 1500) }), ...extra }),
    /** What the chat endpoint gets: the last 8 things said, 400 characters each. */
    turns() {
      return items
        .filter((x) => x.type === 'user' || x.type === 'agent')
        .slice(-8)
        .map((x) => ({ role: x.type === 'user' ? 'user' : 'agent', text: String(x.text || (x.textKey ? VP.t(x.textKey, x.vars, x.fallback || '') : '')).slice(0, 400) }))
        .filter((x) => x.text);
    },
    openForm: () => [...items].reverse().find((x) => x.type === 'form' && !x.closed) || null,
  };
})((window.VP = window.VP || {}));
