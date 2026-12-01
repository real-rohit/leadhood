import { appliesToAllEntries, isFormHelpAsk, readFailureMessageKey, readFailureReason } from './group-read-failure.util.js';

describe('isFormHelpAsk', () => {
  it('spots "what do you need" and "read the photo" in the group (Gantry Block, 2026-11-21)', () => {
    expect(isFormHelpAsk('Details me kya chahiye aapko')).toBe(true);
    expect(isFormHelpAsk('Filed ki details maine kya caheye')).toBe(true);
    expect(isFormHelpAsk('Kya details bejni hai ?')).toBe(true);
    expect(isFormHelpAsk('Aap photo read kro')).toBe(true);
    expect(isFormHelpAsk('Ye entry hai aap fill kro')).toBe(true);
    expect(isFormHelpAsk('What details do you need?')).toBe(true);
  });
  it('leaves entry data alone', () => {
    expect(isFormHelpAsk('Srs 784')).toBe(false);
    expect(isFormHelpAsk('Block mark SRS h')).toBe(false);
    expect(isFormHelpAsk('weight 6205')).toBe(false);
  });
});

describe('readFailureReason', () => {
  it('spots exhausted AI credits (the 2026-11-21 Gemini outage)', () => {
    const gemini = new Error('Gemini Error: {"error":{"code":402,"message":"Your prepayment credits are depleted."}}');
    expect(readFailureReason(gemini)).toBe('credits');
    expect(readFailureReason(new Error('RESOURCE_EXHAUSTED: quota exceeded'))).toBe('credits');
  });
  it('spots a busy or down service', () => {
    expect(readFailureReason(new Error('Gemini Error 503: The model is overloaded'))).toBe('busy');
    expect(readFailureReason({ status: 429, message: 'Too many requests' })).toBe('busy');
    expect(readFailureReason(new Error('request timed out'))).toBe('busy');
  });
  it('spots a file the AI could not open', () => {
    expect(readFailureReason(new Error('Unable to process input image. Please retry or report'))).toBe('file');
    expect(readFailureReason(new Error('Unsupported MIME type: image/heic'))).toBe('file');
  });
  it('falls back to a general service problem', () => {
    expect(readFailureReason(new Error('something odd'))).toBe('service');
    expect(readFailureReason(null)).toBe('service');
  });
  it('maps each reason to its message', () => {
    expect(readFailureMessageKey('credits')).toBe('gb.read.photoFailed.credits');
    expect(readFailureMessageKey('busy')).toBe('gb.read.photoFailed.busy');
    expect(readFailureMessageKey('file')).toBe('gb.read.photoFailed.file');
    expect(readFailureMessageKey(undefined)).toBe('gb.read.photoFailed');
  });
});

describe('appliesToAllEntries', () => {
  it('spots an answer for every entry of a post', () => {
    expect(appliesToAllEntries('Ye jitni bhi photo hai ye sara old stock hai or sbhi ka marka SRS kr do')).toBe(true);
    expect(appliesToAllEntries('sab ka marka SRS hai')).toBe(true);
    expect(appliesToAllEntries('All of them are old stock')).toBe(true);
    expect(appliesToAllEntries('सभी पुराना स्टॉक है')).toBe(true);
  });
  it('keeps a single-entry answer for that entry', () => {
    expect(appliesToAllEntries('Marka SRS h')).toBe(false);
    expect(appliesToAllEntries('weight 6205')).toBe(false);
    expect(appliesToAllEntries('Crane number chhod do')).toBe(false);
  });
});
