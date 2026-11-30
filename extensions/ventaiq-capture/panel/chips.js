// VentaIQ Capture 1.9.0 — the chips row: one tap = one action, no AI. Which chips a page gets is
// decided in agent/actions.js (chipsFor) from the page type; this file only draws them.
(function (VP) {
  const { h, t } = VP;

  /** A chip id → the chip the thread and the row can show. */
  VP.chip = (id, vars = {}) => {
    const def = VentaiqActions.CHIP_DEFS[id] || {};
    return { id, labelKey: `extPanel.chip.${id}`, vars, ...def, params: { ...(def.params || {}) } };
  };

  VP.renderChips = (page, state) => {
    const box = VP.$('chips');
    const { page: pageChips, always } = VentaiqActions.chipsFor(page, state);
    const vars = { rows: (page && page.rowsHere) || 0, host: (page && page.host) || '' };
    const make = (id, cls) => {
      const c = VP.chip(id, vars);
      // "Capture this list (29 rows here)" only when the rows were counted.
      const key = id === 'list.capture' && !vars.rows ? 'extPanel.chip.list.captureNoCount' : c.labelKey;
      return h('button', { class: `chip ${cls}`, text: t(key, vars, id), title: t(`${c.labelKey}.help`, vars, ''), onclick: VP.trusted((ev) => VP.on.chip(c, null, ev)) });
    };
    box.replaceChildren(...pageChips.map((id, i) => make(id, i === 0 ? 'primary' : '')), ...always.map((id) => make(id, 'quiet')));
    box.hidden = !box.childNodes.length;
  };
})((window.VP = window.VP || {}));
