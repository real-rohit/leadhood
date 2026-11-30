// VentaIQ Capture — reads the people on a LinkedIn people-search page (what the person sees):
// name, headline, company, place and profile link. Reads only; it never clicks, scrolls or opens
// a page. LinkedIn changes its markup often, so it leans on the profile link and the card's text
// lines rather than on class names. Used by linkedin.js ("Save to Prospecting").
(function (root) {
  const SEARCH_PATH = /^\/search\/results\/people\/?/;

  const slugOf = (href) => {
    const m = String(href || '').match(/linkedin\.com\/in\/([^/?#]+)/i) || String(href || '').match(/^\/in\/([^/?#]+)/i);
    if (!m) return null;
    try {
      return decodeURIComponent(m[1]).toLowerCase();
    } catch {
      return null;
    }
  };

  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  /** Lines that are LinkedIn's buttons and labels, not facts about the person. */
  const NOISE = [
    /^•?\s*(1st|2nd|3rd\+?)(\s+degree connection)?$/i,
    /^(connect|message|follow|following|pending|view profile|save|more)$/i,
    /^view .+[’']s? profile$/i,
    /^status is (online|offline|reachable)/i,
    /mutual connections?$/i,
    /^\d+\s+(shared|mutual)/i,
    /followers?$/i,
    /^(premium|open to work|hiring|verified)$/i,
  ];
  const isNoise = (line) => !line || line.length > 300 || NOISE.some((re) => re.test(line));

  /** The text lines of an element: one per text node (works the same in Chrome and in tests). */
  function linesOf(el) {
    const out = [];
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (p && /^(SCRIPT|STYLE|NOSCRIPT|BUTTON)$/.test(p.tagName)) continue;
      const t = clean(n.nodeValue);
      if (t) out.push(t);
    }
    return out;
  }

  /** The card around a profile link: the nearest list item, else a block with a few text lines. */
  function cardOf(a) {
    const li = a.closest('li');
    if (li) return li;
    let n = a.parentElement;
    for (let i = 0; n && i < 8; i++, n = n.parentElement) {
      if (linesOf(n).length >= 3) return n;
    }
    return a.parentElement;
  }

  function nameOf(a) {
    const hidden = a.querySelector('span[aria-hidden="true"]');
    const raw = clean(hidden ? hidden.textContent : linesOf(a)[0] || '');
    return raw.replace(/^view\s+/i, '').replace(/[’']s?\s+profile$/i, '').trim();
  }

  /** "Current: Purchase Head at Shree Builders" → title and company. */
  function currentRole(lines) {
    const line = lines.find((l) => /^current:/i.test(l));
    if (!line) return null;
    const body = line.replace(/^current:\s*/i, '');
    const m = /^(.*?)\s+at\s+(.+)$/i.exec(body);
    return m ? { title: m[1].trim(), company: m[2].trim() } : { title: body, company: null };
  }

  /** People on the page, one per profile, in page order. */
  function read(doc) {
    const d = doc || document;
    const main = d.querySelector('main') || d.body;
    if (!main) return [];
    const seen = new Set();
    const out = [];
    for (const a of main.querySelectorAll('a[href*="/in/"]')) {
      const slug = slugOf(a.getAttribute('href') || a.href);
      if (!slug || seen.has(slug)) continue;
      const name = nameOf(a);
      if (!name) continue; // the photo link: the name link of the same person follows
      const card = cardOf(a);
      const lines = [];
      for (const l of linesOf(card)) {
        if (!l || l === name || lines.includes(l) || isNoise(l)) continue;
        if (l.startsWith(name)) continue; // "Asha Patel • 2nd"
        lines.push(l);
      }
      // "Current:" in its own bold tag: join it with the text after it.
      for (let i = lines.length - 2; i >= 0; i--) {
        if (/^(current|past):$/i.test(lines[i])) lines.splice(i, 2, `${lines[i]} ${lines[i + 1]}`);
      }
      const current = currentRole(lines);
      const rest = lines.filter((l) => !/^(current|past|summary|skills):/i.test(l));
      seen.add(slug);
      out.push({
        name,
        headline: rest[0] || null,
        location: rest[1] || null,
        ...(current ? { title: current.title, company: current.company } : {}),
        profileUrl: `https://www.linkedin.com/in/${slug}/`,
      });
    }
    // "LinkedIn Member" cards hide the person: VentaIQ skips them too.
    return out.filter((p) => !/^linkedin member$/i.test(p.name));
  }

  const isSearchPage = (loc) => SEARCH_PATH.test((loc || root.location || {}).pathname || '');

  // ── Contact info (a connection's email / phone, opened by the person) ──
  const CONTACT_PATH = /^\/in\/([^/]+)\/overlay\/contact-info\/?/;
  const PHONE = /^\+?[\d][\d\s().-]{8,}\d$/;

  /** The profile whose Contact info window is open, or null. */
  function contactInfoSlug(loc) {
    const m = CONTACT_PATH.exec(((loc || root.location || {}).pathname) || '');
    return m ? slugOf(`/in/${m[1]}`) : null;
  }

  /**
   * Emails (mailto links) and phone numbers in the open Contact info window. LinkedIn shows these
   * only to the person's connections, and only what the person chose to share.
   */
  function readContactInfo(doc) {
    const d = doc || document;
    const box = d.querySelector('[role="dialog"]') || d.querySelector('main') || d.body;
    if (!box) return { emails: [], phones: [] };
    const emails = [];
    for (const a of box.querySelectorAll('a[href^="mailto:"]')) {
      const e = clean(decodeURIComponent((a.getAttribute('href') || '').slice(7).split('?')[0])).toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) && !emails.includes(e)) emails.push(e);
    }
    const phones = [];
    for (const line of linesOf(box)) {
      if (PHONE.test(line) && line.replace(/\D/g, '').length >= 10 && !phones.includes(line)) phones.push(line);
    }
    return { emails: emails.slice(0, 5), phones: phones.slice(0, 3) };
  }

  root.VentaiqLinkedinSearch = { read, isSearchPage, slugOf, contactInfoSlug, readContactInfo };
})(typeof window !== 'undefined' ? window : globalThis);
