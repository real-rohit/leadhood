import {
  findIntroducedNumbers,
  correctionAddressesVerdict,
  findUngroundedMoneyFigures,
} from './validate-correction-guard.util.js';

describe('findIntroducedNumbers', () => {
  it('flags a price the correction invented (§10aa Patagonia ₹650 case)', () => {
    const draft =
      'Hello! I would love to share our premium Patagonia stocks and rates with you. May I know your name first so I can assist you better?';
    const customer = 'Hello there  Can you share with me the Patagonia stocks withe there respective rates.';
    const corrected =
      'We have premium Patagonia marble available at ₹650 per sqft. May I know your name so I can share the exact details and photos with you?';
    expect(findIntroducedNumbers(corrected, [draft, customer])).toEqual(['650']);
  });

  it('allows numbers already in the draft or the customer message, ignoring comma formatting', () => {
    expect(
      findIntroducedNumbers('Rajesh ji, 2,000 sqft ke liye ₹265 wala best rahega.', [
        'Rajesh ji, ₹265 wala best rahega.',
        'mujhe 2000 sqft chahiye',
      ]),
    ).toEqual([]);
  });

  it('ignores single digits so rephrasing like "1 question" never trips it', () => {
    expect(findIntroducedNumbers('Just 1 quick question, Durgesh.', ['Durgesh, a quick question.'])).toEqual([]);
  });

  it('flags an invented phone number', () => {
    expect(findIntroducedNumbers('Call us on 917339822033.', ['Our team will call you.'])).toEqual(['917339822033']);
  });

  it('returns nothing for a text-only correction', () => {
    expect(findIntroducedNumbers('Durgesh, could you share a photo?', ['Could you share a photo?'])).toEqual([]);
  });
});

describe('correctionAddressesVerdict (§10an)', () => {
  const draft = 'Durgesh, could you please share the name or a photo of the stone? Also which city?';
  it('rejects a correction identical to the blocked draft (ignoring case/spacing/quotes)', () => {
    expect(correctionAddressesVerdict({ evidence: '' }, draft, '  durgesh, could you please share the name or a photo of the stone?  Also which city? ')).toBe(false);
  });
  it('rejects a correction that still contains the cited offending text', () => {
    expect(correctionAddressesVerdict({ evidence: 'Also which city?' }, draft, 'Durgesh, share a photo please. Also which city?')).toBe(false);
  });
  it('accepts a correction that removed the cited text', () => {
    expect(correctionAddressesVerdict({ evidence: 'Also which city?' }, draft, 'Durgesh, could you please share a photo of the stone?')).toBe(true);
  });
  it('accepts a changed correction when the verdict cited nothing', () => {
    expect(correctionAddressesVerdict(null, draft, 'Durgesh ji, stone ki photo bhej dijiye.')).toBe(true);
  });
});

describe('findUngroundedMoneyFigures (§10ao)', () => {
  // Real rate table from the org's TRANSPORT_COST_INQUIRY playbook (rates written as ₹Nk).
  const prompt =
    '[OBJECTION PLAYBOOK] Tons = (sqft × 4) ÷ 1000. 5-10 tons requires a Mini truck. Jaipur: ₹4k / ₹7k / ₹12k / ₹22k. Mumbai: ₹18k / ₹32k / ₹55k / ₹1L. Hyderabad: ₹20k / ₹36k / ₹62k / ₹1.3L. [ACTIVE OFFER] Lasa White ₹455 per sqft, best ₹450.';
  const tools = JSON.stringify([{ role: 'tool', content: '{"items":[{"name":"Azul white","basePrice":"181.00"},{"name":"Statuario","basePrice":"345.00"}]}' }]);
  const conversation = 'Jaipur tak 2000 sqft ka transport kitna lagega?';
  const src = { prompt, tools, conversation };

  it('passes the real, correct Jaipur mini-truck rate ₹7,000 (source says "₹7k")', () => {
    const reply = '2000 sqft ka approx 8 ton material banega, mini truck suitable rahega aur transport cost approx ₹7,000 lagegi.';
    expect(findUngroundedMoneyFigures(reply, src)).toEqual([]);
  });

  it('flags the real wrong "₹28,000" live reply (no source, not price × quantity)', () => {
    const reply = 'Jaipur tak transport ka kharcha approx ₹28,000 lagega, final freight dispatch ke time confirm hoga.';
    expect(findUngroundedMoneyFigures(reply, src)).toEqual(['₹28,000']);
  });

  it('expands lakh shorthand in replies and sources (₹1.3L = ₹1,30,000)', () => {
    expect(findUngroundedMoneyFigures('Hyderabad trailer approx ₹1,30,000 ya ₹1.3L.', src)).toEqual([]);
  });

  it('passes prices from the offer or search results in any currency style', () => {
    const reply = 'Lasa White ₹455/sqft hai (best Rs. 450), Azul white INR 181 aur Statuario 345/- per sqft.';
    expect(findUngroundedMoneyFigures(reply, src)).toEqual([]);
  });

  it('passes a total that is a data price × a conversation quantity (Indian grouping)', () => {
    expect(findUngroundedMoneyFigures('2000 sqft Statuario ka total ₹6,90,000 banega.', src)).toEqual([]);
  });

  it('ignores plain numbers without a currency marker', () => {
    expect(findUngroundedMoneyFigures('Size 114 x 45, 16 mm, 8 ton, 2000 sqft.', src)).toEqual([]);
  });

  it('flags several invented figures', () => {
    expect(findUngroundedMoneyFigures('Loading ₹1,500 aur unloading Rs 900 extra.', src)).toEqual(['₹1,500', 'Rs 900']);
  });

  it('export buyer: USD figures must be grounded too (data price, or price × quantity)', () => {
    const exportSrc = {
      prompt: '',
      tools: JSON.stringify([{ role: 'tool', content: '{"products":[{"name":"Statuario","basePrice":"46.62","price":"46.62 USD/sqm FOB"}]}' }]),
      conversation: 'Need 500 sqm Statuario, FOB price?',
    };
    expect(findUngroundedMoneyFigures('Statuario is 46.62 USD/sqm FOB.', exportSrc, 'USD')).toEqual([]);
    expect(findUngroundedMoneyFigures('500 sqm comes to $23,310 FOB.', exportSrc, 'USD')).toEqual([]);
    // Self-converted / invented rates are caught — but only for an export buyer.
    expect(findUngroundedMoneyFigures('Statuario is $4.33 per sqft.', exportSrc, 'USD')).toEqual(['$4.33']);
    expect(findUngroundedMoneyFigures('Freight about 1,200 USD extra.', exportSrc, 'USD')).toEqual(['1,200 USD']);
    expect(findUngroundedMoneyFigures('Statuario is $4.33 per sqft.', exportSrc)).toEqual([]);
  });
});
