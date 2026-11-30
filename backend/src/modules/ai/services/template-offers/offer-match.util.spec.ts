import { offerKeywords, pickOfferForTurn } from './offer-match.util';

const lasa = {
  value: 'lasa',
  templateName: 'lasa_white',
  title: 'Double tick process',
  productNames: [],
};
const breccia = {
  value: 'breccia',
  templateName: 'breccia',
  title: 'brecia',
  productNames: ['Breccia Onichita (Block 1/1270)'],
};
const agora = {
  value: 'agora',
  templateName: 'aroga_beige',
  title: 'AGORA BEIGE',
  productNames: ['Agora Beige Italian Marble'],
};

describe('template offer matching (§10bd)', () => {
  it('keeps distinctive words only', () => {
    expect(offerKeywords(lasa)).toEqual(['lasa']);
    expect(offerKeywords(breccia)).toEqual(['breccia', 'brecia', 'onichita']);
    expect(offerKeywords(agora)).toEqual(['aroga', 'agora']);
  });

  it('picks the offer for the product the customer named, not just the latest template', () => {
    // newest first: lasa_white was sent last, but the customer said they liked breccia
    const pick = pickOfferForTurn(
      [lasa, breccia],
      ['2000 sqft ka final rate kya hoga?', 'ok bhai breccia pasand aaya'],
    );
    expect(pick).toMatchObject({ reason: 'named_product', matchedWord: 'breccia' });
    expect(pick?.picked.value).toBe('breccia');
  });

  it('the newest mention wins', () => {
    const pick = pickOfferForTurn(
      [lasa, breccia, agora],
      ['agora ka rate?', 'breccia bhi dekha tha'],
    );
    expect(pick?.picked.value).toBe('agora');
  });

  it('falls back to the latest template when nothing is named', () => {
    const pick = pickOfferForTurn([lasa, breccia], ['rate kya hai?']);
    expect(pick).toMatchObject({ reason: 'latest_template' });
    expect(pick?.picked.value).toBe('lasa');
  });

  it('a WhatsApp reply-to on a template beats everything', () => {
    const pick = pickOfferForTurn(
      [lasa, { ...breccia, explicitReply: true }],
      ['lasa white ka rate?'],
    );
    expect(pick).toMatchObject({ reason: 'reply_to' });
    expect(pick?.picked.value).toBe('breccia');
  });

  it('does not match a word inside another word, and returns null without candidates', () => {
    expect(pickOfferForTurn([lasa, breccia], ['classic lasagna'])?.reason).toBe(
      'latest_template',
    );
    expect(pickOfferForTurn([], ['breccia'])).toBeNull();
  });
});
