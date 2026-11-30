import {
  type BlockEmptyState,
  decorateWatchItem,
  draftHasNumber,
  emptyStateOf,
  formatPhoneForDisplay,
  isKnownBlockType,
  leadDisplayName,
  leadInitials,
  looksLikePhone,
  priorityIntFromLevel,
  priorityLevelFromInt,
  visibleBlocks,
  watchIconHint,
  watchKindLabel,
  watchTier,
  WATCH_ICON_HINT,
  WATCH_TIER,
} from './assistant-contract.util.js';
import { ASSISTANT_BLOCK_TYPES, CALL_OUTCOMES, WATCH_KINDS, type AssistantBlock, type LeadCard } from './assistant.types.js';

const lead: LeadCard = { id: 'l1', name: '', displayName: 'New lead' };
/** The empty-state line of a visible block (null when the block is hidden or has no line). */
const lineOf = (state: BlockEmptyState): string | null => (state.hidden ? null : state.line);

describe('leadDisplayName (CONTRACT §4)', () => {
  it('prefers the name, then the WhatsApp push name, then the phone, then "New lead"', () => {
    expect(leadDisplayName({ name: 'Sharma ji', pushName: 'Rahul', phone: '+919876543210' })).toBe('Sharma ji');
    expect(leadDisplayName({ name: '', pushName: 'Rahul', phone: '+919876543210' })).toBe('Rahul');
    expect(leadDisplayName({ name: '  ', pushName: null, phone: '919876543210' })).toBe('+91 98765 43210');
    expect(leadDisplayName({ name: null, phone: null })).toBe('New lead');
    expect(leadDisplayName({ name: null, phone: null }, 'hindi')).not.toBe('');
  });

  it('treats a phone number saved as the name as a phone', () => {
    expect(looksLikePhone('+91 98765 43210')).toBe(true);
    expect(looksLikePhone('Sharma 2')).toBe(false);
    expect(leadDisplayName({ name: '9876543210', phone: null })).toBe('98765 43210');
  });

  it('never returns an empty string and clamps long names', () => {
    expect(leadDisplayName({ name: 'x'.repeat(200) })).toHaveLength(80);
  });

  it('formats phones for display', () => {
    expect(formatPhoneForDisplay('+919876543210')).toBe('+91 98765 43210');
    expect(formatPhoneForDisplay('9876543210')).toBe('98765 43210');
    expect(formatPhoneForDisplay('+971501234567')).toBe('+97 15012 34567');
    expect(formatPhoneForDisplay('')).toBeNull();
  });

  it('initials come from the display name; a phone-only name has none', () => {
    expect(leadInitials('Sharma ji')).toBe('SJ');
    expect(leadInitials('Rahul')).toBe('R');
    expect(leadInitials('+91 98765 43210')).toBeNull();
    expect(leadInitials('राहुल शर्मा')).toBe('रश');
  });
});

describe('watch kind meta (CONTRACT §7)', () => {
  it('every kind has an icon hint and a tier', () => {
    for (const k of WATCH_KINDS) {
      expect(WATCH_ICON_HINT[k]).toBeTruthy();
      expect(WATCH_TIER[k]).toMatch(/^(alert|suggestion)$/);
    }
  });

  it('every kind has a label in all three languages, unknown kinds say "Attention" + info', () => {
    for (const k of WATCH_KINDS) {
      for (const lang of ['english', 'hinglish', 'hindi'] as const) {
        const label = watchKindLabel(k, lang);
        expect(label).toBeTruthy();
        expect(label).not.toMatch(/^assistant\./);
      }
    }
    expect(watchKindLabel('something_new', 'english')).toBe('Attention');
    expect(watchIconHint('something_new')).toBe('info');
    expect(watchTier('something_new')).toBe('suggestion');
  });

  it('decorateWatchItem adds kindLabel + iconHint and keeps the rest', () => {
    const item = decorateWatchItem({ key: 'handoff:c1', kind: 'handoff' as const, urgency: 'important' as const, title: 'x' }, 'english');
    expect(item).toMatchObject({ key: 'handoff:c1', kindLabel: 'Handed to you', iconHint: 'handoff' });
  });

  it('handoff and hot replies are alerts; quote_waiting and going_cold are suggestions', () => {
    expect(watchTier('handoff')).toBe('alert');
    expect(watchTier('hot_reply')).toBe('alert');
    expect(watchTier('quote_waiting')).toBe('suggestion');
    expect(watchTier('going_cold')).toBe('suggestion');
  });
});

describe('shared enums', () => {
  it('CALL_OUTCOMES is the one 7-value list', () => {
    expect([...CALL_OUTCOMES]).toEqual(['talked', 'interested', 'call_back', 'no_answer', 'busy', 'not_interested', 'wrong_number']);
  });

  it('priority level ↔ int', () => {
    expect(priorityLevelFromInt(0)).toBe('normal');
    expect(priorityLevelFromInt(50)).toBe('high');
    expect(priorityLevelFromInt(100)).toBe('urgent');
    expect(priorityLevelFromInt(70)).toBe('high');
    expect(priorityIntFromLevel('urgent')).toBe(100);
    expect(priorityIntFromLevel('nope', 7)).toBe(7);
  });
});

describe('block empty-state rules (CONTRACT §4 table)', () => {
  it('knows every block type and rejects unknown ones', () => {
    for (const t of ASSISTANT_BLOCK_TYPES) expect(isKnownBlockType(t)).toBe(true);
    expect(isKnownBlockType('hologram')).toBe(false);
  });

  it('coach without lines is hidden; template on an open window is hidden', () => {
    const coach: AssistantBlock = { type: 'coach', lead, intent: 'reply', say: [], sources: [], sendable: true };
    expect(emptyStateOf(coach, 'english')).toEqual({ hidden: true, reason: 'coach without lines' });
    const tpl: AssistantBlock = { type: 'template', lead, options: [], windowClosed: false };
    expect(emptyStateOf(tpl, 'english').hidden).toBe(true);
    expect(visibleBlocks([coach, tpl, { type: 'done', ok: true, text: 'ok' }], 'english')).toHaveLength(1);
  });

  it('pricing: no rows → "No products on this lead"; no_data → "No rate on record"', () => {
    const base = { type: 'pricing' as const, lead, rows: [], authority: null, configured: false, verdict: 'no_data' as const };
    expect(emptyStateOf(base, 'english')).toEqual({ hidden: false, line: 'No products on this lead' });
    const row = { productId: 'p', name: 'Statuario', currency: 'INR' };
    expect(emptyStateOf({ ...base, rows: [row] }, 'english')).toEqual({ hidden: false, line: 'No rate on record' });
    expect(emptyStateOf({ ...base, rows: [row], verdict: 'ok' }, 'english')).toEqual({ hidden: false, line: null });
  });

  it('timeline 0 items → "Nothing yet"; next with wait → "Nothing urgent — nurture"; handoff rule-only line', () => {
    expect(emptyStateOf({ type: 'timeline', lead, items: [] }, 'english')).toEqual({ hidden: false, line: 'Nothing yet' });
    const wait = { id: 'a', kind: 'wait' as const, label: 'Nurture', why: '', sources: [] };
    expect(lineOf(emptyStateOf({ type: 'next', lead, primary: wait, alternatives: [], chips: [] }, 'english'))).toBe('Nothing urgent — nurture');
    const handoff: AssistantBlock = { type: 'handoff', lead, reason: 'r', customerSaid: 'c', agentShould: '', briefState: 'rule', sources: [] };
    expect(lineOf(emptyStateOf(handoff, 'english'))).toBeTruthy();
    expect(lineOf(emptyStateOf({ ...handoff, briefState: 'brief' }, 'english'))).toBeNull();
  });

  it('summary under 20 s without text → outcome chips only', () => {
    const s: AssistantBlock = {
      type: 'summary',
      lead,
      durationSec: 8,
      summary: '',
      outcome: null,
      commitments: [],
      objections: [],
      autoApplied: { noteId: null, commitments: 0 },
      needsConfirm: null,
      sources: [],
    };
    expect(emptyStateOf(s, 'english')).toEqual({ hidden: false, line: 'Log your call' });
  });
});

describe('draftHasNumber', () => {
  it('flags prices and rates, not plain words or years', () => {
    expect(draftHasNumber('Rate ₹185 per sqft for Statuario')).toBe(true);
    expect(draftHasNumber('Rs. 2,40,000 total')).toBe(true);
    expect(draftHasNumber('We can do 185 for you')).toBe(true);
    expect(draftHasNumber('Namaste Sharma ji, visit kab rakhein?')).toBe(false);
    expect(draftHasNumber('See you on Friday 2026')).toBe(false);
    expect(draftHasNumber('2 slabs are ready')).toBe(false);
  });
});
