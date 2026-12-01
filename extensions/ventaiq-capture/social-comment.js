// VentaIQ Capture — comment queue panel on Instagram and Facebook.
// Shows the AI's comment for the post VentaIQ opened, puts it in the comment box when the person
// asks, and notices when the person has posted it with the site's own Post button. It never
// presses Post or Enter itself: Instagram and Facebook block accounts that comment automatically.
(() => {
  if (window.__viqCommentPanel) return;
  window.__viqCommentPanel = true;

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

  const IS_IG = /(^|\.)instagram\.com$/.test(location.hostname);
  const igCode = (href) => (String(href).match(/instagram\.com\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})/) || [])[1] || null;

  // Pause after a posted comment before the next post opens (people do not comment every 5 s).
  const PAUSE_MIN = 20;
  const PAUSE_MAX = 40;

  let panel = null;
  let shownFor = null; // item id the panel is showing
  let shownAtPath = null; // the page path when the panel appeared (Facebook links redirect)
  let watchTimer = null;
  let countdownTimer = null;
  // Saving or opening the next post: keep the panel while the session has no post for a moment.
  let holding = false;

  /** The posted comment shows on the page (outside this panel, whose drafts hold the same text). */
  function pageHas(snippet) {
    const needle = snippet.slice(0, 25);
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (panel && panel.contains(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    let n;
    while ((n = w.nextNode())) if (n.nodeValue && n.nodeValue.includes(needle)) return true;
    return false;
  }

  const visible = (n) => {
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  /** The comment box on the page: Instagram's textarea, or a contenteditable "comment" textbox. */
  function findBox() {
    const sel = IS_IG
      ? ['textarea[aria-label*="comment" i]', 'form textarea', 'div[contenteditable="true"][role="textbox"]']
      : ['div[contenteditable="true"][role="textbox"][aria-label*="comment" i]', 'div[contenteditable="true"][role="textbox"]'];
    for (const s of sel) {
      const found = [...document.querySelectorAll(s)].filter(visible);
      if (found.length) return found[0];
    }
    return null;
  }

  const boxText = (box) => (box ? (box.tagName === 'TEXTAREA' ? box.value : box.innerText || '') : '').trim();

  /** Put text in the box the way typing would, so the site's own Post button turns on. */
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

  /** The post's author and caption, best effort (helps the queue and the one-comment-per-account rule). */
  function readPost() {
    let author = null;
    if (IS_IG) {
      const fromUrl = location.pathname.match(/^\/([A-Za-z0-9._]+)\/(?:p|reel)\//);
      author = fromUrl?.[1] || null;
      if (!author) {
        const a = document.querySelector('article header a[href^="/"], main header a[href^="/"]');
        const m = a?.getAttribute('href')?.match(/^\/([A-Za-z0-9._]+)\/?$/);
        author = m?.[1] || null;
      }
    }
    const caption = document.querySelector('meta[property="og:description"]')?.getAttribute('content') || null;
    return { author, caption: caption ? caption.slice(0, 3000) : null };
  }

  function close() {
    clearInterval(watchTimer);
    clearInterval(countdownTimer);
    countdownTimer = null;
    holding = false;
    panel?.remove();
    panel = null;
    shownFor = null;
  }

  function samePost(item) {
    if (!item) return false;
    if (item.platform === 'instagram') return IS_IG && igCode(location.href) === igCode(item.permalink);
    // Facebook: the tab VentaIQ opened, as long as the person stays on the page it landed on.
    return !IS_IG && (shownAtPath === null || shownAtPath === location.pathname + location.search);
  }

  function render(session) {
    const item = session.item;
    close();
    shownFor = item.id;
    shownAtPath = item.platform === 'facebook' ? location.pathname + location.search : null;

    const status = el('div', { class: 'viq-status' });
    const setStatus = (text, tone = '') => {
      status.textContent = text;
      status.className = `viq-status ${tone ? `viq-${tone}` : ''}`;
    };
    const head = el('div', { class: 'viq-muted', text: `${item.author ? `@${item.author} · ` : ''}${session.today ?? 0} of ${session.limit ?? '?'} comments today` });
    const drafts = el('div', { class: 'viq-drafts' });
    const text = el('textarea', { class: 'viq-text', rows: '4', maxlength: '1000' });
    const fill = el('button', { class: 'viq-btn', text: 'Put in comment box' });
    const redraft = el('button', { class: 'viq-btn viq-secondary', text: 'New drafts' });
    const skip = el('button', { class: 'viq-btn viq-secondary', text: 'Skip' });
    const posted = el('button', { class: 'viq-btn viq-secondary', text: 'I posted it' });
    posted.style.display = 'none';
    const stop = el('button', { class: 'viq-close', title: 'Stop commenting', text: '×' });

    const showDrafts = (list) => {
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
    showDrafts(item.drafts || []);
    if (session.draftError) setStatus(`${session.draftError} Write your own comment, or skip.`, 'warn');
    else setStatus('Pick a comment, change it if you like, then put it in the comment box.');

    let lastSeen = '';
    let finishing = false;
    const finishPosted = async (finalText) => {
      if (finishing) return;
      finishing = true;
      holding = true;
      clearInterval(watchTimer);
      setStatus('Saving…');
      const res = await send({ type: 'commentPosted', id: item.id, text: finalText, author: readPost().author });
      if (!res.ok) {
        finishing = false;
        holding = false;
        return setStatus(res.error, 'error');
      }
      countdown(res.data);
    };

    const watch = () => {
      clearInterval(watchTimer);
      let emptySince = 0;
      watchTimer = setInterval(() => {
        const box = findBox();
        const now = boxText(box);
        if (now) {
          lastSeen = now;
          emptySince = 0;
          return;
        }
        if (!lastSeen) return;
        // The box emptied after holding our text: the person pressed Post (or cleared it).
        if (!emptySince) emptySince = Date.now();
        const snippet = lastSeen.slice(0, 40);
        if (pageHas(snippet)) return finishPosted(lastSeen);
        if (Date.now() - emptySince > 6000) {
          clearInterval(watchTimer);
          setStatus('The comment box is empty. If the comment went up, press "I posted it".', 'warn');
        }
      }, 700);
    };

    const countdown = (data) => {
      const left = data?.limit && data?.today >= data.limit;
      fill.disabled = redraft.disabled = skip.disabled = true;
      posted.style.display = 'none';
      if (left) return setStatus(`Posted. That is ${data.today} today, your daily limit. Well done; more tomorrow.`, 'ok');
      let s = PAUSE_MIN + Math.floor(Math.random() * (PAUSE_MAX - PAUSE_MIN + 1));
      const next = el('button', { class: 'viq-btn', text: 'Next post now' });
      const tick = () => setStatus(`Posted (${data?.today ?? '?'} of ${data?.limit ?? '?'} today). Next post in ${s} s.`, 'ok');
      tick();
      const go = async () => {
        clearInterval(countdownTimer);
        countdownTimer = null;
        holding = true;
        setStatus('Opening the next post…');
        const res = await send({ type: 'commentNext' });
        if (!res.ok) return setStatus(res.error, 'error');
        if (!res.data.item) setStatus(res.data.message || 'Nothing left to comment on right now.', 'ok');
      };
      next.addEventListener('click', go);
      panel.querySelector('.viq-actions').replaceChildren(next);
      countdownTimer = setInterval(() => {
        s -= 1;
        if (s <= 0) return go();
        tick();
      }, 1000);
    };

    fill.addEventListener('click', () => {
      const t = text.value.trim();
      if (!t) return setStatus('Write a comment first.', 'warn');
      const box = findBox();
      if (!box) {
        navigator.clipboard?.writeText(t).catch(() => undefined);
        return setStatus('Could not find the comment box. Click the comment box on the post, then press again (the comment is also copied: paste with Ctrl/Cmd+V).', 'warn');
      }
      fillBox(box, t);
      lastSeen = boxText(box) || t;
      posted.style.display = '';
      setStatus(`Now press ${IS_IG ? "Instagram's" : "Facebook's"} own Post button (VentaIQ never posts for you).`, 'ok');
      watch();
    });
    posted.addEventListener('click', () => finishPosted(lastSeen || text.value.trim()));
    redraft.addEventListener('click', async () => {
      setStatus('Writing new drafts…');
      redraft.disabled = true;
      const res = await send({ type: 'commentRedraft', id: item.id });
      redraft.disabled = false;
      if (!res.ok) return setStatus(res.error, 'error');
      if (res.data.draftError) return setStatus(res.data.draftError, 'warn');
      showDrafts(res.data.item.drafts || []);
      setStatus('New drafts. Pick one, then put it in the comment box.');
    });
    skip.addEventListener('click', async () => {
      setStatus('Skipping…');
      holding = true;
      const res = await send({ type: 'commentSkip', id: item.id, author: readPost().author });
      if (!res.ok) {
        holding = false;
        return setStatus(res.error, 'error');
      }
      const nx = await send({ type: 'commentNext' });
      if (!nx.ok) return setStatus(nx.error, 'error');
      if (!nx.data.item) setStatus(nx.data.message || 'Nothing left to comment on right now.', 'ok');
    });
    stop.addEventListener('click', async () => {
      await send({ type: 'commentStop' });
      close();
    });

    panel = el('div', { class: 'viq-panel viq-comment-panel' }, [
      el('div', { class: 'viq-title' }, [el('span', { text: 'VentaIQ comment' }), stop]),
      head,
      drafts,
      text,
      status,
      el('div', { class: 'viq-actions' }, [fill, redraft, skip]),
      el('div', { class: 'viq-actions viq-actions-2' }, [posted]),
    ]);
    document.body.append(panel);
  }

  async function check() {
    const res = await send({ type: 'commentCurrent' });
    const s = res.ok ? res.data : null;
    if (!s?.active || !s.here || !s.item) {
      if (panel && !countdownTimer && !holding) close();
      return;
    }
    if (shownFor === s.item.id) {
      // The person browsed away inside the site (Instagram and Facebook change pages without reloading).
      if (!samePost(s.item) && !countdownTimer && !holding) close();
      return;
    }
    if (s.item.platform === 'instagram' && !samePost(s.item)) return;
    render(s);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'commentRefresh') {
      shownFor = null;
      check();
    }
    if (msg?.type === 'readPost') sendResponse({ url: location.href, ...readPost() });
    return false;
  });

  check();
  setInterval(check, 2000);
})();
