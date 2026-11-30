// VentaIQ Capture on seller.indiamart.com BuyLeads: every card gets VentaIQ's buy / skip mark with
// the reason. "Approve first": a person presses Buy on a card. "Automatic": the extension buys the
// AI's picks one by one, slowly, until today's limit (held by VentaIQ, not by this page).
// Each purchase: reserve in VentaIQ → click IndiaMART's "Contact Buyer Now" → watch what IndiaMART
// shows → report bought / not bought. Anything unclear stops automatic buying.
// Since 1.9.0 the page has no VentaIQ box: the marks stay on the cards, the VentaIQ panel shows what
// happens (agentEvent) and sends the commands (buyleadsRecheck, buyleadsAuto, buyleadsStop).

(() => {
  const im = window.VentaiqIndiaMart;
  if (!im || window.__ventaiqBuyLeads) return;
  window.__ventaiqBuyLeads = true;
  // Which build runs on this page (readable from the page, for checks after a self-reload).
  const BUILD = 'panel1';
  document.documentElement.setAttribute('data-viq-im', `${chrome.runtime.getManifest().version}-${BUILD}`);
  // What the autopilot's last tick did (step, tab state, times), for health checks from this page.
  chrome.runtime.sendMessage({ type: 'autopilotDiag' }, (res) => {
    void chrome.runtime.lastError;
    if (res?.ok) document.documentElement.setAttribute('data-viq-ap', JSON.stringify(res.data || null));
  });

  const PENDING_KEY = 'imPending';
  const GAP_MIN_S = 20;
  const GAP_RAND_S = 15;
  const WATCH_MS = 15000;

  // After the extension reloads (an update), this old copy of the script can no longer reach the
  // worker: reload the page once so the new copy takes over (the panel would otherwise look dead).
  let reloadingForUpdate = false;
  // Only this error: a new copy is in place. (Other errors must not reload, or a broken worker loops.)
  const orphaned = (err) => /context invalidated/i.test(String(err || ''));
  const reloadForUpdate = () => {
    if (reloadingForUpdate) return;
    reloadingForUpdate = true;
    setTimeout(() => location.reload(), 1500);
  };
  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError?.message;
          if (!res && orphaned(err)) reloadForUpdate();
          resolve(res || { ok: false, error: err });
        });
      } catch (e) {
        if (orphaned(e?.message)) reloadForUpdate();
        resolve({ ok: false, error: String(e?.message || e) });
      }
    });

  // storage.local is for the extension's own pages only (tokens live there): ask the worker.
  const store = {
    get: async (keys) => (await send({ type: 'kvGet', keys: [].concat(keys) })).data || {},
    set: (values) => send({ type: 'kvSet', values }),
    remove: (keys) => send({ type: 'kvRemove', keys: [].concat(keys) }),
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));

  // ── A purchase that navigated away (e.g. to Lead Manager) is reported on the next page ──
  (async () => {
    const { [PENDING_KEY]: p } = await store.get(PENDING_KEY);
    if (!p?.key) return;
    await store.remove(PENDING_KEY);
    if (Date.now() - p.at > 5 * 60_000) return;
    // We left the BuyLeads page right after the click: IndiaMART opened the bought lead.
    if (!/\/bltxn/.test(location.pathname)) await send({ type: 'buyleadResult', key: p.key, bought: true });
  })();

  if (!/\/bltxn/.test(location.pathname)) return;

  // ── State ──
  const state = {
    settings: null, // { enabled, mode, leftToday, dailyLimit, autopilot }
    verdicts: new Map(), // key → { verdict, reason, decidedBy, status }
    cardByKey: new Map(),
    busy: false,
    autoStopped: sessionStorage.getItem('viqAutoStopped') === '1',
  };

  function el(tag, attrs = {}, children = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v);
    }
    for (const c of children) e.append(c);
    return e;
  }

  // ── What the panel hears ──
  let lastTone = '';
  let infoText = 'Not checked yet.';
  let autoRunning = false;
  // ── Live panel on the right of the BuyLeads page: status, today's purchases, activity log ──
  // The log lives in localStorage (not sessionStorage) so a Chrome or PC restart keeps the night's history.
  const LOG_KEY = 'viqActivityLog';
  const COLLAPSE_KEY = 'viqPanelCollapsed';
  const LOG_MAX = 1500;
  const LOG_KEEP_MS = 3 * 86_400_000;
  const panel = {
    root: null,
    status: null,
    count: null,
    bought: null,
    boughtDay: 'today', // today | yesterday | 7d
    boughtTabs: null,
    log: null,
    entries: (() => {
      try {
        const old = JSON.parse(sessionStorage.getItem(LOG_KEY) || '[]');
        const kept = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
        const all = [...kept, ...old.filter((o) => !kept.some((k) => k.at === o.at && k.text === o.text))].sort((a, b) => a.at - b.at);
        sessionStorage.removeItem(LOG_KEY);
        return all.filter((e) => Date.now() - e.at < LOG_KEEP_MS);
      } catch {
        return [];
      }
    })(),
  };
  const dayKey = (t) => new Date(t).toDateString();
  const clock = (t) => {
    const d = new Date(t);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return dayKey(t) === dayKey(Date.now()) ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
  };
  const dayLabel = (t) => {
    const k = dayKey(t);
    if (k === dayKey(Date.now())) return 'Today';
    if (k === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
    return new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  };
  function panelCollapsed() {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  }
  function setCollapsed(on) {
    try {
      localStorage.setItem(COLLAPSE_KEY, on ? '1' : '0');
    } catch {
      // storage blocked: the panel still works for this page view
    }
    panel.root?.classList.toggle('viq-live-collapsed', on);
    document.documentElement.classList.toggle('viq-live-open', !on);
  }
  function buildPanel() {
    if (panel.root || !document.body) return;
    const toggle = el('button', { class: 'viq-live-toggle', type: 'button', title: 'Show or hide VentaIQ' , text: 'VentaIQ' });
    toggle.addEventListener('click', () => setCollapsed(!panelCollapsed()));
    panel.status = el('div', { class: 'viq-live-status', text: infoText });
    panel.count = el('div', { class: 'viq-live-count', text: 'Bought today: …' });
    panel.bought = el('ol', { class: 'viq-live-bought' });
    panel.log = el('ol', { class: 'viq-live-log' });
    panel.boughtTabs = el('div', { class: 'viq-live-tabs' });
    for (const [day, label] of [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days']]) {
      const b = el('button', { type: 'button', class: 'viq-live-tab', 'data-day': day, text: label });
      b.addEventListener('click', () => {
        panel.boughtDay = day;
        void refreshBought();
        void refreshHistory();
      });
      panel.boughtTabs.append(b);
    }
    panel.history = el('ol', { class: 'viq-live-log' });
    const body = el('div', { class: 'viq-live-body' }, [
      el('div', { class: 'viq-live-title', text: 'VentaIQ BuyLeads · live' }),
      panel.status,
      panel.count,
      panel.boughtTabs,
      el('div', { class: 'viq-live-h', text: 'Bought' }),
      panel.bought,
      el('div', { class: 'viq-live-h', text: 'History (saved in VentaIQ)' }),
      panel.history,
      el('div', { class: 'viq-live-h', text: 'This browser' }),
      panel.log,
    ]);
    panel.root = el('aside', { class: 'viq-live' }, [toggle, body]);
    document.body.append(panel.root);
    setCollapsed(panelCollapsed());
    renderLog();
  }
  function renderLog() {
    if (!panel.log) return;
    panel.log.textContent = '';
    let lastDay = '';
    // The full history is the VentaIQ list above; here only this browser's latest lines.
    for (const e of panel.entries.slice(-40).reverse()) {
      const day = dayKey(e.at);
      if (day !== lastDay) {
        lastDay = day;
        panel.log.append(el('li', { class: 'viq-live-day', text: dayLabel(e.at) }));
      }
      panel.log.append(
        el('li', { class: `viq-live-${e.tone || 'info'}` }, [
          el('span', { class: 'viq-live-time', text: new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }),
          ' ',
          e.text,
        ]),
      );
    }
  }
  function logActivity(text, tone) {
    if (!text) return;
    const last = panel.entries[panel.entries.length - 1];
    // The same line again within a minute (e.g. the idle summary) only refreshes its time.
    if (last && last.text === text && Date.now() - last.at < 60_000) last.at = Date.now();
    else panel.entries.push({ at: Date.now(), text: String(text).slice(0, 300), tone: tone || 'info' });
    while (panel.entries.length && Date.now() - panel.entries[0].at > LOG_KEEP_MS) panel.entries.shift();
    if (panel.entries.length > LOG_MAX) panel.entries.splice(0, panel.entries.length - LOG_MAX);
    try {
      localStorage.setItem(LOG_KEY, JSON.stringify(panel.entries));
    } catch {
      // storage full / blocked: keep the log for this page view only
    }
    renderLog();
  }
  function renderStatus() {
    if (panel.status) panel.status.textContent = infoText;
    const s = state.settings;
    if (panel.count && s && Number.isFinite(s.leftToday) && Number.isFinite(s.dailyLimit)) {
      panel.count.textContent = `Bought today: ${Math.max(0, s.dailyLimit - s.leftToday)} of ${s.dailyLimit}`;
    }
  }
  /** Start and end (epoch ms) of the day the tabs picked, in this computer's time. */
  function dayRange(day) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    if (day === 'yesterday') return [start.getTime() - 86_400_000, start.getTime()];
    if (day === '7d') return [start.getTime() - 6 * 86_400_000, Date.now() + 60_000];
    return [start.getTime(), Date.now() + 60_000];
  }
  const hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /** History from VentaIQ: each card checked (verdict, reason) and the page checks in between. */
  let historyTimer = null;
  async function refreshHistory() {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(refreshHistory, 120_000);
    if (!panel.history) return;
    const day = panel.boughtDay;
    const [since, until] = dayRange(day);
    const res = await send({ type: 'buyleadHistory', since, until });
    if (day !== panel.boughtDay) return;
    panel.history.textContent = '';
    if (!res?.ok) {
      panel.history.append(el('li', { class: 'viq-live-empty', text: res?.error || 'Could not reach VentaIQ' }));
      return;
    }
    const events = res.data?.events || [];
    if (!events.length) {
      panel.history.append(el('li', { class: 'viq-live-empty', text: 'Nothing recorded for this day.' }));
      return;
    }
    // Newest first. Page checks with no new card between them collapse into one line.
    let lastDay = '';
    let checks = null;
    const flush = () => {
      if (!checks) return;
      const span = checks.n > 1 ? `${hm(checks.last)}–${hm(checks.first)}` : hm(checks.first);
      const text = `Checked the page ${checks.n} time${checks.n > 1 ? 's' : ''}, nothing new${checks.failed ? ` (${checks.failed} cards unreadable)` : ''}`;
      panel.history.append(el('li', { class: checks.broken ? 'viq-live-error' : 'viq-live-info' }, [el('span', { class: 'viq-live-time', text: span }), ' ', text]));
      checks = null;
    };
    for (const e of events) {
      const d = dayKey(e.at);
      if (d !== lastDay) {
        flush();
        lastDay = d;
        panel.history.append(el('li', { class: 'viq-live-day', text: dayLabel(e.at) }));
      }
      if (e.kind === 'check') {
        if (!checks) checks = { n: 0, first: e.at, last: e.at, failed: 0, broken: false };
        checks.n++;
        checks.last = e.at;
        checks.failed += e.failed;
        checks.broken = checks.broken || e.broken;
        continue;
      }
      flush();
      const label =
        e.status === 'bought' ? '✅ Bought' : e.status === 'failed' ? '⚠️ Not bought' : e.verdict === 'buy' ? '✅ Buy' : '❌ Skip';
      const tone = e.status === 'bought' ? 'ok' : e.status === 'failed' ? 'warn' : 'info';
      panel.history.append(
        el('li', { class: `viq-live-${tone}` }, [
          el('span', { class: 'viq-live-time', text: hm(e.at) }),
          ' ',
          el('strong', { text: `${label}: ${e.title || 'BuyLead'}` }),
          e.place ? ` · ${e.place}` : '',
          el('div', { class: 'viq-live-reason', text: [e.reason, e.failReason].filter(Boolean).join(' · ') }),
        ]),
      );
    }
    flush();
  }

  let boughtTimer = null;
  async function refreshBought() {
    clearTimeout(boughtTimer);
    boughtTimer = setTimeout(refreshBought, 60_000);
    if (!panel.bought) return;
    const day = panel.boughtDay;
    for (const b of panel.boughtTabs?.children || []) b.classList.toggle('viq-live-tab-on', b.getAttribute('data-day') === day);
    const res = await send({ type: 'buyleadToday', period: day === 'today' ? 'today' : '7d' });
    if (!res?.ok || day !== panel.boughtDay) return;
    let items = res.data?.items || [];
    if (day === 'yesterday') {
      const y = dayKey(Date.now() - 86_400_000);
      items = items.filter((it) => it.boughtAt && dayKey(it.boughtAt) === y);
    }
    panel.bought.textContent = '';
    if (!items.length) {
      const none = { today: 'Nothing bought yet today.', yesterday: 'Nothing bought yesterday.', '7d': 'Nothing bought in the last 7 days.' };
      panel.bought.append(el('li', { class: 'viq-live-empty', text: none[day] }));
    } else if (day !== 'today') {
      panel.bought.append(el('li', { class: 'viq-live-empty', text: `${items.length} bought` }));
    }
    for (const it of items) {
      const place = [it.city, it.state].filter(Boolean).join(', ');
      const row = el('li', { class: 'viq-live-click', title: 'Show details' }, [
        el('span', { class: 'viq-live-time', text: it.boughtAt ? clock(it.boughtAt) : '' }),
        ' ',
        el('strong', { text: it.title || 'BuyLead' }),
        place ? ` · ${place}` : '',
        it.reason ? el('div', { class: 'viq-live-reason', text: it.reason }) : '',
      ]);
      row.addEventListener('click', () => openBoughtModal(it));
      panel.bought.append(row);
    }
  }

  /** Details of one bought BuyLead, from the card VentaIQ saved when it decided. */
  function openBoughtModal(it) {
    document.querySelector('.viq-live-modal')?.remove();
    const place = [it.city, it.state].filter(Boolean).join(', ');
    const row = (label, value) =>
      value === undefined || value === null || value === '' ? null : el('tr', {}, [el('th', { text: label }), el('td', { text: String(value) })]);
    const rows = [
      row('Bought at', it.boughtAt ? new Date(it.boughtAt).toLocaleString() : ''),
      row('Bought by', it.buyMode === 'auto' ? 'Autopilot' : it.buyMode === 'manual' ? 'A person pressed Buy' : it.buyMode || ''),
      row('Place', place),
      row('Category', it.category),
      row('Posted', it.postedAgo),
      ...Object.entries(it.details || {}).map(([k, v]) => row(k, v)),
      row('Buyer also buys', it.buys),
      row('Buyer activity', it.engagement ? String(it.engagement).split('|').join(' · ') : ''),
      row('Member', it.memberSince),
      row('GST verified', it.gstVerified ? 'Yes' : 'No'),
      row('Viewed our catalogue', it.catalogView ? 'Yes' : 'No'),
      row('Contact shared', (it.available || []).join(', ')),
      row('In VentaIQ', it.leadId ? 'Yes, saved as a lead' : 'Not yet (arrives with the next IndiaMART pull)'),
    ].filter(Boolean);
    const close = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    const closeBtn = el('button', { class: 'viq-live-modal-x', type: 'button', title: 'Close', text: '×' });
    closeBtn.addEventListener('click', close);
    const box = el('div', { class: 'viq-live-modal-box', role: 'dialog', 'aria-modal': 'true' }, [
      closeBtn,
      el('div', { class: 'viq-live-modal-title', text: it.title || 'BuyLead' }),
      it.reason ? el('div', { class: 'viq-live-modal-reason', text: `Why bought: ${it.reason}` }) : '',
      el('table', { class: 'viq-live-modal-table' }, rows),
    ]);
    const overlay = el('div', { class: 'viq-live-modal' }, [box]);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
  }

  /** One line for the panel's activity list (tone: '' | ok | warn | error). */
  function setStatus(msg, tone = '', more = {}) {
    lastTone = tone;
    logActivity(msg, tone === 'error' ? 'error' : tone === 'warn' ? 'warn' : tone === 'ok' ? 'ok' : 'info');
    const live = autoRunning || state.busy;
    send({
      type: 'agentEvent',
      event: {
        kind: 'buylead',
        code: more.code || 'buylead.note',
        level: tone === 'error' ? 'error' : tone === 'warn' ? 'warn' : tone === 'ok' ? 'ok' : 'info',
        text: msg,
        vars: more.vars || { text: msg },
        progress: more.progress || {},
        state: more.state || (live ? 'running' : tone === 'error' ? 'error' : tone === 'warn' ? 'needs_you' : 'done'),
        controls: live ? ['stop'] : [],
        meta: { host: location.host, info: infoText },
      },
    });
  }
  function showInfo() {
    const s = state.settings;
    if (!s) return (infoText = 'Not checked yet.');
    const ap = s.autopilot || {};
    if (!s.enabled) infoText = 'Watch only: marks buy or skip, buys nothing. The owner can change this in VentaIQ → Web capture.';
    else if (ap.paused) infoText = `Paused (${ap.pauseReason || 'paused'}). The owner can resume it in VentaIQ → Web capture.`;
    else {
      const hours = ap.hoursOn ? ` · buys ${ap.hoursStart}:00–${ap.hoursEnd}:00` : '';
      const boughtToday = Math.max(0, s.dailyLimit - s.leftToday);
      infoText = `${s.mode === 'auto' ? 'Automatic' : 'Approve first'} · ${boughtToday} of ${s.dailyLimit} bought today, ${s.leftToday} more allowed${hours}`;
    }
    renderStatus();
    return infoText;
  }

  // ── Card marks ──
  function markCard(card, key) {
    const v = state.verdicts.get(key);
    let box = card.querySelector(':scope > .viq-mark');
    if (!box) {
      box = el('div', { class: 'viq-mark' });
      card.prepend(box);
    }
    box.textContent = '';
    if (!v) return;
    const buy = v.verdict === 'buy';
    const line = el('div', { class: `viq-mark-line ${buy ? 'viq-mark-buy' : 'viq-mark-skip'}` });
    const status =
      v.status === 'decided' && v.approved ? ' · Approved, buying soon' : v.status === 'bought' ? ' · Bought' : v.status === 'failed' ? ` · Not bought${v.failNote ? `: ${v.failNote}` : ''}` : v.status === 'buying' ? ' · Buying…' : '';
    line.textContent = `${buy ? '✅ VentaIQ: Buy' : '❌ VentaIQ: Skip'} (${v.decidedBy === 'filter' ? 'your filter' : 'AI'}) — ${v.reason || ''}${status}`;
    box.append(line);
    const s = state.settings;
    if (s?.enabled && !s.autopilot?.paused && v.status !== 'bought' && v.status !== 'buying' && !v.approved && (s.mode === 'approve' || !buy)) {
      const b = el('button', { class: `viq-btn ${buy ? '' : 'viq-secondary'} viq-mark-btn`, text: buy ? 'Buy with VentaIQ' : 'Buy anyway' });
      b.addEventListener('click', (e) => askBuy(e, key, card));
      box.append(b);
    }
  }

  // ── Health: tell VentaIQ what this page load read, once ──
  let reported = false;
  function reportPage(cardEls, parsedCount) {
    if (reported) return;
    reported = true;
    // Cards on the page that the reader cannot read: IndiaMART probably changed the page.
    const broken = cardEls >= 3 && parsedCount === 0;
    send({
      type: 'captureRun',
      run: {
        site: 'indiamart',
        kind: 'buylead',
        read: cardEls,
        failed: cardEls - parsedCount,
        readerBroken: broken,
        url: broken ? location.href.split('#')[0] : undefined,
        error: broken ? 'BuyLead cards found but none could be read' : undefined,
      },
    });
  }

  // ── Verdicts ──
  /** all = check every card again (VentaIQ re-checks verdicts made with older rules). */
  async function checkPage(all = false) {
    if (!im.cards().length) return setStatus('No BuyLeads on this page.', '', { state: 'done' });
    const fresh = [];
    let parsedCount = 0;
    for (const card of im.cards()) {
      const parsed = im.parseCard(card);
      if (!parsed) continue;
      parsedCount++;
      state.cardByKey.set(parsed.key, card);
      if (all || !state.verdicts.has(parsed.key)) fresh.push(parsed);
      else markCard(card, parsed.key);
    }
    reportPage(im.cards().length, parsedCount);
    if (!fresh.length && state.settings) return;
    setStatus(`Checking ${fresh.length} BuyLead(s)`, '', { state: 'running' });
    for (let i = 0; i < Math.max(fresh.length, 1); i += 30) {
      const batch = fresh.slice(i, i + 30);
      // Nothing new: send one known card to refresh the settings and today's count.
      const cards = batch.length ? batch : [im.parseCard(im.cards()[0])].filter(Boolean);
      if (!cards.length) break;
      const res = await send({ type: 'buyleadsEvaluate', cards });
      if (!res.ok) return setStatus(res.error || 'Could not reach VentaIQ', 'error');
      const d = res.data;
      state.settings = { enabled: d.enabled, mode: d.mode, leftToday: d.leftToday, dailyLimit: d.dailyLimit, autopilot: d.autopilot || null };
      for (const v of d.verdicts) {
        if (v.status === 'pending') continue;
        state.verdicts.set(v.key, v);
        const card = state.cardByKey.get(v.key);
        if (card) markCard(card, v.key);
      }
      if (d.aiError) setStatus(d.aiError, 'warn');
    }
    showInfo();
    const picks = [...state.verdicts.values()].filter((v) => v.verdict === 'buy' && v.status === 'decided').length;
    const skips = [...state.verdicts.values()].filter((v) => v.verdict !== 'buy').length;
    if (lastTone !== 'warn') {
      setStatus(`${state.verdicts.size} cards: ${picks} to buy, ${skips} to skip`, picks ? 'ok' : '', { code: 'buylead.evaluated', vars: { cards: state.verdicts.size, buy: picks, skip: skips } });
    }
    const paused = state.settings.autopilot && state.settings.autopilot.paused;
    if (paused) setStatus(infoText, 'warn', { code: 'buylead.paused', vars: { reason: state.settings.autopilot.pauseReason || 'paused' }, state: 'paused' });
    const ap = state.settings.autopilot || {};
    const anyApproved = [...state.verdicts.values()].some((x) => x.approved && x.status === 'decided');
    if (state.settings.enabled && !ap.paused && (ap.canAutoBuy || anyApproved) && !state.autoStopped && !state.busy) autoBuy();
  }

  // ── Buying ──
  /** The dialog IndiaMART opened after the click, if any (not our own marks). */
  function openDialogs() {
    return [...document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="popup" i], [class*="Popup"], [class*="overlay" i]')].filter(
      (d) => visible(d) && !d.closest('.viq-mark') && !d.closest('.viq-pill') && (d.textContent || '').trim().length > 10,
    );
  }

  async function watchAfterClick(card, beforeDialogs) {
    const start = Date.now();
    let confirmed = false;
    while (Date.now() - start < WATCH_MS) {
      await sleep(500);
      const dialogs = openDialogs().filter((d) => !beforeDialogs.has(d));
      const dialogText = dialogs.map((d) => d.textContent || '').join(' ');
      if (im.FAIL_RE.test(dialogText)) return { result: 'failed', note: dialogText.replace(/\s+/g, ' ').trim().slice(0, 200) };
      if (im.OK_RE.test(dialogText)) return { result: 'bought' };
      if (!confirmed) {
        const confirm = dialogs
          .flatMap((d) => [...d.querySelectorAll('button, a, input[type="button"], input[type="submit"]')])
          .find((b) => visible(b) && im.CONFIRM_RE.test((b.textContent || b.value || '').trim()));
        if (confirm) {
          confirmed = true;
          confirm.click();
          continue;
        }
      }
      // 2026-11: IndiaMART opens the buyer's reply form (Send Reply / Call Now) inside the card itself,
      // and the button keeps saying "Contact Buyer Now". The form only appears after a purchase.
      const form = card.querySelector('.bl_quote_form, #mainBlTemplateDiv');
      if (form && /send reply|call now|\+91[-\s]?\d{6,}/i.test(form.textContent || '')) return { result: 'bought' };
      // The card changed: its button is gone or no longer says "Contact Buyer Now".
      const btn = im.buyButton(card);
      if (!document.contains(card) || !btn || !/contact buyer now/i.test(btn.textContent || '')) return { result: 'bought' };
    }
    return { result: 'unclear' };
  }

  function closeDialogs(beforeDialogs) {
    for (const d of openDialogs()) {
      if (beforeDialogs.has(d)) continue;
      const x = [...d.querySelectorAll('button, span, a, i, div')].find(
        (b) => visible(b) && /^(×|✕|x|close|cancel|ok)$/i.test((b.textContent || b.getAttribute('aria-label') || '').trim()),
      );
      if (x) x.click();
    }
  }

  /** Returns false when automatic buying must stop. */
  async function buyOne(key, approvedByUser) {
    if (state.busy && approvedByUser) {
      if (!approvedQueue.includes(key)) approvedQueue.push(key);
      return true;
    }
    const card = state.cardByKey.get(key);
    const v = state.verdicts.get(key);
    if (!card || !v) return true;
    state.busy = true;
    try {
      // A person's press is proven by the approval the confirm window got (held by the worker).
      const r = await send({ type: 'buyleadReserve', key });
      if (!r.ok) {
        setStatus(r.error, 'warn');
        return !/limit|off|Approve first|paused|Outside buying hours/i.test(r.error || '');
      }
      if (r.data.alreadyBought) {
        v.status = 'bought';
        markCard(card, key);
        return true;
      }
      v.status = 'buying';
      markCard(card, key);
      setStatus(`Buying: ${v.reason || 'a BuyLead'}`, '', { code: 'buylead.buying', vars: { title: v.reason || '' }, state: 'running' });
      const btn = im.buyButton(card);
      if (!btn) {
        await send({ type: 'buyleadResult', key, bought: false, message: 'Contact Buyer button not found' });
        v.status = 'failed';
        markCard(card, key);
        return true;
      }
      await store.set({ [PENDING_KEY]: { key, at: Date.now() } });
      const before = new Set(openDialogs());
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await sleep(800);
      btn.click();
      const out = await watchAfterClick(card, before);
      await store.remove(PENDING_KEY);

      if (out.result === 'failed') {
        await send({ type: 'buyleadResult', key, bought: false, message: out.note });
        v.status = 'failed';
        v.failNote = out.note;
        markCard(card, key);
        setStatus(`Not bought: ${out.note}`, 'warn', { code: 'buylead.not_bought', vars: { why: out.note }, state: autoRunning ? 'running' : 'done' });
        closeDialogs(before);
        // No credits / plan problem: stop, the next one would fail too.
        return !/credit|recharge|plan|package|limit/i.test(out.note);
      }
      // Bought, or unclear: count it as bought so the daily limit stays safe.
      const res = await send({ type: 'buyleadResult', key, bought: true });
      v.status = 'bought';
      markCard(card, key);
      if (res.ok && state.settings) state.settings.leftToday = res.data.leftToday;
      showInfo();
      void refreshBought();
      closeDialogs(before);
      if (out.result === 'unclear') {
        // Pause for everyone until a person has looked (the next ones could be double purchases).
        await send({ type: 'buyleadPause' });
        setStatus('Not sure this BuyLead was bought: check Lead Manager. The autopilot is paused.', 'warn', { code: 'buylead.paused', vars: { reason: 'unclear purchase' }, state: 'needs_you' });
        return false;
      }
      setStatus(`Bought: ${v.reason || ''}`, 'ok', { code: 'buylead.bought', vars: { title: v.reason || '' }, state: autoRunning ? 'running' : 'done' });
      return true;
    } finally {
      state.busy = false;
      // A purchase approved while this one was going on comes next.
      const waiting = approvedQueue.shift();
      if (waiting) setTimeout(() => buyOne(waiting, true), 1500);
    }
  }
  const approvedQueue = [];

  // ── A person's Buy press ──
  // The press is confirmed on a card in the VentaIQ panel (the extension's own page, not this page),
  // and VentaIQ issues a single-use approval for it; then this page buys the card. A script on the
  // page cannot do this.
  async function askBuy(e, key, card) {
    if (!e.isTrusted) return;
    const v = state.verdicts.get(key);
    const text = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    const summary = `${text}${v?.reason ? `\nVentaIQ: ${v.reason}` : ''}`;
    const r = await send({ type: 'buyleadAskApproval', key, summary });
    if (!r.ok) return setStatus(r.error || 'Could not ask for the approval.', 'error');
    setStatus(r.data && r.data.panelOpen ? 'Confirm the purchase in the VentaIQ panel.' : 'Open VentaIQ (the toolbar button) to approve this purchase.', 'warn', { code: 'buylead.approve', state: 'needs_you' });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    // Commands from the panel (through the worker).
    if (msg?.type === 'buyleadsInfo') {
      sendResponse({ ok: true, data: { info: showInfo(), settings: state.settings, cards: state.verdicts.size, running: autoRunning || state.busy } });
      return;
    }
    if (msg?.type === 'buyleadsPicks') {
      const picks = [...state.verdicts.entries()]
        .filter(([key, v]) => v.verdict === 'buy' && v.status === 'decided' && !v.approved && state.cardByKey.has(key))
        .map(([key, v]) => ({ key, title: String(v.reason || '').slice(0, 120) }));
      sendResponse({ ok: true, data: { picks, settings: state.settings } });
      return;
    }
    if (msg?.type === 'buyleadsRecheck') {
      checkPage(true);
      sendResponse({ ok: true, data: { checking: true } });
      return;
    }
    if (msg?.type === 'buyleadsAuto') {
      autoBuy();
      sendResponse({ ok: true, data: { started: true } });
      return;
    }
    if (msg?.type === 'buyleadsStop') {
      state.autoStopped = true;
      sessionStorage.setItem('viqAutoStopped', '1');
      approvedQueue.length = 0;
      setStatus('Stopped after the current BuyLead.', 'ok', { state: state.busy ? 'running' : 'stopped' });
      sendResponse({ ok: true, data: { stopped: true } });
      return;
    }
    if (msg?.type !== 'buyleadApproved' || !state.cardByKey.has(msg.key)) return;
    const v = state.verdicts.get(msg.key);
    if (msg.alreadyBought && v) {
      v.status = 'bought';
      markCard(state.cardByKey.get(msg.key), msg.key);
      return;
    }
    buyOne(msg.key, true);
  });

  async function autoBuy() {
    if (state.busy) return;
    const gate = await send({ type: 'captureGate' });
    if (gate.ok && gate.data.blocked) return setStatus(`This version (${gate.data.version}) is too old to buy. Update VentaIQ Capture to ${gate.data.latest}.`, 'error');
    state.autoStopped = false;
    sessionStorage.removeItem('viqAutoStopped');
    if (autoRunning) return;
    autoRunning = true;
    try {
      for (const [key, v] of state.verdicts) {
        if (state.autoStopped) break;
        const ap = state.settings?.autopilot || {};
        if (v.verdict !== 'buy' || v.status !== 'decided' || !state.cardByKey.has(key)) continue;
        // Buy picks a person approved, and (automatic level, inside the hours) the AI's own picks.
        if (!v.approved && !ap.canAutoBuy) continue;
        if (state.settings && state.settings.leftToday <= 0) {
          setStatus(`Today's limit of ${state.settings.dailyLimit} is used up.`, 'ok', { code: 'buylead.limit', vars: { limit: state.settings.dailyLimit } });
          break;
        }
        const goOn = await buyOne(key, false);
        if (!goOn) {
          state.autoStopped = true;
          break;
        }
        const gap = (GAP_MIN_S + Math.random() * GAP_RAND_S) * 1000;
        setStatus(`Next buy in ${Math.round(gap / 1000)} s`, '', { code: 'buylead.gap', vars: { seconds: Math.round(gap / 1000) }, state: 'waiting', progress: { waitUntil: Date.now() + gap } });
        await sleep(gap);
      }
    } finally {
      const was = autoRunning;
      autoRunning = false;
      // The last line of an automatic run: nothing is "running" any more.
      if (was && lastTone !== 'warn' && lastTone !== 'error') setStatus(infoText, 'ok', { code: 'buylead.idle', vars: { text: infoText }, state: 'done' });
    }
  }

  // New cards appear as the list scrolls / changes tab: check them too.
  let timer = null;
  new MutationObserver(() => {
    // The idle modal is pressed as soon as it appears (background-tab timers can lag minutes).
    if (document.querySelector('.Bl_admin_modal, .retry_popup')) dismissIdleModal();
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (state.busy) return;
      const unseen = im.cards().some((c) => !c.querySelector(':scope > .viq-mark'));
      if (unseen) checkPage();
    }, 1500);
  }).observe(document.body, { childList: true, subtree: true });

  // IndiaMART's "You've been inactive for a while! ... click the button below" modal
  // (.Bl_admin_modal > .retry_popup > .retry-btn) stops the list until someone clicks.
  // Press its button so an unattended BuyLeads tab keeps going. Only this modal, matched by its text.
  function dismissIdleModal() {
    for (const m of document.querySelectorAll('.Bl_admin_modal, .retry_popup')) {
      if (!visible(m) || !/been inactive|inactive for a while/i.test(m.textContent || '')) continue;
      const btn =
        m.querySelector('.retry-btn') ||
        [...m.querySelectorAll('button, a, div[role="button"], span')].find((b) => visible(b) && /^(continue|click here|retry|resume|ok|refresh)/i.test((b.textContent || '').trim()));
      if (btn) {
        btn.click();
        setStatus('IndiaMART asked if you are still here: pressed Continue.', '', { state: 'running' });
        return true;
      }
    }
    return false;
  }
  setInterval(dismissIdleModal, 20_000);

  buildPanel();
  logActivity('Page loaded: checking BuyLeads.', 'info');
  showInfo();
  void refreshBought();
  void refreshHistory();
  setTimeout(() => checkPage(true), 1500);
})();
