import {
  HANDOFF_CAPTION_MAX,
  HANDOFF_STATUS_DELAY_MS,
  HANDOFF_STATUS_MIN_LEAD_MS,
  autoPlacement,
  captionFacts,
  cleanCaption,
  fallbackCaption,
  handoffCaptionPrompt,
  normalizeHandoffInput,
  reelProblem,
  statusCaption,
  statusTime,
  storyProblem,
} from './studio-handoff.util.js';

const NOW = new Date('2026-11-11T06:00:00.000Z');

describe('normalizeHandoffInput', () => {
  it('keeps known channels once, in a fixed order', () => {
    const out = normalizeHandoffInput(
      { channels: ['whatsapp_status', 'instagram', 'instagram', 'facebook'] },
      NOW,
    );
    expect(out).toEqual({
      ok: true,
      value: {
        channels: ['facebook', 'instagram', 'whatsapp_status'],
        placement: null,
        caption: '',
        scheduleAt: null,
        publishNow: false,
      },
    });
  });

  it('reads publishNow only when it is true', () => {
    const now = normalizeHandoffInput({ channels: ['facebook'], publishNow: true }, NOW);
    expect(now.ok && now.value.publishNow).toBe(true);
    const no = normalizeHandoffInput({ channels: ['facebook'], publishNow: 'yes' }, NOW);
    expect(no.ok && no.value.publishNow).toBe(false);
  });

  it('refuses no channel and an unknown channel', () => {
    expect(normalizeHandoffInput({ channels: [] }, NOW)).toEqual({
      ok: false,
      error: 'Pick where to send the video.',
    });
    expect(normalizeHandoffInput(null, NOW).ok).toBe(false);
    const bad = normalizeHandoffInput({ channels: ['tiktok'] }, NOW);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/tiktok/);
  });

  it('checks the placement', () => {
    const ok = normalizeHandoffInput(
      { channels: ['instagram'], placement: 'reel' },
      NOW,
    );
    expect(ok.ok && ok.value.placement).toBe('reel');
    expect(
      normalizeHandoffInput(
        { channels: ['instagram'], placement: 'shorts' },
        NOW,
      ).ok,
    ).toBe(false);
  });

  it('trims and cuts the caption', () => {
    const out = normalizeHandoffInput(
      { channels: ['facebook'], caption: `  ${'a'.repeat(3000)}  ` },
      NOW,
    );
    expect(out.ok && out.value.caption.length).toBe(HANDOFF_CAPTION_MAX);
  });

  it('reads the time and refuses a bad or past one', () => {
    const out = normalizeHandoffInput(
      { channels: ['facebook'], scheduleAt: '2026-11-12T04:30:00.000Z' },
      NOW,
    );
    expect(out.ok && out.value.scheduleAt?.toISOString()).toBe(
      '2026-11-12T04:30:00.000Z',
    );
    expect(
      normalizeHandoffInput(
        { channels: ['facebook'], scheduleAt: 'soon' },
        NOW,
      ),
    ).toEqual({ ok: false, error: 'scheduleAt is not a valid time.' });
    expect(
      normalizeHandoffInput(
        { channels: ['facebook'], scheduleAt: '2026-11-10T04:30:00.000Z' },
        NOW,
      ),
    ).toEqual({ ok: false, error: 'Pick a time in the future.' });
    // Empty and null both mean "no time".
    const none = normalizeHandoffInput(
      { channels: ['facebook'], scheduleAt: '' },
      NOW,
    );
    expect(none.ok && none.value.scheduleAt).toBeNull();
  });
});

describe('Reel and Story rules', () => {
  it('allows a Reel only for 9:16 and 3 to 90 seconds', () => {
    expect(reelProblem('9:16', 45)).toBeNull();
    expect(reelProblem('9:16', 3)).toBeNull();
    expect(reelProblem('9:16', 90)).toBeNull();
    expect(reelProblem('9:16', null)).toBeNull();
    expect(reelProblem('16:9', 45)).toMatch(/vertical 9:16/);
    expect(reelProblem('1:1', 45)).toMatch(/vertical 9:16/);
    expect(reelProblem('9:16', 2)).toMatch(/3 to 90 seconds/);
    expect(reelProblem('9:16', 120)).toMatch(/120 seconds/);
  });

  it('allows a Story video up to 60 seconds', () => {
    expect(storyProblem(60)).toBeNull();
    expect(storyProblem(null)).toBeNull();
    expect(storyProblem(61)).toMatch(/up to 60 seconds/);
  });

  it('picks a Reel when the video fits one, else the feed', () => {
    expect(autoPlacement('9:16', 45)).toBe('reel');
    expect(autoPlacement('9:16', 150)).toBe('feed');
    expect(autoPlacement('16:9', 45)).toBe('feed');
    expect(autoPlacement('9:16', null)).toBe('feed');
  });
});

describe('statusTime', () => {
  it('never sends a Status at once when no time was given', () => {
    expect(statusTime(null, NOW).getTime()).toBe(
      NOW.getTime() + HANDOFF_STATUS_DELAY_MS,
    );
    const asked = new Date('2026-11-12T04:30:00.000Z');
    expect(statusTime(asked, NOW)).toBe(asked);
  });

  it('moves a time that is "now" a little ahead', () => {
    expect(statusTime(new Date(NOW.getTime() + 5_000), NOW).getTime()).toBe(
      NOW.getTime() + HANDOFF_STATUS_MIN_LEAD_MS,
    );
  });
});

describe('captions', () => {
  const script = {
    title: 'New Italian marble',
    hook: 'Fresh Statuario slabs just landed.',
    lines: [
      { id: 'l1', text: 'Fresh Statuario slabs just landed.', estSeconds: 3 },
      { id: 'l2', text: 'Book-matched and ready to ship.', estSeconds: 3 },
    ],
    cta: 'Message us for photos.',
    hashtags: ['marble', '#Statuario', 'marble', 'italian marble!'],
  };

  it('collects only what the script says', () => {
    const facts = captionFacts('Project title', script);
    expect(facts.title).toBe('New Italian marble');
    expect(facts.spoken).toBe(
      'Fresh Statuario slabs just landed. Book-matched and ready to ship.',
    );
    expect(facts.hashtags).toEqual(['#marble', '#Statuario', '#italianmarble']);
  });

  it('falls back to the project title when there is no script', () => {
    const facts = captionFacts('Showroom tour', null);
    expect(facts).toEqual({
      title: 'Showroom tour',
      hook: '',
      spoken: '',
      cta: '',
      hashtags: [],
    });
    expect(fallbackCaption(facts)).toBe('Showroom tour');
  });

  it('writes a caption without AI from the hook, CTA and hashtags', () => {
    expect(fallbackCaption(captionFacts('x', script), 2)).toBe(
      'Fresh Statuario slabs just landed.\n\nMessage us for photos.\n\n#marble #Statuario',
    );
    expect(fallbackCaption(captionFacts('x', script), 0)).toBe(
      'Fresh Statuario slabs just landed.\n\nMessage us for photos.',
    );
  });

  it('builds a prompt that names the placement and keeps to the facts', () => {
    const prompt = handoffCaptionPrompt(
      'Stone House',
      captionFacts('x', script),
      {
        placement: 'reel',
        maxHashtags: 9,
      },
    );
    expect(prompt).toContain('Instagram/Facebook Reel of Stone House');
    expect(prompt).toContain(
      'Opening line: Fresh Statuario slabs just landed.',
    );
    expect(prompt).toContain('At most 5 hashtags');
    expect(prompt).toContain('add no prices');
    const none = handoffCaptionPrompt('Stone House', captionFacts('x', null), {
      placement: 'feed',
      maxHashtags: 0,
    });
    expect(none).toContain('No hashtags.');
    expect(none).toContain('social media video post');
  });

  it('tidies an AI caption', () => {
    expect(cleanCaption('  "Hello there  \n\n\n\nMessage us"  ')).toBe(
      'Hello there\n\nMessage us',
    );
    expect(cleanCaption(null)).toBe('');
    expect(cleanCaption('x'.repeat(5000)).length).toBe(HANDOFF_CAPTION_MAX);
  });

  it('drops hashtags for the Status caption', () => {
    expect(
      statusCaption(
        'Fresh slabs just landed.\n\nMessage us for photos. #marble\n\n#Statuario #italianmarble',
      ),
    ).toBe('Fresh slabs just landed.\n\nMessage us for photos.');
    expect(statusCaption('#only #tags')).toBe('');
    expect(statusCaption('y'.repeat(900)).length).toBe(700);
  });
});
