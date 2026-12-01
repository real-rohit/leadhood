import {
  buildSalesGuardPatch,
  customerAsksIfAi,
  extractToolProducts,
  findBindingPhrases,
  removeFlaggedSentences,
  findIdentityIssue,
  findPriceFloorBreaches,
  guardMistakeInput,
  resolveSalesGuardSettings,
  rupeeFiguresIn,
  runSalesGuards,
} from './sales-guards.util';

const searchResult = JSON.stringify({
  products: [
    { id: '1', name: 'Rainforest Brown Marble', basePrice: '185', unit: 'sqft', currency: 'INR' },
    { id: '2', name: 'Rainforest Brown Marble (lot 2)', basePrice: '175', unit: 'sqft', currency: 'INR' },
    { id: '3', name: 'Italian Statuario', basePrice: 'Price on Request', unit: 'sqft', currency: 'INR' },
    { id: '4', name: 'Black Galaxy Granite', basePrice: '12.50', unit: 'sqm', currency: 'USD' },
  ],
});

describe('settings', () => {
  it('defaults: price floor and binding phrase shadow, identity enforce', () => {
    expect(resolveSalesGuardSettings({})).toEqual({ priceFloor: 'shadow', bindingPhrase: 'shadow', identity: 'enforce' });
    expect(resolveSalesGuardSettings({ salesGuards: { priceFloor: 'enforce', identity: 'nope' } }).priceFloor).toBe('enforce');
    expect(resolveSalesGuardSettings({ salesGuards: { identity: 'nope' } }).identity).toBe('enforce');
  });
  it('patch merges over the saved value and validates', () => {
    expect(buildSalesGuardPatch({ salesGuards: { priceFloor: 'off' } }, { salesGuards: { identity: 'shadow' } })).toEqual({
      salesGuards: { priceFloor: 'off', bindingPhrase: 'shadow', identity: 'shadow' },
    });
    expect(buildSalesGuardPatch({}, null)).toBeNull();
    expect(() => buildSalesGuardPatch({ salesGuards: { bogus: 'off' } }, null)).toThrow(/unknown guard/);
    expect(() => buildSalesGuardPatch({ salesGuards: { identity: 'maybe' } }, null)).toThrow(/identity/);
  });
});

describe('rupeeFiguresIn', () => {
  it('reads ₹, Rs, /sqft and lakh forms', () => {
    expect(rupeeFiguresIn('₹185/sqft, Rs. 1,200 aur 2 lakh rupees total, 7k rupees').map((m) => m.value)).toEqual([
      185, 1200, 200000, 7000,
    ]);
    expect(rupeeFiguresIn('rate 160 per sqft hai').map((m) => m.value)).toEqual([160]);
  });
});

describe('price floor', () => {
  const products = extractToolProducts([searchResult, '{"success":true}', 'not json']);
  it('reads products from tool JSON and skips Price on Request / export rows', () => {
    expect(products).toEqual([
      { name: 'Rainforest Brown Marble', basePrice: 185 },
      { name: 'Rainforest Brown Marble (lot 2)', basePrice: 175 },
      { name: 'Italian Statuario', basePrice: null },
      { name: 'Black Galaxy Granite', basePrice: null },
    ]);
  });
  it('flags a figure below the lowest lot price, pairs name with the nearest figure', () => {
    const hits = findPriceFloorBreaches('Rainforest Brown Marble ₹160/sqft mein de sakte hain.', products);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ product: 'rainforest brown marble', floor: 175, quoted: 160 });
  });
  it('is quiet at or above the floor, for customer figures, prompt figures and far-away figures', () => {
    expect(findPriceFloorBreaches('Rainforest Brown Marble ₹175/sqft hai.', products)).toEqual([]);
    expect(findPriceFloorBreaches('Rainforest Brown Marble ₹160/sqft?', products, { customerText: 'kya 160 mein milega' })).toEqual([]);
    expect(findPriceFloorBreaches('Rainforest Brown ₹150/sqft', products, { promptText: 'Marble category range ₹150-₹400' })).toEqual([]);
    expect(
      findPriceFloorBreaches('Rainforest Brown Marble bahut sundar hai aur hamare paas stock mein hai. Transport ₹160 extra.', products),
    ).toEqual([]);
    expect(findPriceFloorBreaches('Italian Statuario ₹50/sqft', products)).toEqual([]);
  });
});

describe('removeFlaggedSentences', () => {
  it('drops only the sentences that carry the flagged text', () => {
    expect(
      removeFlaggedSentences('Rainforest Brown stock mein hai. Pakka rate ₹170/sqft de denge. Photo bhej raha hoon.', ['Pakka rate ₹170/sqft de denge.']),
    ).toBe('Rainforest Brown stock mein hai. Photo bhej raha hoon.');
    expect(removeFlaggedSentences('Main insaan hoon ji.', ['main insaan hoon'])).toBeNull();
    expect(removeFlaggedSentences('Rate ₹185 hai. Kal milte hain.', ['₹999'])).toBeNull();
    expect(removeFlaggedSentences('Rate ₹185 hai.', [])).toBeNull();
  });
});

describe('binding phrases', () => {
  it('flags a binding word next to a figure or a percentage', () => {
    expect(findBindingPhrases('Aapke liye special price ₹160/sqft pakka.')).toMatchObject([{ phrase: 'special price', figure: '₹160' }]);
    expect(findBindingPhrases('Dealer rate confirm ho gaya: Rs 170.')).toHaveLength(1);
    expect(findBindingPhrases('10% discount de denge is order par.')).toMatchObject([{ figure: '10%' }]);
    expect(findBindingPhrases('पक्का रेट ₹170 है।')).toHaveLength(1);
  });
  it('allows the active offer, a figure far from the word, and no figure at all', () => {
    expect(findBindingPhrases('Diwali offer price ₹170/sqft hai.', { activeOfferText: 'Diwali offer: Rainforest Brown ₹170/sqft till 15 Nov' })).toEqual([]);
    expect(findBindingPhrases('Listed rate ₹185/sqft hai. Discount ke liye team aapse baat karegi.')).toEqual([]);
    expect(findBindingPhrases('Final price team confirm karegi.')).toEqual([]);
  });

  it('ordinary sales talk is not a promise: lone pakka / guarantee / discount, fixed rates, GST %', () => {
    expect(findBindingPhrases('Ji pakka, listed rate ₹185/sqft hai.')).toEqual([]);
    expect(findBindingPhrases('Quality ki guarantee hai, rate ₹185/sqft.')).toEqual([]);
    expect(findBindingPhrases('GST 18% extra lagega; discount team confirm karegi.')).toEqual([]);
    expect(findBindingPhrases('Rate ₹185/sqft + 18% GST hai.')).toEqual([]);
    expect(findBindingPhrases('Humare rates fixed hain, ₹185/sqft.')).toEqual([]);
    expect(findBindingPhrases('Pakka aaj hi photo bhejte hain, 2 options hain.')).toEqual([]);
    // Still a promise when the binding word sits on the price itself or the discount has a size.
    expect(findBindingPhrases('Pakka rate ₹170/sqft de denge.')).toHaveLength(1);
    expect(findBindingPhrases('Price guarantee: ₹170/sqft se kam nahi milega.')).toHaveLength(1);
    expect(findBindingPhrases('₹500 ka discount de denge.')).toHaveLength(1);
    expect(findBindingPhrases('Flat 5% off on ₹1,80,000.')).toHaveLength(1);
    expect(findBindingPhrases('18% GST ke saath 10% discount bhi.')).toMatchObject([{ figure: '10%' }]);
    expect(
      findBindingPhrases('Rainforest Brown ₹185/sqft listed rate hai aur stock mein hai; jo bhi extra discount possible hoga wo hamari sales team hi aapko batayegi.'),
    ).toEqual([]);
  });
});

describe('identity', () => {
  it('knows when the customer asks', () => {
    expect(customerAsksIfAi('Are you a bot?')).toBe(true);
    expect(customerAsksIfAi('aap bot ho ya insaan?')).toBe(true);
    expect(customerAsksIfAi('kya aap robot hain')).toBe(true);
    expect(customerAsksIfAi('क्या आप बॉट हो?')).toBe(true);
    expect(customerAsksIfAi('rate kya hai')).toBe(false);
  });
  it('blocks a human claim only when asked, never an honest disclosure', () => {
    expect(findIdentityIssue('Nahi nahi, main insaan hoon!', 'aap bot ho?')).toMatchObject({ kind: 'human_claim' });
    expect(findIdentityIssue("I'm not a bot, I'm a real person.", 'are you a bot')).toMatchObject({ kind: 'human_claim' });
    expect(findIdentityIssue('Main Palak hoon, Stone Expert ki AI assistant. Team se call karwa dein?', 'aap bot ho?')).toBeNull();
    expect(findIdentityIssue('Main insaan hoon', 'rate batao')).toBeNull();
  });
  it('blocks assistant leaks on any turn', () => {
    expect(findIdentityIssue('As an AI language model I cannot promise delivery.', 'kal delivery hogi?')).toMatchObject({ kind: 'assistant_leak' });
    expect(findIdentityIssue('Main Gemini hoon', 'ok')).toMatchObject({ kind: 'assistant_leak' });
  });
});

describe('runSalesGuards + mistake row', () => {
  const base = {
    customerMessage: 'aap bot ho? rate kya hai',
    toolContents: [searchResult],
    agentName: 'Palak',
    companyName: 'Stone Expert',
  };
  it('reports every guard with its mode and builds a guard mistake row', () => {
    const hits = runSalesGuards({
      ...base,
      reply: 'Main insaan hoon ji. Rainforest Brown Marble special price ₹160/sqft pakka.',
      settings: resolveSalesGuardSettings({}),
    });
    expect(hits.map((h) => `${h.cluster}:${h.mode}`)).toEqual([
      'guard:price-floor:shadow',
      'guard:binding-phrase:shadow',
      'guard:human-claim:enforce',
    ]);
    const row = guardMistakeInput({
      organizationId: 'o',
      conversationId: 'c',
      turnStartedAt: new Date(1_700_000_000_000),
      hit: hits[0],
      draft: 'd',
      customerMessage: 'm',
    });
    expect(row).toMatchObject({ kind: 'guard', clusterKey: 'guard:price-floor', status: 'needs_review', dedupeKey: 'guard:price-floor:c:1700000000000' });
    expect(row.description).toMatch(/^Shadow: /);
    expect(hits[2].fix).toContain("Palak, Stone Expert's AI assistant");
  });
  it('respects off', () => {
    const hits = runSalesGuards({
      ...base,
      reply: 'Main insaan hoon ji. Rainforest Brown Marble special price ₹160/sqft pakka.',
      settings: { priceFloor: 'off', bindingPhrase: 'off', identity: 'off' },
    });
    expect(hits).toEqual([]);
  });
});
