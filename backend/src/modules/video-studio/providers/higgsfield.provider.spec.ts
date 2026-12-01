import {
  buildHiggsfieldBody,
  higgsfieldAuth,
  higgsfieldRequestId,
  higgsfieldState,
} from './higgsfield.provider.js';
import { findModelSpec, publicModels, VIDEO_PROVIDER_LABELS } from './price-table.js';
import { STUDIO_VIDEO_FALLBACK_ORDER, STUDIO_VIDEO_PROVIDER_ORDER } from './video-provider.registry.js';
import { isVideoKeyProvider } from '../../ai/utils/ai-service-routing.util.js';
import { buildAiModelPatch } from '../../ai/utils/ai-model-settings.util.js';

describe('Higgsfield video provider', () => {
  it('is listed, platform key only, with a Seedance model with both modes', () => {
    expect(STUDIO_VIDEO_PROVIDER_ORDER).toContain('higgsfield');
    // Only when someone picks it: never a silent fallback that spends its balance.
    expect(STUDIO_VIDEO_FALLBACK_ORDER).not.toContain('higgsfield');
    expect(isVideoKeyProvider('higgsfield')).toBe(true);
    expect(VIDEO_PROVIDER_LABELS.higgsfield).toBe('Higgsfield');
    const spec = findModelSpec('higgsfield', 'seedance-2.0');
    expect(spec?.endpoints).toEqual({
      textToVideo: 'bytedance/seedance-2.0/text-to-video',
      imageToVideo: 'bytedance/seedance-2.0/image-to-video',
    });
    expect(publicModels('higgsfield').length).toBeGreaterThan(0);
  });

  it('refuses an org-level Higgsfield key (platform key only)', () => {
    expect(() => buildAiModelPatch({ providerKeys: { higgsfield: 'id:secret' } } as any, {} as any)).toThrow(/platform key/);
  });

  it('sends the key as "Key ID:SECRET"', () => {
    expect(higgsfieldAuth('abc:def')).toBe('Key abc:def');
    expect(higgsfieldAuth('Key abc:def')).toBe('Key abc:def');
  });

  it('builds text and image requests', () => {
    expect(buildHiggsfieldBody({}, { prompt: 'p', aspect: '9:16', seconds: 5 })).toEqual({
      prompt: 'p',
      aspect_ratio: '9:16',
      duration: 5,
    });
    expect(buildHiggsfieldBody(null, { prompt: 'p', aspect: '1:1', seconds: 10, imageUrl: 'https://x/y.jpg' }).image_url).toBe(
      'https://x/y.jpg',
    );
  });

  it('reads the request id and the status', () => {
    expect(higgsfieldRequestId({ request_id: 'r1' })).toBe('r1');
    expect(higgsfieldRequestId({ status_url: 'https://api.higgsfield.ai/requests/r-2/status' })).toBe('r-2');
    expect(higgsfieldState('completed')).toBe('done');
    expect(higgsfieldState('nsfw')).toBe('failed');
    expect(higgsfieldState('in_progress')).toBe('pending');
  });
});
