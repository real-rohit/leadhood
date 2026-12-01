import {
  buildReferencePhotos,
  executeDraftProductEnquiry,
} from './draft-product-enquiry.handler.js';

describe('buildReferencePhotos', () => {
  it('maps url/storageKey and drops fields not in the shape', () => {
    const result = buildReferencePhotos([
      { url: 'https://x/1.jpg', storageKey: 'k1', mimeType: 'image/jpeg' } as any,
    ]);
    expect(result).toEqual([{ url: 'https://x/1.jpg', storageKey: 'k1' }]);
  });

  it('filters out images with neither url nor storageKey', () => {
    const result = buildReferencePhotos([
      { url: 'https://x/1.jpg' },
      {},
      { storageKey: 'k2' },
      { url: undefined, storageKey: undefined },
    ]);
    expect(result).toEqual([{ url: 'https://x/1.jpg' }, { storageKey: 'k2' }]);
  });

  it('returns an empty array for no images', () => {
    expect(buildReferencePhotos([])).toEqual([]);
  });
});

describe('executeDraftProductEnquiry', () => {
  function buildDeps(upsertImpl?: jest.Mock) {
    return {
      leadEnquiries: {
        upsertAiDraftsFromExtraction: upsertImpl ?? jest.fn().mockResolvedValue(undefined),
      },
    };
  }

  it('calls upsertAiDraftsFromExtraction with the exact args and returns the success message (no photos)', async () => {
    const upsert = jest.fn().mockResolvedValue(undefined);
    const deps = buildDeps(upsert);

    const result = await executeDraftProductEnquiry(
      deps,
      'org-1',
      'lead-1',
      { productType: 'marble', quantity: '2000 sqft' },
      [],
    );

    expect(upsert).toHaveBeenCalledWith(
      'org-1',
      'lead-1',
      { productType: 'marble', quantity: '2000 sqft' },
      { referencePhotos: [] },
    );
    expect(result).toEqual({
      success: true,
      message:
        'Enquiry drafted as needs_review for a human. Do not claim it is mapped, sourced, or quoted yet.',
    });
  });

  it('appends the photo count to the success message when photos are linked', async () => {
    const deps = buildDeps();
    const result = await executeDraftProductEnquiry(deps, 'org-1', 'lead-1', {}, [
      { url: 'a' },
      { url: 'b' },
    ]);
    expect(result).toEqual({
      success: true,
      message:
        'Enquiry drafted as needs_review for a human. Do not claim it is mapped, sourced, or quoted yet. Linked 2 customer photo(s).',
    });
  });

  it('defaults null/undefined parsedArgs to an empty object (matches original `parsedArgs || {}` behavior)', async () => {
    const upsert = jest.fn().mockResolvedValue(undefined);
    const deps = buildDeps(upsert);
    await executeDraftProductEnquiry(deps, 'org-1', 'lead-1', null as any, []);
    expect(upsert).toHaveBeenCalledWith('org-1', 'lead-1', {}, { referencePhotos: [] });
  });

  it('returns a failure result with the error message on rejection, never throws', async () => {
    const deps = buildDeps(jest.fn().mockRejectedValue(new Error('db down')));
    const result = await executeDraftProductEnquiry(deps, 'org-1', 'lead-1', {}, []);
    expect(result).toEqual({ success: false, error: 'db down' });
  });

  it('falls back to a default error message when the rejection has no message', async () => {
    const deps = buildDeps(jest.fn().mockRejectedValue({}));
    const result = await executeDraftProductEnquiry(deps, 'org-1', 'lead-1', {}, []);
    expect(result).toEqual({ success: false, error: 'Failed to draft enquiry' });
  });
});
