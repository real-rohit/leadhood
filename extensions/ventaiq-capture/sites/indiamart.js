// IndiaMART BuyLeads reader (seller.indiamart.com/bltxn): turns each BuyLead card into the shape
// VentaIQ's evaluate_buyleads tool takes. No offer id is on the page, so the key is a hash of the
// card's lasting text (not "3 hrs ago", which changes).

(() => {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  /** Text of an element without its tooltip children. */
  function ownText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[class*="tltp"]').forEach((t) => t.remove());
    return text(clone).replace(/,\s*$/, '');
  }

  function hash(s) {
    // FNV-1a 32-bit, twice with different seeds → 16 hex chars.
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193 ^ 0x5bd1e995;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  function cards(doc = document) {
    return [...doc.querySelectorAll('div[id^="BLCard"]')].filter((c) => c.querySelector('button.BuyLdC_btn'));
  }

  function parseCard(card) {
    const title = text(card.querySelector('.BuyLdC_brd > span, .BuyLdC_brd span.SLC_f18'));
    if (!title) return null;
    const place = [...card.querySelectorAll('.BuyLdC_time_loc strong.BuyLdC_tltpw')].map(ownText).filter(Boolean);
    const postedAgo = text(card.querySelector('.BuyLdC_time_loc .MrLdsB_m1 strong, .BuyLdC_time_loc .MrLdsB_m0 strong'));
    const category = text(card.querySelector('.BuyLdC_Mcat span[title]'));

    const details = {};
    for (const li of card.querySelectorAll('li.BuyLdC_isqdet')) {
      const label = text(li.querySelector('span.SLC_c0'));
      const value = text(li.querySelector('strong')) || text(li).replace(label, '').replace(/^\s*:\s*/, '');
      if (label && value) details[label.slice(0, 60)] = value.slice(0, 300);
    }

    let memberSince = '';
    let gstVerified = false;
    let buys = '';
    let engagement = '';
    for (const li of card.querySelectorAll('li.BuyLdC_isqByrDtls')) {
      const label = text(li.querySelector('span.SLC_c0'));
      if (/buyer details/i.test(label)) {
        for (const pill of li.querySelectorAll('.BuyLdC_byrPill')) {
          const p = text(pill);
          if (/member since/i.test(p)) memberSince = p;
          if (/gst verified/i.test(p)) gstVerified = true;
        }
      } else if (/^buys/i.test(label)) {
        buys = text(li.querySelector('span.SLC_fwb'));
      } else if (/engagement/i.test(label)) {
        engagement = text(li).replace(/^engagement\s*:\s*/i, '');
      }
    }
    const available = [...new Set([...card.querySelectorAll('p.tooltip_vfr')].map(text).filter(Boolean))].map((a) =>
      a.replace(/\s*available$/i, ''),
    );
    const catalogView = /might just be a catalog view/i.test(card.textContent || '');

    // Not the category line: IndiaMART shows a different one for the same lead on different tabs.
    const lasting = [title, place.join(','), JSON.stringify(details), memberSince, buys].join('|');
    return {
      key: `im:${hash(lasting)}`,
      title,
      category: category || undefined,
      city: place[0] || undefined,
      state: place[1] || undefined,
      postedAgo: postedAgo || undefined,
      details,
      memberSince: memberSince || undefined,
      gstVerified,
      buys: buys || undefined,
      engagement: engagement || undefined,
      catalogView,
      available,
    };
  }

  function buyButton(card) {
    return card.querySelector('button.BuyLdC_btn');
  }

  /** What IndiaMART says when it cannot sell the lead (no credits, plan ended…). */
  const FAIL_RE = /insufficient|no (more )?credits?|credits? (are )?(exhausted|over|finished)|buy more credits|recharge|upgrade (your )?(plan|package)|limit (reached|exceeded)|not allowed|try again later|something went wrong/i;
  /** Signs the lead was bought: contact details or Lead Manager. */
  const OK_RE = /contact details|mobile\s*(no|number)?\s*:?\s*\+?\d|call buyer|send (a )?message|reply now|view (contact|details)|already (contacted|purchased)|purchased|send reply|call now/i;
  const CONFIRM_RE = /^(yes|confirm|proceed|continue|ok|contact buyer)$/i;

  window.VentaiqIndiaMart = { cards, parseCard, buyButton, FAIL_RE, OK_RE, CONFIRM_RE };
})();
