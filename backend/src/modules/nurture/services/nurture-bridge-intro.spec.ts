import { bodyHasOwnGreeting, usableBridgeTopic } from './nurture-evolution-bridge.service.js';

describe('usableBridgeTopic', () => {
  it('drops the classifier’s generic summary labels', () => {
    expect(usableBridgeTopic('General introductory interaction')).toBeNull();
    expect(usableBridgeTopic('Product inquiry')).toBeNull();
    expect(usableBridgeTopic('unknown')).toBeNull();
    expect(usableBridgeTopic('N/A')).toBeNull();
    expect(usableBridgeTopic('')).toBeNull();
    expect(usableBridgeTopic(null)).toBeNull();
  });

  it('keeps a concrete stone / product topic', () => {
    expect(usableBridgeTopic('Alaska Granite')).toBe('Alaska Granite');
    expect(usableBridgeTopic('white Italian marble for flooring')).toBe('white Italian marble for flooring');
  });
});

describe('bodyHasOwnGreeting', () => {
  it('detects a body that already greets the customer', () => {
    expect(bodyHasOwnGreeting('Hi Abhijit, I am circling back…', 'Abhijit')).toBe(true);
    expect(bodyHasOwnGreeting('Namaste ji, naye lot aaye hain', '')).toBe(true);
    expect(bodyHasOwnGreeting('Abhijit ji, naye lot aaye hain', 'Abhijit Das')).toBe(true);
  });

  it('is false for a body that starts with the message itself', () => {
    expect(bodyHasOwnGreeting('Naye Alaska lots aaye hain, dekhna chahenge?', 'Abhijit')).toBe(false);
    expect(bodyHasOwnGreeting('', 'Abhijit')).toBe(false);
  });
});
