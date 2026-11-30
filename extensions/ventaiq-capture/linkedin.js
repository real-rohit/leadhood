// VentaIQ Capture — LinkedIn outreach panel.
// On the profile VentaIQ opened, shows the AI's connection note and puts it in LinkedIn's "Add a
// note" box once the person opens it. The person presses Connect, Add a note and Send themselves:
// this script never clicks Connect, Send or any other LinkedIn button (LinkedIn restricts accounts
// that automate). It notices a sent request ("Pending" appears) and a sent message, and on
// My Network → Connections it tells VentaIQ who accepted.
(() => {
  if (window.__viqLinkedin) return;
  window.__viqLinkedin = true;

  const send = (msg) =>
    new Promise((resolve) =>
      chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: chrome.runtime.lastError?.message || 'Extension was updated. Reload the page.' })),
    );

  const el = (tag, attrs = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else n.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) if (c) n.append(c);
    return n;
  };

  const NOTE_MAX = 300;
  const slugOf = (href) => {
    const m = String(href || '').match(/linkedin\.com\/in\/([^/?#]+)/i) || String(href || '').match(/^\/in\/([^/?#]+)/i);
    if (!m) return null;
    try {
      return decodeURIComponent(m[1]).toLowerCase();
    } catch {
      return null;
    }
  };
  const hereSlug = () => (location.pathname.startsWith('/in/') ? slugOf(location.pathname) : null);
  const visible = (n) => {
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const first = (sels, root = document) => {
    for (const s of sels) {
      const f = [...root.querySelectorAll(s)].filter(visible);
      if (f.length) return f[0];
    }
    return null;
  };

  /** Name, headline, company and city from the profile's top card (best effort). */
  function readProfile() {
    const main = document.querySelector('main') || document.body;
    const name = main.querySelector('h1')?.innerText?.trim() || null;
    const headline = main.querySelector('.text-body-medium.break-words')?.innerText?.trim() || null;
    const city = main.querySelector('.text-body-small.inline.t-black--light.break-words')?.innerText?.trim() || null;
    let company =
      main.querySelector('button[aria-label^="Current company"]')?.getAttribute('aria-label')?.replace(/^Current company:\s*/i, '').replace(/\.\s*Click.*$/i, '').trim() || null;
    if (!company && headline) company = headline.match(/\b(?:at|@)\s+(.+)$/i)?.[1]?.trim() || null;
    const title = headline ? headline.replace(/\s+(?:at|@)\s+.+$/i, '').slice(0, 300) : null;
    return { url: location.href, name, title, company: company ? company.slice(0, 300) : null, city: city ? city.split(',')[0].trim() : null };
  }

  /** Is this person already a 1st-degree connection? */
  function isConnected() {
    const top = document.querySelector('main section');
    const dist = top?.querySelector('.dist-value')?.textContent?.trim();
    if (dist) return /^1st$/i.test(dist);
    return /·\s*1st\b/.test((top?.innerText || '').slice(0, 800));
  }

  /** LinkedIn shows a "Pending" button once the request went out. */
  const hasPending = () =>
    [...document.querySelectorAll('main button, main a')].some(
      (b) => visible(b) && (/^pending$/i.test(b.innerText?.trim() || '') || /^pending,?/i.test(b.getAttribute('aria-label') || '')),
    );

  const noteBox = () =>
    first(['[role="dialog"] textarea[name="message"]', 'textarea#custom-message', '[role="dialog"] textarea', '.send-invite textarea']);
  const messageBox = () =>
    first(['.msg-form__contenteditable[contenteditable="true"]', '.msg-form div[role="textbox"][contenteditable="true"]']);
  const boxText = (b) => (b ? (b.tagName === 'TEXTAREA' ? b.value : b.innerText || '') : '').trim();

  function fillBox(box, text) {
    box.focus();
    if (box.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(box);
    sel.removeAllRanges();
    sel.addRange(range);
    return document.execCommand('insertText', false, text);
  }

  let panel = null;
  let shownKey = null;
  let timers = [];
  let holding = false;
  let countdownOn = false;

  function close() {
    timers.forEach((t) => clearInterval(t));
    timers = [];
    holding = false;
    countdownOn = false;
    panel?.remove();
    panel = null;
    shownKey = null;
  }

  function shell(title, kids) {
    const stop = el('button', { class: 'viq-close', title: 'Close', text: '×' });
    stop.addEventListener('click', async () => {
      if (shownKey?.startsWith('session:') || shownKey?.startsWith('find:')) await send({ type: 'liStop' });
      close();
      shownKey = 'closed:' + location.pathname;
    });
    panel = el('div', { class: 'viq-panel viq-comment-panel' }, [el('div', { class: 'viq-title' }, [el('span', { text: title }), stop]), ...kids]);
    document.body.append(panel);
  }

  function statusLine() {
    const status = el('div', { class: 'viq-status' });
    const set = (text, tone = '') => {
      status.textContent = text;
      status.className = `viq-status ${tone ? `viq-${tone}` : ''}`;
    };
    return { status, set };
  }

  const who = (it) => [it.name, [it.title, it.company].filter(Boolean).join(' · ')].filter(Boolean).join(' — ');

  /** Countdown to the next profile after a request, then open it. */
  function countdown(set, actions, data) {
    countdownOn = true;
    if (data?.weeklyLimit && data.week >= data.weeklyLimit)
      return set(`Sent. That is ${data.week} in 7 days, your weekly limit. LinkedIn restricts accounts that send more; try again in a day or two.`, 'ok');
    if (data?.limit && data.today >= data.limit) return set(`Sent. That is ${data.today} today, your daily limit. More tomorrow.`, 'ok');
    const base = Number(data?.pauseSeconds) || 60;
    let s = base + Math.floor(Math.random() * Math.max(5, base * 0.3));
    const tick = () => set(`Sent (${data?.today ?? '?'} of ${data?.limit ?? '?'} today). Next profile in ${s} s.`, 'ok');
    const go = async () => {
      timers.forEach((t) => clearInterval(t));
      holding = true;
      set('Opening the next profile…');
      const res = await send({ type: 'liNext' });
      if (!res.ok) return set(res.error, 'error');
      if (!res.data.item) set(res.data.message || 'Nobody left right now.', 'ok');
    };
    const next = el('button', { class: 'viq-btn', text: 'Next profile now' });
    next.addEventListener('click', go);
    actions.replaceChildren(next);
    tick();
    timers.push(
      setInterval(() => {
        s -= 1;
        if (s <= 0) return go();
        tick();
      }, 1000),
    );
  }

  // ── The session's person, no profile link yet: find them ──
  function renderFind(session) {
    close();
    const it = session.item;
    shownKey = 'find:' + it.id;
    const { status, set } = statusLine();
    const yes = el('button', { class: 'viq-btn', text: 'Yes, this is the person' });
    const skip = el('button', { class: 'viq-btn viq-secondary', text: 'Not on LinkedIn' });
    const onProfile = !!hereSlug();
    yes.style.display = onProfile ? '' : 'none';
    set(onProfile ? `Is this ${it.name}${it.company ? ` of ${it.company}` : ''}?` : `Find ${it.name}${it.company ? ` of ${it.company}` : ''}${it.city ? ` (${it.city})` : ''} in the results and open their profile.`);
    yes.addEventListener('click', async () => {
      set('Saving…');
      holding = true;
      const res = await send({ type: 'liSetProfile', id: it.id, url: location.href });
      holding = false;
      if (!res.ok) return set(res.error, 'error');
      shownKey = null;
      check();
    });
    skip.addEventListener('click', async () => {
      holding = true;
      set('Skipping…');
      const res = await send({ type: 'liSkip', id: it.id });
      if (!res.ok) {
        holding = false;
        return set(res.error, 'error');
      }
      const nx = await send({ type: 'liNext' });
      if (!nx.ok) return set(nx.error, 'error');
      if (!nx.data.item) set(nx.data.message || 'Nobody left right now.', 'ok');
    });
    shell('VentaIQ LinkedIn', [el('div', { class: 'viq-muted', text: who(it) }), status, el('div', { class: 'viq-actions' }, [yes, skip])]);
    panel.dataset.onProfile = String(onProfile);
  }

  // ── The session's person on their profile: the connection note ──
  function renderNote(session) {
    close();
    const it = session.item;
    shownKey = 'session:' + it.id;
    const { status, set } = statusLine();
    const head = el('div', {
      class: 'viq-muted',
      text: `${who(it)} · ${session.today ?? 0} of ${session.limit ?? '?'} today`,
    });
    const drafts = el('div', { class: 'viq-drafts' });
    const text = el('textarea', { class: 'viq-text', rows: '5', maxlength: String(NOTE_MAX) });
    const count = el('div', { class: 'viq-muted' });
    const updCount = () => (count.textContent = `${text.value.length} / ${NOTE_MAX}`);
    text.addEventListener('input', updCount);
    const fill = el('button', { class: 'viq-btn', text: 'Put note in box' });
    const redraft = el('button', { class: 'viq-btn viq-secondary', text: 'New notes' });
    const skip = el('button', { class: 'viq-btn viq-secondary', text: 'Skip' });
    const sentBtn = el('button', { class: 'viq-btn viq-secondary', text: 'I sent it' });
    const actions = el('div', { class: 'viq-actions' }, [fill, redraft, skip]);

    const showDrafts = (list) => {
      drafts.textContent = '';
      list.forEach((d, i) => {
        const opt = el('button', { class: `viq-draft${i === 0 ? ' viq-draft-on' : ''}`, text: d });
        opt.addEventListener('click', () => {
          drafts.querySelectorAll('.viq-draft').forEach((n) => n.classList.remove('viq-draft-on'));
          opt.classList.add('viq-draft-on');
          text.value = d;
          updCount();
        });
        drafts.append(opt);
      });
      text.value = list[0] || '';
      updCount();
    };
    showDrafts(it.drafts || []);

    if (isConnected()) set('You are already connected. Press "I sent it" to count it, or Skip.', 'warn');
    else if (session.draftError) set(`${session.draftError}`, 'warn');
    else set('Press Connect on the profile (under "More" if you do not see it), then "Add a note". The note goes in the box by itself; you press Send.');

    let filled = '';
    let finishing = false;
    const pendingAtStart = hasPending();
    if (pendingAtStart) set('A request to this person is already pending. Press "I sent it" to count it, or Skip.', 'warn');

    const finishSent = async (note) => {
      if (finishing) return;
      finishing = true;
      holding = true;
      set('Saving…');
      const res = await send({ type: 'liSent', id: it.id, text: note });
      if (!res.ok) {
        finishing = false;
        holding = false;
        return set(res.error, 'error');
      }
      fill.disabled = redraft.disabled = skip.disabled = true;
      sentBtn.style.display = 'none';
      countdown(set, actions, res.data);
    };

    const putNote = (box) => {
      const t = text.value.trim();
      if (!t) return set('Write a note first.', 'warn');
      const max = Number(box.getAttribute('maxlength')) || NOTE_MAX;
      if (t.length > max) return set(`LinkedIn allows ${max} characters here; shorten the note to ${max}.`, 'warn');
      fillBox(box, t);
      filled = boxText(box) || t;
      set("Now press LinkedIn's Send button (VentaIQ never sends for you).", 'ok');
    };

    // Watch the page: the note box opening (fill it), and "Pending" appearing (sent).
    timers.push(
      setInterval(() => {
        if (finishing) return;
        const box = noteBox();
        if (box) {
          const now = boxText(box);
          if (!now && !filled && text.value.trim()) putNote(box);
          else if (now) filled = now;
        }
        if (!pendingAtStart && hasPending()) finishSent(box ? boxText(box) || filled : filled);
      }, 700),
    );

    fill.addEventListener('click', () => {
      const box = noteBox();
      if (box) return putNote(box);
      navigator.clipboard?.writeText(text.value.trim()).catch(() => undefined);
      set('Open the note box first: Connect → "Add a note". (The note is also copied: paste with Ctrl/Cmd+V.)', 'warn');
    });
    sentBtn.addEventListener('click', () => finishSent(filled || ''));
    redraft.addEventListener('click', async () => {
      set('Writing new notes…');
      redraft.disabled = true;
      const res = await send({ type: 'liRedraft', id: it.id });
      redraft.disabled = false;
      if (!res.ok) return set(res.error, 'error');
      if (res.data.draftError) return set(res.data.draftError, 'warn');
      showDrafts(res.data.item.drafts || []);
      set('New notes. Pick one; it goes in the box when you open "Add a note".');
    });
    skip.addEventListener('click', async () => {
      holding = true;
      set('Skipping…');
      const res = await send({ type: 'liSkip', id: it.id });
      if (!res.ok) {
        holding = false;
        return set(res.error, 'error');
      }
      const nx = await send({ type: 'liNext' });
      if (!nx.ok) return set(nx.error, 'error');
      if (!nx.data.item) set(nx.data.message || 'Nobody left right now.', 'ok');
    });

    shell('VentaIQ LinkedIn note', [head, drafts, text, count, status, actions, el('div', { class: 'viq-actions viq-actions-2' }, [sentBtn])]);
  }

  // ── Someone who accepted: the first message ──
  function renderMessage(item) {
    close();
    shownKey = 'msg:' + item.id;
    const { status, set } = statusLine();
    const drafts = el('div', { class: 'viq-drafts' });
    const text = el('textarea', { class: 'viq-text', rows: '6', maxlength: '1400' });
    const fill = el('button', { class: 'viq-btn', text: 'Put in message box' });
    const write = el('button', { class: 'viq-btn viq-secondary', text: 'New messages' });
    const sentBtn = el('button', { class: 'viq-btn viq-secondary', text: 'I sent it' });
    const show = (list) => {
      drafts.textContent = '';
      list.forEach((d, i) => {
        const opt = el('button', { class: `viq-draft${i === 0 ? ' viq-draft-on' : ''}`, text: d });
        opt.addEventListener('click', () => {
          drafts.querySelectorAll('.viq-draft').forEach((n) => n.classList.remove('viq-draft-on'));
          opt.classList.add('viq-draft-on');
          text.value = d;
        });
        drafts.append(opt);
      });
      text.value = list[0] || '';
    };
    const draft = async () => {
      set('Writing a first message…');
      write.disabled = true;
      const res = await send({ type: 'liDraftMessage', id: item.id });
      write.disabled = false;
      if (!res.ok) return set(res.error, 'error');
      if (res.data.draftError) return set(res.data.draftError, 'warn');
      show(res.data.item.messageDrafts || []);
      set('Press Message on the profile, then put the message in the box and press Send.');
    };
    if (item.messageDrafts?.length) {
      show(item.messageDrafts);
      set('Press Message on the profile, then put the message in the box and press Send.');
    } else draft();

    let lastSeen = '';
    let finishing = false;
    const finish = async (msg) => {
      if (finishing || !msg) return;
      finishing = true;
      set('Saving…');
      const res = await send({ type: 'liMessaged', id: item.id, text: msg });
      if (!res.ok) {
        finishing = false;
        return set(res.error, 'error');
      }
      fill.disabled = write.disabled = true;
      sentBtn.style.display = 'none';
      set('Message saved in VentaIQ. Their lead has it too.', 'ok');
      timers.forEach((t) => clearInterval(t));
    };
    timers.push(
      setInterval(() => {
        const box = messageBox();
        const now = boxText(box);
        if (now) {
          lastSeen = now;
          return;
        }
        if (lastSeen && document.body.innerText.includes(lastSeen.slice(0, 30))) finish(lastSeen);
      }, 800),
    );
    fill.addEventListener('click', () => {
      const t = text.value.trim();
      if (!t) return set('Write a message first.', 'warn');
      const box = messageBox();
      if (!box) {
        navigator.clipboard?.writeText(t).catch(() => undefined);
        return set('Press Message on the profile first. (The message is also copied: paste with Ctrl/Cmd+V.)', 'warn');
      }
      fillBox(box, t);
      lastSeen = boxText(box) || t;
      set("Now press LinkedIn's Send button (VentaIQ never sends for you).", 'ok');
    });
    write.addEventListener('click', draft);
    sentBtn.addEventListener('click', () => finish(lastSeen || text.value.trim()));
    shell('VentaIQ first message', [el('div', { class: 'viq-muted', text: who(item) }), drafts, text, status, el('div', { class: 'viq-actions' }, [fill, write]), el('div', { class: 'viq-actions viq-actions-2' }, [sentBtn])]);
  }

  // ── My Network → Connections: who accepted ──
  let lastConnScan = 0;
  async function scanConnections() {
    if (Date.now() - lastConnScan < 20000) return;
    lastConnScan = Date.now();
    const urls = [...new Set([...document.querySelectorAll('main a[href*="/in/"]')].map((a) => a.href).filter((h) => slugOf(h)))];
    if (!urls.length) return;
    const res = await send({ type: 'liAccepted', urls });
    if (res.ok && res.data.accepted > 0) {
      close();
      shownKey = 'conn';
      const { status, set } = statusLine();
      set(`${res.data.accepted} accepted your request: ${res.data.names.slice(0, 5).join(', ')}${res.data.accepted > 5 ? '…' : ''}. VentaIQ made their leads.`, 'ok');
      shell('VentaIQ LinkedIn', [status]);
    }
  }

  const lookups = new Map();
  async function check() {
    if (holding || countdownOn) return;
    if (location.pathname.startsWith('/mynetwork/invite-connect/connections')) return scanConnections();
    const res = await send({ type: 'liCurrent' });
    const s = res.ok ? res.data : null;
    const slug = hereSlug();
    if (s?.active && s.here && s.item) {
      const it = s.item;
      const itSlug = it.profileUrl ? slugOf(it.profileUrl) : null;
      if (!itSlug) {
        // Re-render when the person moves between the search results and a profile.
        if (shownKey === 'find:' + it.id && panel?.dataset.onProfile === String(!!slug)) return;
        renderFind(s);
        return;
      }
      if (slug === itSlug) {
        if (shownKey !== 'session:' + it.id) renderNote(s);
        return;
      }
      if (shownKey === 'session:' + it.id) close();
    } else if (shownKey?.startsWith('session:') || shownKey?.startsWith('find:')) close();

    // Any other profile: someone in the queue who accepted gets the first-message panel.
    if (!slug) {
      if (shownKey?.startsWith('msg:')) close();
      return;
    }
    if (shownKey === 'closed:' + location.pathname) return;
    if (!lookups.has(slug)) {
      lookups.set(slug, null);
      const r = await send({ type: 'liLookup', url: location.href });
      lookups.set(slug, r.ok ? r.data.item : null);
    }
    let item = lookups.get(slug);
    if (!item) return;
    if (item.status === 'sent' && isConnected()) {
      const r = await send({ type: 'liMarkAccepted', id: item.id });
      if (r.ok) {
        item = r.data.item;
        lookups.set(slug, item);
      }
    }
    if (item.status === 'accepted' && shownKey !== 'msg:' + item.id) renderMessage(item);
  }

  // ── People search: "Save to Prospecting" ──
  // On a LinkedIn people-search page the person is looking at, saves the people shown into a
  // Prospecting list (sites/linkedin-search.js reads them). It never clicks, scrolls or turns pages:
  // the person presses LinkedIn's Next themselves. VentaIQ allows 25 a save and 150 a day.
  const SAVE_GAP_MS = 10000;
  let saveBox = null;
  let saveText = null;
  let saveLists = null;
  let savedKeys = new Set();
  let lastSaveAt = 0;
  let saveClosedFor = null;

  async function texts() {
    if (saveText) return saveText;
    const r = await send({ type: 'liText' });
    saveText = r.ok ? r.data : {};
    return saveText;
  }
  const tx = (key, vars, fallback) => {
    let s = (saveText && saveText[`extPanel.liSave.${key}`]) || fallback;
    for (const [k, v] of Object.entries(vars || {})) s = s.split(`{${k}}`).join(String(v));
    return s;
  };

  const pageKey = (people) => people.map((p) => p.profileUrl).join('|');

  async function renderSave() {
    await texts();
    if (!saveLists) {
      const r = await send({ type: 'liSaveLists' });
      saveLists = r.ok ? r.data : { lists: [], savedToday: 0, dailyLimit: 150 };
    }
    const select = el('select', { class: 'viq-select' });
    for (const l of saveLists.lists || []) select.append(el('option', { value: l.id, text: l.name }));
    select.append(el('option', { value: '__new', text: tx('newList', {}, 'New list…') }));
    const name = el('input', { class: 'viq-text', placeholder: tx('newListName', {}, 'Name of the new list') });
    const showName = () => (name.style.display = select.value === '__new' ? '' : 'none');
    select.addEventListener('change', showName);
    showName();
    const { status, set } = statusLine();
    const todayLine = el('div', { class: 'viq-muted' });
    const showToday = (n, limit) => (todayLine.textContent = tx('today', { today: n, limit }, `Today: ${n} of ${limit}`));
    showToday(saveLists.savedToday || 0, saveLists.dailyLimit || 150);
    const save = el('button', { class: 'viq-btn' });
    const label = () => {
      const people = window.VentaiqLinkedinSearch.read(document);
      save.textContent = tx('saveN', { n: Math.min(people.length, 25) }, `Save these ${Math.min(people.length, 25)} people`);
      save.disabled = !people.length || savedKeys.has(pageKey(people));
      return people;
    };
    save.addEventListener('click', async () => {
      const people = label().slice(0, 25);
      if (!people.length) return;
      if (Date.now() - lastSaveAt < SAVE_GAP_MS) return set(tx('wait', {}, 'Take a moment on this page before saving again.'), 'warn');
      const newName = name.value.trim();
      if (select.value === '__new' && !newName) return set(tx('needName', {}, 'Give the new list a name.'), 'warn');
      save.disabled = true;
      set(tx('saving', {}, 'Saving…'));
      const r = await send({
        type: 'liSaveProspects',
        people,
        ...(select.value === '__new' ? { listName: newName } : { listId: select.value }),
      });
      lastSaveAt = Date.now();
      if (!r.ok) {
        save.disabled = false;
        return set(r.error || tx('failed', {}, 'Could not save. Try again.'), 'error');
      }
      const d = r.data;
      savedKeys.add(pageKey(people));
      showToday(d.savedToday, d.dailyLimit);
      // A new list shows in the picker from now on.
      const fresh = await send({ type: 'liSaveLists' });
      if (fresh.ok) saveLists = fresh.data;
      const line =
        d.overDailyLimit > 0
          ? tx('limit', { added: d.added, limit: d.dailyLimit }, `Saved ${d.added}. That is today's limit of ${d.dailyLimit}; save more tomorrow.`)
          : tx('saved', { added: d.added, list: d.listName, today: d.savedToday, limit: d.dailyLimit }, `Saved ${d.added} to "${d.listName}". Today: ${d.savedToday} of ${d.dailyLimit}.`);
      set(d.alreadyInList ? `${line} ${tx('already', { n: d.alreadyInList }, `${d.alreadyInList} were already in the list.`)}` : line, d.overDailyLimit > 0 ? 'warn' : 'ok');
      label();
    });
    const shut = el('button', { class: 'viq-close', title: 'Close', text: '×' });
    shut.addEventListener('click', () => {
      saveClosedFor = location.pathname + location.search;
      saveBox?.remove();
      saveBox = null;
    });
    saveBox = el('div', { class: 'viq-panel viq-li-save' }, [
      el('div', { class: 'viq-title' }, [el('span', { text: tx('title', {}, 'VentaIQ · Save to Prospecting') }), shut]),
      el('div', { class: 'viq-muted', text: tx('help', {}, 'Saves the people on this page. Press LinkedIn\'s Next yourself for more.') }),
      select,
      name,
      el('div', { class: 'viq-actions' }, [save]),
      status,
      todayLine,
    ]);
    saveBox.dataset.refresh = '1';
    saveBox._label = label;
    document.body.append(saveBox);
    label();
  }

  // ── Contact info: a connection's shared email / phone ──
  // When the person opens Contact info on a profile, the email and phone LinkedIn shows them go to
  // VentaIQ once. VentaIQ keeps them only for people it already has (prospects, the queue's leads);
  // the box below shows only when something was saved.
  const contactSent = new Set();
  async function checkContactInfo() {
    const LS = window.VentaiqLinkedinSearch;
    const slug = LS && LS.contactInfoSlug(location);
    if (!slug || contactSent.has(slug)) return;
    const found = LS.readContactInfo(document);
    if (!found.emails.length && !found.phones.length) return; // the window may still be loading
    contactSent.add(slug);
    const r = await send({ type: 'liContactInfo', url: `https://www.linkedin.com/in/${slug}/`, emails: found.emails, phones: found.phones });
    if (!r.ok || !r.data?.known || !(r.data.prospectsUpdated || r.data.leadUpdated?.length)) return;
    await texts();
    const what = [r.data.email, r.data.leadUpdated?.includes('phone') ? r.data.phone : null].filter(Boolean).join(', ');
    const box = el('div', { class: 'viq-panel viq-li-save' }, [
      el('div', { class: 'viq-title' }, [el('span', { text: tx('contactTitle', {}, 'VentaIQ') })]),
      el('div', { class: 'viq-status viq-ok', text: tx('contactSaved', { what, name: r.data.name || '' }, `Saved to VentaIQ: ${what}`) }),
    ]);
    document.body.append(box);
    setTimeout(() => box.remove(), 6000);
  }

  let rendering = false;
  async function checkSave() {
    const LS = window.VentaiqLinkedinSearch;
    if (!LS || !LS.isSearchPage(location)) {
      saveBox?.remove();
      saveBox = null;
      return;
    }
    if (saveClosedFor === location.pathname + location.search) return;
    if (saveBox) return saveBox._label();
    if (rendering) return;
    rendering = true;
    try {
      await renderSave();
    } finally {
      rendering = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'liRefresh') {
      close();
      check();
    }
    if (msg?.type === 'readProfile') sendResponse(readProfile());
    return false;
  });

  check();
  setInterval(check, 2000);
  checkSave();
  setInterval(checkSave, 1500);
  setInterval(checkContactInfo, 1500);
})();
