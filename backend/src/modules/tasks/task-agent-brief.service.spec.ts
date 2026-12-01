import { briefFactLines, briefMessageText } from './task-agent-brief.service.js';

describe('briefFactLines', () => {
  it('lists the merged lead profile (facts first) plus ai_memory summary / intent', () => {
    const lines = briefFactLines({
      facts: { city: 'Jaipur', quantity_sqft: '2000', contact_name: 'Ravi' },
      extractedData: { location: 'Delhi', budgetRange: '2-3 lakh' },
      customerData: { mobileNumber: '9999999999' },
      aiMemory: { summary: 'Villa flooring', intent: 'buy', property_type: 'Granite' },
      company: 'Ravi Stones',
    });
    expect(lines).toEqual([
      'Company: Ravi Stones',
      'City: Jaipur',
      'Material: Granite',
      'Quantity (sqft): 2000',
      'Budget: 2-3 lakh',
      'summary: Villa flooring',
      'intent: buy',
    ]);
  });

  it('keeps declined answers so the agent does not ask again', () => {
    expect(briefFactLines({ facts: { budget: '__DECLINED__' } })).toEqual([
      'Budget: Declined to share',
    ]);
  });
});

describe('briefMessageText', () => {
  it('plain text is unchanged', () => {
    expect(briefMessageText('2000 sqft ka rate?', null)).toBe('2000 sqft ka rate?');
  });

  it('a checked greeting card says so, never "marble photo"', () => {
    expect(
      briefMessageText('[Image]', {
        mediaType: 'image',
        pausedReplyImageCheck: 'greeting_or_forward',
        pausedReplyImageNote: 'Good morning card with Ganesh ji',
      }),
    ).toBe('[Photo: a forwarded greeting / wish, not a product or site photo — Good morning card with Ganesh ji]');
  });

  it('a work photo with no note says so without naming an industry', () => {
    expect(briefMessageText('[Image]', { mediaType: 'image', pausedReplyImageCheck: 'work_related' })).toBe(
      '[Photo: shows a product, a site or work]',
    );
  });

  it('a verdict saved before the rename (stone_or_work) still reads as work', () => {
    expect(
      briefMessageText('ye chahiye', {
        mediaType: 'image',
        pausedReplyImageCheck: 'stone_or_work',
        pausedReplyImageNote: 'white marble slab with grey veins',
      }),
    ).toBe('[Photo: white marble slab with grey veins] ye chahiye');
  });

  it('an unchecked photo or video says it was not seen', () => {
    expect(briefMessageText('[Image]', {})).toBe('[Photo: not seen — what it shows is unknown]');
    expect(briefMessageText('[Video]', { mediaType: 'video' })).toBe('[Video: not seen — what it shows is unknown]');
  });

  it('voice notes and documents are named, not described', () => {
    expect(briefMessageText('[Audio]', { mediaType: 'audio' })).toBe('[Voice note]');
    expect(briefMessageText('BOQ.pdf', { mediaType: 'document' })).toBe('[Document] BOQ.pdf');
  });

  it('a transcribed voice note shows what was said; a call recording is untouched', () => {
    expect(briefMessageText('[Audio]', { mediaType: 'audio', transcript: 'mujhe 2000 sqft chahiye' })).toBe(
      '[Voice note: "mujhe 2000 sqft chahiye"]',
    );
    expect(briefMessageText('[Audio]', { mediaType: 'audio', transcript: 'agreed ₹230', isCallRecording: true })).toBe(
      '[Voice note]',
    );
  });

  it('a line already rendered by historyLineText passes through unchanged', () => {
    expect(briefMessageText('[Photo]: a white slab', { mediaType: 'image' })).toBe('[Photo]: a white slab');
    expect(briefMessageText('[sent photos: Alaska White]', {})).toBe('[sent photos: Alaska White]');
  });
});
