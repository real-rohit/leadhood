import { classifyCustomerMessage, rateNumbers, vendorRateFromReply } from './trade-inbound.util.js';

describe('trade inbound classification', () => {
  it('reads a price offer near our last rate, ignoring quantities', () => {
    expect(classifyCustomerMessage('170 final', 190)).toEqual({ kind: 'offer', offer: 170 });
    expect(classifyCustomerMessage('2000 sqft ke liye ₹172 kar do', 190)).toEqual({ kind: 'offer', offer: 172 });
    expect(classifyCustomerMessage('can you do Rs 175?', 178)).toEqual({ kind: 'offer', offer: 175 });
    expect(rateNumbers('2000 sqft, 18mm, 170')).toEqual([170]);
    expect(rateNumbers('total 3,40,000')).toEqual([340000]);
  });

  it('reads an acceptance', () => {
    expect(classifyCustomerMessage('ok done', 178)).toEqual({ kind: 'accept' });
    expect(classifyCustomerMessage('Theek hai', 178)).toEqual({ kind: 'accept' });
    expect(classifyCustomerMessage('send PI', 178)).toEqual({ kind: 'accept' });
  });

  it('reads a question, else other', () => {
    expect(classifyCustomerMessage('thickness kitni hai?', 190)).toEqual({ kind: 'question' });
    expect(classifyCustomerMessage('Is it resin free', 190)).toEqual({ kind: 'question' });
    expect(classifyCustomerMessage('good morning', 190)).toEqual({ kind: 'other' });
    expect(classifyCustomerMessage('', 190)).toEqual({ kind: 'other' });
  });

  it('reads the vendor new rate', () => {
    expect(vendorRateFromReply('140 last', 150)).toBe(140);
    expect(vendorRateFromReply('no', 150)).toBeNull();
  });
});
