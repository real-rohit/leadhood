import { asUserUuid } from './as-user-uuid.util.js';

describe('asUserUuid', () => {
  it('keeps a real user id', () => {
    expect(asUserUuid('6c202d0c-486f-481c-add5-77d45e3a45bf')).toBe(
      '6c202d0c-486f-481c-add5-77d45e3a45bf',
    );
  });

  it('nulls sentinel strings that are not user FKs', () => {
    expect(asUserUuid('system')).toBeNull();
    expect(asUserUuid('whatsapp_device')).toBeNull();
    expect(asUserUuid('')).toBeNull();
    expect(asUserUuid(null)).toBeNull();
  });
});
