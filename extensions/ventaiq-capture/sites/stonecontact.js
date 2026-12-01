// StoneContact reader: turns a product page into { vendor, offering } for VentaIQ.
// Each site gets one file like this; content.js only talks to the object it sets.

(() => {
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

  function supplierCard(doc) {
    return doc.querySelector('.product-supplier-card, .product-supplier-detail');
  }

  function parsePrice(doc) {
    const table = doc.querySelector('.product-commercial__prices table');
    if (!table) return {};
    const heads = [...table.querySelectorAll('thead th')].map((th) => text(th).toLowerCase());
    const row = table.querySelector('tbody tr');
    if (!row) return {};
    const cells = [...row.querySelectorAll('td')].map(text);
    const at = (re) => {
      const i = heads.findIndex((h) => re.test(h));
      return i >= 0 ? cells[i] || '' : '';
    };
    const price = at(/price/);
    return {
      price: price ? `FOB ${price.replace(/\s*-\s*/g, ' - ').replace(/\s*\/\s*/g, ' / ')}` : '',
      grade: at(/grade/),
      sizes: at(/size/),
    };
  }

  function parseProduct(doc, url) {
    const card = supplierCard(doc);
    if (!card) return null;
    const company = text(card.querySelector('.product-supplier-identity__info strong'));
    if (!company) return null;
    const country = text(card.querySelector('.product-supplier-identity__info p'));
    const extra = [...card.querySelectorAll('.product-supplier-extra')];
    const extraValue = (label) => {
      const p = extra.find((e) => text(e).toLowerCase().startsWith(label));
      return p ? text(p.querySelector('strong')) : '';
    };
    const contact = card.querySelector('.product-supplier-contact');
    const contactText = text(contact);
    const telMatch = contactText.match(/Tel:\s*([+\d][\d\s\-()]{6,})/i);
    const addressEl = card.querySelector('.product-supplier-address');
    const address = addressEl ? text(addressEl).replace(/^Adr:\s*/i, '') : '';
    const profileUrl = card.querySelector('.product-supplier-identity__info a')?.href || '';
    const name = text(doc.querySelector('.product-detail-summary h1, h1'));
    const minOrder = text(doc.querySelector('.product-commercial__minimum strong'));
    const p = parsePrice(doc);

    return {
      vendor: {
        company,
        country,
        contactName: text(contact?.querySelector('strong')),
        title: text(contact?.querySelector('.product-supplier-contact__title')),
        phone: telMatch ? telMatch[1].trim() : '',
        address,
        established: extraValue('established'),
        mainProducts: extraValue('main product'),
        profileUrl,
      },
      offering: name
        ? { name, price: p.price || '', minOrder, grade: p.grade || '', sizes: p.sizes || '', url }
        : null,
    };
  }

  /** Product page links on a list / search / category page, in page order, without duplicates. */
  function listProductLinks(doc) {
    const seen = new Set();
    const out = [];
    for (const a of doc.querySelectorAll('a[href*="/products-"]')) {
      const href = a.href.split('#')[0].split('?')[0];
      if (!/\/products-\d+\//.test(href) || seen.has(href)) continue;
      // Skip the "related products" strip on a product page.
      if (a.closest('.product-detail-page')) continue;
      seen.add(href);
      out.push(href);
    }
    return out;
  }

  /** Cloudflare / bot check instead of the real page: stop and let the person handle it. */
  function isChallenge(html) {
    return /Just a moment\.\.\.|cf-challenge|challenge-platform|cf_chl_/i.test(html.slice(0, 20000));
  }

  window.VentaiqSite = {
    name: 'StoneContact',
    isProductPage: (doc) => !!supplierCard(doc),
    parseProduct,
    listProductLinks,
    isChallenge,
    supplierCard,
  };
})();
