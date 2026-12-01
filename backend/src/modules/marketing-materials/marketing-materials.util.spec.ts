import {
  buildMarketingPromptBlock,
  excludeSentMaterials,
  marketingUploadFileName,
  normalizeMarketingTags,
  pickChosenMaterial,
  buildMarketingAliasBlock,
  SHARE_MARKETING_TOOL_DESCRIPTION,
  type MarketingMaterialCandidate,
} from './marketing-materials.util.js';
import { inferOutboundMediaType } from '../../infrastructure/storage/media-url.util.js';

const item = (over: Partial<MarketingMaterialCandidate> = {}): MarketingMaterialCandidate => ({
  id: 'a',
  name: 'Showroom tour',
  description: 'Walkthrough of our Kishangarh showroom',
  mediaType: 'video',
  url: 'https://cdn.example.com/products/org/marketing/1-abc.mp4',
  storageKey: 'products/org/marketing/1-abc.mp4',
  tags: ['new lead'],
  ...over,
});

describe('marketing materials util', () => {
  it('gives videos an extension outbound sends recognise as video', () => {
    const name = marketingUploadFileName('IMG_0042', 'video/quicktime', 'video');
    expect(name).toBe('IMG_0042.mov');
    expect(inferOutboundMediaType(`https://x/${name}`)).toBe('video');
    expect(marketingUploadFileName('clip.mp4', 'video/mp4', 'video')).toBe('clip.mp4');
    expect(marketingUploadFileName('photo', 'image/jpeg', 'image')).toBe('photo');
    expect(marketingUploadFileName('clip.bin', '', 'video')).toBe('clip.mp4');
  });

  it('trims, dedupes and caps tags', () => {
    expect(normalizeMarketingTags([' New lead ', 'new LEAD', '', 5, 'Italian'])).toEqual([
      'New lead',
      'Italian',
    ]);
    expect(normalizeMarketingTags('nope')).toEqual([]);
    expect(normalizeMarketingTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(20);
  });

  it('skips items this chat already received by key or by URL', () => {
    const a = item({ id: 'a' });
    const b = item({
      id: 'b',
      url: 'https://cdn.example.com/products/org/marketing/2-def.jpg',
      storageKey: 'products/org/marketing/2-def.jpg',
    });
    // recentlySentMediaUrls stores mediaMatchKey() values (host + query stripped)
    expect(excludeSentMaterials([a, b], new Set(['products/org/marketing/1-abc.mp4']))).toEqual([b]);
    expect(excludeSentMaterials([a, b], new Set())).toEqual([a, b]);
  });

  it('only accepts an id that was offered', () => {
    const list = [item({ id: 'a' }), item({ id: 'b' })];
    expect(pickChosenMaterial(list, 'b')?.id).toBe('b');
    expect(pickChosenMaterial(list, ' a ')?.id).toBe('a');
    expect(pickChosenMaterial(list, 'none')).toBeNull();
    expect(pickChosenMaterial(list, 'zzz')).toBeNull();
    expect(pickChosenMaterial(list, undefined)).toBeNull();
  });

  it('resolves the M1..M8 alias shown in the prompt, and only inside the offered list', () => {
    const list = [item({ id: 'a' }), item({ id: 'b' })];
    expect(pickChosenMaterial(list, 'M1')?.id).toBe('a');
    expect(pickChosenMaterial(list, ' m2 ')?.id).toBe('b');
    expect(pickChosenMaterial(list, 'material M2')?.id).toBe('b');
    expect(pickChosenMaterial(list, 'M3')).toBeNull();
    expect(pickChosenMaterial(list, 'M0')).toBeNull();
  });

  it('builds the per-turn alias block, and the tool description never names a candidate', () => {
    expect(buildMarketingAliasBlock([])).toContain('None available this turn');
    const block = buildMarketingAliasBlock([item({ id: 'a' }), item({ id: 'b', name: 'Factory walk', mediaType: 'image', tags: [] })]);
    expect(block).toContain('M1: (video) Showroom tour — Walkthrough of our Kishangarh showroom [new lead]');
    expect(block).toContain('M2: (image) Factory walk');
    expect(block).not.toContain('id=a');
    expect(SHARE_MARKETING_TOOL_DESCRIPTION).toContain('[MARKETING MATERIALS]');
    expect(SHARE_MARKETING_TOOL_DESCRIPTION).not.toContain('Showroom');
  });

  it('lists candidates with type, description and tags', () => {
    expect(buildMarketingPromptBlock([])).toBe('');
    const block = buildMarketingPromptBlock([item()]);
    expect(block).toContain('id=a (video) "Showroom tour"');
    expect(block).toContain('Kishangarh showroom');
    expect(block).toContain('[tags: new lead]');
    expect(block).toContain('at most ONE');
  });
});
