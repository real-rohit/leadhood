import {
  cleanScript,
  factsText,
  scriptSystemPrompt,
  scriptUserPrompt,
  targetWords,
  unknownNumbers,
} from './heygen-script.util.js';
import { serviceForOperation, serviceRoute } from '../ai/utils/ai-service-routing.util.js';

const facts = {
  business: { name: 'Stone eXpert', city: 'Kishangarh', description: 'Marble and granite showroom' },
  product: { name: 'Makrana White', category: 'Marble', description: '18 mm slabs, mirror polish', price: 'INR 220/sqft', details: { Size: '8 x 4 ft' } },
};

describe('heygen script util', () => {
  it('targets the spoken length', () => {
    expect(targetWords(30)).toBe(75);
  });

  it('keeps the price out unless asked and states the grounding rules', () => {
    const off = scriptUserPrompt(facts, { seconds: 15, mentionPrice: false });
    expect(off).not.toContain('220');
    expect(off).toContain('Do not mention any price.');
    expect(scriptUserPrompt(facts, { seconds: 15, mentionPrice: true })).toContain('INR 220/sqft');
    expect(scriptSystemPrompt('hinglish')).toMatch(/Never invent prices/);
  });

  it('adds the owner\'s instructions after the grounding rules, only when given', () => {
    expect(scriptSystemPrompt('english')).not.toContain("Owner's instructions");
    expect(scriptSystemPrompt('english', '   ')).not.toContain("Owner's instructions");
    const withRules = scriptSystemPrompt('english', 'Always end with "Visit us in Kishangarh".');
    expect(withRules).toContain("Owner's instructions — follow unless they ask to invent facts");
    expect(withRules.indexOf('Never invent prices')).toBeLessThan(withRules.indexOf("Owner's instructions"));
    expect(scriptSystemPrompt('english', 'x'.repeat(5000)).length).toBeLessThan(5000);
  });

  it('flags numbers that are not in the facts', () => {
    const text = factsText(facts, false);
    expect(unknownNumbers('18 mm slab, 8 x 4 ft size', text)).toEqual([]);
    expect(unknownNumbers('Sirf 199 rupaye, 20% off', text)).toEqual(['199', '20']);
    expect(unknownNumbers('Rate 220', text)).toEqual(['220']); // price not allowed
    expect(unknownNumbers('Rate 220', factsText(facts, true))).toEqual([]);
  });

  it('catches Devanagari digits, number words, and keeps decimals equal', () => {
    expect(unknownNumbers('केवल ८५ रुपये', 'Price 120')).toEqual(['85']);
    expect(unknownNumbers('केवल ८५ रुपये', 'Price 85')).toEqual([]);
    expect(unknownNumbers('Sirf do sau rupaye, bees percent off', 'Makrana White')).toEqual(expect.arrayContaining(['sau', 'bees', 'percent']));
    expect(unknownNumbers('Aapke saath hain', 'x')).toEqual([]); // "saath" = with
    expect(unknownNumbers('Rate 85.5', 'INR 85.50')).toEqual([]);
  });

  it('keeps prices written in descriptions out unless allowed', () => {
    const withDesc = { ...facts, product: { ...facts.product, description: 'Mirror polish, Rs 220/sqft only, 18 mm' } };
    const off = scriptUserPrompt(withDesc, { seconds: 15, mentionPrice: false });
    expect(off).not.toMatch(/220/);
    expect(off).toContain('18 mm');
    expect(unknownNumbers('Sirf 220', factsText(withDesc, false))).toEqual(['220']);
    expect(scriptUserPrompt(withDesc, { seconds: 15, mentionPrice: true })).toContain('Rs 220/sqft');
  });

  it('cleans text-to-speech noise', () => {
    expect(cleanScript('**Namaste!** 😊 (smiles) Aaiye #marble "aaj"')).toBe('Namaste! Aaiye marble aaj');
  });

  it('routes scripts to their own service, falling back to the marketing model', () => {
    expect(serviceForOperation('marketing_video_script')).toBe('video_scripts');
    expect(serviceForOperation('marketing_post_draft')).toBe('marketing');
    const marketingOnly = { serviceModels: { marketing: { provider: 'claude', model: 'claude-haiku-5-5', effort: 'low' } } };
    expect(serviceRoute(marketingOnly, 'marketing_video_script')).toMatchObject({ service: 'video_scripts', model: 'claude-haiku-5-5' });
    const own = { serviceModels: { ...marketingOnly.serviceModels, video_scripts: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' } } };
    expect(serviceRoute(own, 'marketing_video_script')).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(serviceRoute({}, 'marketing_video_script')).toBeNull();
  });
});
