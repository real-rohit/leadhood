import { evolutionMediaFileName } from './evolution-api.client.js';

describe('evolutionMediaFileName', () => {
  it('never names a photo .pdf (base64 can contain "/pdf" by chance)', () => {
    expect(evolutionMediaFileName('image')).toBeUndefined();
  });
  it('names a document without a name as a PDF', () => {
    expect(evolutionMediaFileName('document')).toMatch(/^document_\d+\.pdf$/);
  });
  it('keeps a given file name', () => {
    expect(evolutionMediaFileName('document', 'PI-12.pdf')).toBe('PI-12.pdf');
  });
});
