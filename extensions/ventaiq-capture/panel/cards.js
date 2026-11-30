// VentaIQ Capture 1.9.0 — what a thread item looks like: chat bubbles, form cards, confirm cards,
// result cards and the live activity line of a job. Pure rendering: what a button does is decided in
// sidepanel.js (VP.on.*). Confirm buttons need a real click and stay off for 600 ms after the card
// appears, so a click meant for something else never confirms.
(function (VP) {
  const { h, t } = VP;
  VP.on = VP.on || {};

  // The panel's own translation first; the text that came with the item (the server's English label,
  // or a chip the chat AI wrote in the person's language) only when there is no key for it.
  const label = (x, fallback) => {
    if (x && x.labelKey && VP.has(x.labelKey)) return t(x.labelKey, x.vars || {}, fallback);
    return (x && x.label) || (x && x.labelKey ? t(x.labelKey, x.vars || {}, fallback) : fallback);
  };
  VP.label = label;
  const itemText = (it) => (it.textKey ? t(it.textKey, it.vars || {}, it.fallback || it.text || '') : it.text || '');

  function chipRow(chips, item) {
    if (!chips || !chips.length) return null;
    return h(
      'div',
      { class: 'chips inline' },
      chips.map((c) =>
        h('button', {
          class: `chip${c.primary ? ' primary' : ''}`,
          text: label(c, c.action || ''),
          onclick: VP.trusted((ev) => VP.on.chip(c, item, ev)),
        }),
      ),
    );
  }

  // ── form card ──
  function fieldInput(f, id) {
    const dflt = f.default;
    if (f.type === 'checkbox') {
      const cb = h('input', { type: 'checkbox', id });
      cb.checked = dflt === true;
      return cb;
    }
    if (f.type === 'select') {
      const sel = h('select', { id });
      if (!f.required) sel.appendChild(h('option', { value: '', text: t('extPanel.form.none', {}, 'None') }));
      for (const o of f.options || []) sel.appendChild(h('option', { value: o.value, text: label(o, o.value) }));
      if (dflt != null) sel.value = String(dflt);
      return sel;
    }
    if (f.type === 'multiselect') {
      const box = h('div', { class: 'multi', id });
      const on = new Set(Array.isArray(dflt) ? dflt : (f.options || []).map((o) => o.value));
      for (const o of f.options || []) {
        const cb = h('input', { type: 'checkbox', value: o.value });
        cb.checked = on.has(o.value);
        box.appendChild(h('label', { class: 'check' }, cb, label(o, o.value)));
      }
      return box;
    }
    const input = h('input', {
      id,
      type: f.type === 'number' ? 'number' : 'text',
      ...(f.min != null ? { min: String(f.min) } : {}),
      ...(f.max != null && f.type === 'number' ? { max: String(f.max) } : {}),
      ...(f.placeholder ? { placeholder: f.placeholder } : {}),
    });
    if (dflt != null) input.value = Array.isArray(dflt) ? dflt.join(', ') : String(dflt);
    return input;
  }

  function readField(f, el) {
    if (f.type === 'checkbox') return el.checked;
    if (f.type === 'multiselect') return [...el.querySelectorAll('input:checked')].map((x) => x.value);
    if (f.type === 'number') return el.value === '' ? undefined : Number(el.value);
    if (f.type === 'tags') return el.value.split(',').map((x) => x.trim()).filter(Boolean);
    return el.value;
  }

  function formCard(it) {
    const form = it.form;
    const title = form.titleKey && VP.has(form.titleKey) ? t(form.titleKey) : form.title || t(form.titleKey || '', {}, form.action);
    if (it.closed) {
      return h('div', { class: 'card closed' }, h('div', { class: 'head', text: title }), h('div', { class: 'muted', text: t(`extPanel.card.${it.closed}`, {}, it.closed) }));
    }
    const inputs = new Map();
    const rows = form.fields.map((f) => {
      const id = `${it.id}-${f.name}`;
      const input = fieldInput(f, id);
      inputs.set(f.name, input);
      const name = label(f, f.name);
      if (f.type === 'checkbox') return h('div', { class: 'field' }, h('label', { class: 'check', for: id }, input, name));
      return h('div', { class: 'field' }, h('label', { for: id, text: name }), input, f.help ? h('div', { class: 'muted', text: f.help }) : null);
    });
    const values = () => {
      const out = { ...(form.known || {}) };
      for (const f of form.fields) {
        const v = readField(f, inputs.get(f.name));
        if (v !== undefined && v !== '') out[f.name] = v;
        else delete out[f.name];
      }
      return out;
    };
    const node = h(
      'form',
      { class: 'card form' },
      h('div', { class: 'head', text: title }),
      it.text ? h('div', { class: 'muted', text: it.text }) : null,
      rows,
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'submit', text: form.submit || t('extPanel.card.submit', {}, 'Start') }),
        h('button', { type: 'button', class: 'secondary', text: form.cancel || t('extPanel.card.cancel', {}, 'Cancel'), onclick: VP.trusted(() => VP.on.formCancel(it)) }),
      ),
      h('div', { class: 'muted hint', text: t('extPanel.card.typeToo', {}, 'You can also just type the answer below.') }),
    );
    node.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!ev.isTrusted) return;
      Promise.resolve(VP.on.formSubmit(it, values(), ev)).catch((err) => VP.toast(err?.message || String(err), 'bad'));
    });
    return node;
  }

  // ── confirm card ──
  function confirmCard(it) {
    const c = it.confirm;
    const title = c.title || t(c.titleKey || '', c.vars || {}, c.action);
    const lines = (c.lines || []).map((l) => h('div', { class: `line ${l.tone || ''}`, text: typeof l === 'string' ? l : l.key ? t(l.key, l.vars || {}, l.text || '') : l.text || '' }));
    if (it.closed) {
      return h('div', { class: 'card closed' }, h('div', { class: 'head', text: title }), h('div', { class: 'muted', text: t(`extPanel.card.${it.closed}`, {}, it.closed) }));
    }
    const extra = c.tagsField ? h('input', { type: 'text', id: `${it.id}-tags`, placeholder: t('extPanel.card.tagsPlaceholder', {}, 'Tags, with commas (optional)') }) : null;
    const yes = h('button', {
      class: c.danger ? 'danger' : '',
      text: c.confirm || t(c.confirmKey || 'extPanel.card.confirm', {}, 'Start'),
      // The handler runs inside the click: Chrome's own permission question can only be asked there.
      onclick: VP.trusted((ev) => VP.on.confirm(it, ev, extra ? { tags: extra.value.split(',').map((x) => x.trim()).filter(Boolean) } : {})),
    });
    const no = h('button', { class: 'secondary', text: c.cancel || t(c.cancelKey || 'extPanel.card.notNow', {}, 'Not now'), onclick: VP.trusted(() => VP.on.confirmCancel(it)) });
    VP.armedButtons(it.id, JSON.stringify([c.action, c.params, c.lines]), [yes, no]);
    return h('div', { class: `card confirm${c.danger ? ' danger' : ''}` }, h('div', { class: 'head', text: title }), lines, extra ? h('div', { class: 'field' }, extra) : null, h('div', { class: 'row' }, yes, no));
  }

  // ── result card ──
  /** A small table of objects (rows) with the union of their keys as columns. */
  function table(rows) {
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r || {})))].filter((c) => !c.startsWith('_')).slice(0, 12);
    const head = h('tr', {}, cols.map((c) => h('th', { text: c })));
    const body = rows.slice(0, 5).map((r) =>
      h(
        'tr',
        {},
        cols.map((c) => {
          const v = r && r[c] != null ? String(r[c]) : '';
          return h('td', { text: v.slice(0, 80), title: v });
        }),
      ),
    );
    return h('div', { class: 'scroll' }, h('table', {}, head, body));
  }

  function resultCard(it) {
    const r = it.result;
    const more = r.json ? h('details', {}, h('summary', { text: t('extPanel.card.showRecipe', {}, 'Show the recipe') }), h('pre', { text: r.json })) : null;
    return h(
      'div',
      { class: 'card result' },
      h('div', { class: 'head', text: r.title || t(r.titleKey || '', r.vars || {}, '') }),
      (r.lines || []).map((l) => h('div', { class: `line ${l.tone || ''}`, text: l.key ? t(l.key, l.vars || {}, l.text || '') : l.text || '' })),
      (r.tables || []).map((tb) => [tb.caption ? h('div', { class: 'muted', text: tb.caption }) : null, tb.rows && tb.rows.length ? table(tb.rows) : null]),
      more,
      r.link ? h('a', { class: 'link', href: r.link.url, target: '_blank', rel: 'noreferrer', text: r.link.label || t(r.link.labelKey || 'extPanel.card.openInApp', {}, 'Open in VentaIQ') }) : null,
      chipRow(it.chips, it),
    );
  }

  // ── activity line ──
  /** The line of an event in the panel language; the English text the runner sent when the code has no entry. */
  VP.actText = (ev) => {
    if (!ev) return '';
    const key = ev.code === 'list.ended' && ev.vars && ev.vars.reason ? `extPanel.act.list.ended.${ev.vars.reason}` : `extPanel.act.${ev.code}`;
    let vars = ev.vars || {};
    if (ev.code === 'list.reading' && !vars.pages) return t('extPanel.act.list.readingNoTotal', vars, ev.text || '');
    if (ev.code === 'list.pager') return t(vars.how === 'numbers' ? 'extPanel.act.list.pager' : 'extPanel.act.list.pagerNext', vars, ev.text || '');
    if (vars.source) vars = { ...vars, source: t(`extPanel.source.${vars.source}`, {}, vars.source) };
    return VP.has(key) ? t(key, vars) : ev.text || t(key, vars, ev.code);
  };

  const ICON = { ok: '✓', warn: '!', error: '×', info: '•' };
  VP.progressBar = (job) => {
    const p = (job && job.progress) || {};
    const total = p.pages || p.total || p.maxPages || 0;
    const done = p.page || p.done || 0;
    if (!total || !done) return null;
    const bar = h('div', { class: 'bar' }, h('div', { class: 'fill' }));
    bar.firstChild.style.width = `${Math.max(3, Math.min(100, Math.round((done / total) * 100)))}%`;
    return bar;
  };

  function activityLine(it, ctx) {
    const job = (ctx.jobs || []).find((j) => j.jobId === it.jobId);
    const events = (ctx.events || []).filter((e) => e.jobId === it.jobId && e.code !== 'job.still_working');
    const last = events[events.length - 1] || it.last || (job ? { code: job.code, vars: job.vars, text: job.text, level: job.level, state: job.state } : null);
    if (!last) return h('div', { class: 'activity muted', text: it.text || '' });
    const live = job && ['running', 'waiting'].includes(job.state);
    const head = h('div', { class: `actline ${last.level || 'info'}${live ? ' live' : ''}` }, h('span', { class: 'icon', text: live ? '' : ICON[last.level] || '•' }), h('span', { class: 'text', text: VP.actText(last) }));
    const older = events.slice(-4, -1).reverse();
    const node = h('div', { class: 'activity' }, h('div', { class: 'kind', text: t(`extPanel.kind.${it.kind || (job && job.kind) || 'list'}`, {}, it.kind || '') }), head, live ? VP.progressBar(job) : null);
    if (older.length) {
      node.appendChild(h('details', {}, h('summary', { text: t('extPanel.act.earlier', {}, 'Earlier steps') }), older.map((e) => h('div', { class: `line ${e.level}`, text: `${new Date(e.at).toLocaleTimeString()} · ${VP.actText(e)}` }))));
    }
    const chips = chipRow(it.chips, it);
    if (chips) node.appendChild(chips);
    return node;
  }

  /** What makes an item look different: it is drawn again only when this changes. */
  VP.itemSignature = (it, ctx) => {
    if (it.type === 'activity') {
      const job = (ctx.jobs || []).find((j) => j.jobId === it.jobId);
      const n = (ctx.events || []).filter((e) => e.jobId === it.jobId).length;
      return JSON.stringify([VP.lang, it.chips, job && [job.code, job.state, job.vars, job.progress], n]);
    }
    if (it.type === 'form') return JSON.stringify([VP.lang, it.closed || '', it.form.id]);
    return JSON.stringify([VP.lang, it]);
  };

  VP.renderItem = (it, ctx) => {
    if (it.type === 'user') return h('div', { class: 'msg user' }, h('div', { class: 'bubble', text: it.text }));
    if (it.type === 'agent') return h('div', { class: `msg agent ${it.tone || ''}` }, h('div', { class: 'bubble', text: itemText(it) }), chipRow(it.chips, it));
    if (it.type === 'note') return h('div', { class: 'note muted', text: itemText(it) });
    if (it.type === 'form') return h('div', { class: 'msg agent' }, formCard(it));
    if (it.type === 'confirm') return h('div', { class: 'msg agent' }, confirmCard(it));
    if (it.type === 'result') return h('div', { class: 'msg agent' }, resultCard(it));
    if (it.type === 'activity') return h('div', { class: 'msg agent' }, activityLine(it, ctx));
    return h('div');
  };

  VP.table = table;
})((window.VP = window.VP || {}));
