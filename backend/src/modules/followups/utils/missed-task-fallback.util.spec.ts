import {
  isClosedStage,
  isFallbackOptOutText,
  isHotStage,
  isIndianNumber,
  looksLikeNotOnWhatsapp,
  looksLikeWalletProblem,
  pickFallbackTemplate,
  withinCustomerHours,
  type FallbackTemplateCandidate,
} from './missed-task-fallback.util';
import { resolveFollowupPolicy } from './resolve-followup-policy.util';
import { normalizeBridgeInstanceId } from '../../nurture/services/nurture-channel-settings.service';

const tpl = (
  name: string,
  extra: Partial<FallbackTemplateCandidate> = {},
): FallbackTemplateCandidate => ({
  id: `id-${name}`,
  name,
  category: 'UTILITY',
  status: 'APPROVED',
  ...extra,
});

const TEMPLATES = [
  tpl('it_white_floor_visit'),
  tpl('it_white_kitchen_visit'),
  tpl('it_white_bath_visit'),
  tpl('it_grey_kitchen_visit'),
  tpl('al_gold_floor_visit'),
  tpl('gr_black_floor_visit'),
  tpl('im_white_floor_visit', { category: 'MARKETING' }),
  tpl('fu_requirement_check'),
  tpl('fu_intl_requirement'),
];

describe('missed task → DoubleTick fallback', () => {
  it('policy: off by default, 48h / 50 a day / 7 days / personal chats only; clamps bad values', () => {
    expect(resolveFollowupPolicy({})).toMatchObject({
      missedTaskFallbackEnabled: false,
      fallbackAfterHours: 48,
      fallbackMaxPerDay: 50,
      fallbackRepeatDays: 7,
      fallbackScope: 'personal_only',
      fallbackInstanceId: null,
      fallbackDefaultTemplateId: null,
    });
    expect(
      resolveFollowupPolicy({
        aiSettings: {
          followupPolicy: {
            missedTaskFallbackEnabled: true,
            fallbackAfterHours: 2,
            fallbackMaxPerDay: 10,
            fallbackScope: 'all_chats',
            fallbackInstanceId: 'not-a-uuid',
          },
        },
      }),
    ).toMatchObject({
      missedTaskFallbackEnabled: true,
      fallbackAfterHours: 24,
      fallbackMaxPerDay: 10,
      fallbackScope: 'all_chats',
      fallbackInstanceId: null,
    });
  });

  it('picks <cat>_<colour>_floor first, then kitchen, then bath — skipping ones the chat already had', () => {
    const base = {
      templates: TEMPLATES,
      isIndianNumber: true,
      categoryText: 'Italian marble',
      colourText: 'white statuario',
    };
    expect(
      pickFallbackTemplate({ ...base, sentTemplateNames: [] }).template?.name,
    ).toBe('it_white_floor_visit');
    expect(
      pickFallbackTemplate({
        ...base,
        sentTemplateNames: ['it_white_floor_visit'],
      }).template?.name,
    ).toBe('it_white_kitchen_visit');
    expect(
      pickFallbackTemplate({
        ...base,
        sentTemplateNames: ['it_white_floor_visit', 'it_white_kitchen_visit'],
      }).template?.name,
    ).toBe('it_white_bath_visit');
    // Grey has only a kitchen template.
    expect(
      pickFallbackTemplate({
        ...base,
        colourText: 'gray',
        sentTemplateNames: [],
      }).template?.name,
    ).toBe('it_grey_kitchen_visit');
    // "Alaska granite" is al_, not gr_.
    expect(
      pickFallbackTemplate({
        ...base,
        categoryText: 'Alaska granite',
        colourText: 'gold',
        sentTemplateNames: [],
      }).template?.name,
    ).toBe('al_gold_floor_visit');
  });

  it('falls back to fu_requirement_check; a MARKETING template is never used', () => {
    const base = {
      templates: TEMPLATES,
      isIndianNumber: true,
      sentTemplateNames: [] as string[],
    };
    expect(
      pickFallbackTemplate({ ...base, categoryText: '', colourText: '' })
        .template?.name,
    ).toBe('fu_requirement_check');
    expect(
      pickFallbackTemplate({
        ...base,
        categoryText: 'Indian marble',
        colourText: 'white',
      }).template?.name,
    ).toBe('fu_requirement_check');
    expect(
      pickFallbackTemplate({
        ...base,
        categoryText: '',
        colourText: '',
        defaultTemplateId: 'id-gr_black_floor_visit',
      }).template?.name,
    ).toBe('gr_black_floor_visit');
    const none = pickFallbackTemplate({
      ...base,
      categoryText: '',
      colourText: '',
      sentTemplateNames: ['fu_requirement_check'],
    });
    expect(none.template).toBeNull();
  });

  it('international numbers only get fu_intl_requirement, in their daytime', () => {
    expect(
      pickFallbackTemplate({
        templates: TEMPLATES,
        isIndianNumber: false,
        categoryText: 'Italian',
        colourText: 'white',
        sentTemplateNames: [],
      }).template?.name,
    ).toBe('fu_intl_requirement');
    expect(isIndianNumber('+91 98765 43210')).toBe(true);
    expect(isIndianNumber('971501234567')).toBe(false);
    // 06:00 UTC = 10:00 Dubai (in) but 01:00 New York (out).
    const at = new Date('2026-10-26T06:30:00Z');
    expect(withinCustomerHours('971501234567', at, 'Asia/Kolkata')).toBe(true);
    expect(withinCustomerHours('12125551234', at, 'Asia/Kolkata')).toBe(false);
  });

  it('closed stages, hot stages and opt-out text', () => {
    expect(isClosedStage('lost', 'Anything')).toBe(true);
    expect(isClosedStage('open', 'Not Interested')).toBe(true);
    expect(isClosedStage('open', 'Known contact')).toBe(false);
    expect(isHotStage('Photos & Price Shared')).toBe(true);
    expect(isHotStage('Visit Planned')).toBe(true);
    expect(isHotStage('Not Interested')).toBe(false);
    expect(isHotStage('New')).toBe(false);
    expect(isHotStage('Disqualified')).toBe(false);
    expect(isHotStage('Qualified')).toBe(true);
    expect(isClosedStage('future', 'Future Nurture')).toBe(true);
    expect(isFallbackOptOutText('STOP')).toBe(true);
    expect(isFallbackOptOutText('bhai message mat bhejo')).toBe(true);
    expect(isFallbackOptOutText('abhi nahi chahiye')).toBe(true);
    expect(isFallbackOptOutText('please share price')).toBe(false);
  });

  it('classifies DoubleTick send errors', () => {
    expect(looksLikeNotOnWhatsapp('(#131026) Message undeliverable')).toBe(
      true,
    );
    expect(looksLikeWalletProblem('Insufficient wallet balance')).toBe(true);
    expect(looksLikeWalletProblem('Template not approved')).toBe(false);
  });

  it('bridge number: "" / null clear it, junk is rejected', () => {
    expect(normalizeBridgeInstanceId(undefined)).toBeUndefined();
    expect(normalizeBridgeInstanceId(null)).toBeNull();
    expect(normalizeBridgeInstanceId('')).toBeNull();
    expect(normalizeBridgeInstanceId('null')).toBeNull();
    expect(
      normalizeBridgeInstanceId('b41d965f-ccea-43d1-b18e-ba73845fe14f'),
    ).toBe('b41d965f-ccea-43d1-b18e-ba73845fe14f');
    expect(() => normalizeBridgeInstanceId('abc')).toThrow();
  });
});
