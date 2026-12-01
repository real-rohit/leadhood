import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  LOOKUP_RECENT_DEFAULT,
  LOOKUP_RECENT_MAX,
  coerceLookupPayloadToSubmissionIds,
  collectAnswerPullLoads,
  collectLookupSearchKeys,
  finalizeLookupPayload,
  collectLookupShownAnswers,
  formatLookupOptionLabel,
  lookupAnswerStorageKeys,
  lookupOptionBounds,
  payloadMeetsSizeMins,
  payloadTextEquals,
  preferPulledAnswerLabel,
} from './lookup-answer-pull.util.js';

const SUB_ID = '11111111-1111-4111-8111-111111111111';
const REF_FORM = '22222222-2222-4222-8222-222222222222';

function lookupField(
  extra: Partial<OpsFieldDefinition> = {},
): OpsFieldDefinition {
  return {
    key: 'vendor',
    label: 'Vendor',
    type: 'lookup',
    referenceFormId: REF_FORM,
    ...extra,
  };
}

describe('lookup answer pull', () => {
  const plain = { vendor: SUB_ID, note: 'keep' };

  it('(a) flag off — lookup payload and list bounds stay the current submission-link behavior', () => {
    const fields = [lookupField({ pullAnswerFromKey: 'qty', lookupRecentLimit: 7 })];
    const out = finalizeLookupPayload({
      answerPullOn: false,
      fields,
      validatedPayload: plain,
      sources: new Map([
        [SUB_ID, { formId: REF_FORM, payload: { qty: 12 } }],
      ]),
    });
    expect(out).toBe(plain);
    expect(out.vendor).toBe(SUB_ID);
    expect(lookupOptionBounds(false, 7)).toEqual({ fetch: 7, shown: 7 });
    expect(lookupOptionBounds(false, undefined)).toEqual({});
    expect(coerceLookupPayloadToSubmissionIds(fields, plain)).toBe(plain);
  });

  it('(b) flag on with a pull question and custom count — link stays and the answer is copied', () => {
    const fields = [
      lookupField({ pullAnswerFromKey: 'qty', lookupRecentLimit: 12 }),
    ];
    const bounds = lookupOptionBounds(true, fields[0].lookupRecentLimit);
    expect(bounds).toEqual({ fetch: 12, shown: 12 });

    const out = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: plain,
      sources: new Map([
        [SUB_ID, { formId: REF_FORM, payload: { qty: 0, other: 'ignore' } }],
      ]),
    });
    expect(out.note).toBe('keep');
    expect(out.vendor).toEqual({
      submissionId: SUB_ID,
      value: 0,
      pullStatus: 'ok',
    });
    expect(collectAnswerPullLoads(fields, plain)).toEqual([
      { submissionId: SUB_ID, referenceFormId: REF_FORM },
    ]);
    const slotted = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: { vendor_1: SUB_ID, vendor_1__filter: 'Alaska White' },
      sources: new Map([[SUB_ID, { formId: REF_FORM, payload: { qty: 'B-15' } }]]),
    });
    expect(slotted.vendor_1).toEqual({
      submissionId: SUB_ID,
      value: 'B-15',
      pullStatus: 'ok',
    });
    expect(slotted.vendor_1__filter).toBe('Alaska White');
    expect(lookupAnswerStorageKeys('vendor', { vendor_1: SUB_ID, vendor_1__filter: 'x' })).toEqual([
      'vendor_1',
    ]);
    const siblingKeys = new Set(['new_field', 'new_field_2', 'new_field_4', 'new_field_5']);
    expect(
      lookupAnswerStorageKeys(
        'new_field',
        {
          new_field: SUB_ID,
          new_field_2: '2026-10-29T11:11:00.000Z',
          new_field_4: '32',
          new_field_5: '21 Blade',
          new_field_1: SUB_ID,
        },
        siblingKeys,
      ),
    ).toEqual(['new_field', 'new_field_1']);
    expect(preferPulledAnswerLabel('old label', false)).toBe('No');
    expect(preferPulledAnswerLabel('Slab A — 4 · yesterday', { nested: true })).toBe(
      'Slab A — 4 · yesterday',
    );
    expect(
      preferPulledAnswerLabel('101 · 9/14/2026, 3:49:28 PM', 106, new Date('2026-09-14T10:19:00Z')),
    ).toBe('106');
    expect(preferPulledAnswerLabel('fallback · date', '  105  ')).toBe('105');
    expect(
      formatLookupOptionLabel({
        payload: {
          new_field_4: {
            value: '8/4565',
            pullStatus: 'ok',
            submissionId: SUB_ID,
          },
        },
        primaryKey: 'new_field_4',
        fallback: '12 — 2 · date',
      }),
    ).toBe('8/4565');
    expect(
      formatLookupOptionLabel({
        payload: { length_1: 10, width_1: 5 },
        extraKeys: ['length', 'width'],
        fallback: 'x',
      }),
    ).toBe('10 - 5');
    expect(
      collectLookupShownAnswers({
        payload: { block_number: '106', height: 2, width: 3, length: 4 },
        keys: ['height', 'width', 'length'],
        fieldLabels: { height: 'Height', width: 'Width', length: 'Length' },
      }),
    ).toEqual([
      { key: 'height', label: 'Height', value: '2' },
      { key: 'width', label: 'Width', value: '3' },
      { key: 'length', label: 'Length', value: '4' },
    ]);
  });

  it('(c) flag on but pull question unset — submission-link only, default recent count unused on the payload', () => {
    const fields = [lookupField({ lookupRecentLimit: 9 })];
    const out = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: plain,
      sources: new Map([
        [SUB_ID, { formId: REF_FORM, payload: { qty: 4 } }],
      ]),
    });
    expect(out).toBe(plain);
    expect(out.vendor).toBe(SUB_ID);
    expect(collectAnswerPullLoads(fields, plain)).toEqual([]);
    expect(lookupOptionBounds(true, undefined)).toEqual({});
    expect(lookupOptionBounds(true, fields[0].lookupRecentLimit)).toEqual({
      fetch: 9,
      shown: 9,
    });
    expect(lookupOptionBounds(true, 10000)).toEqual({
      fetch: LOOKUP_RECENT_MAX,
      shown: LOOKUP_RECENT_MAX,
    });
  });

  it('search keys prefer pull/label fields instead of every payload key', () => {
    const source: OpsFieldDefinition[] = [
      { key: 'block_no', label: 'Block', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
    ];
    expect(collectLookupSearchKeys(source, ['block_no', 'height'])).toEqual([
      'block_no',
      'height',
    ]);
    expect(collectLookupSearchKeys(source, [null])).toEqual(['block_no', 'email']);
  });

  it('(d) missing source or renamed question fails safe without throwing', () => {
    const fields = [lookupField({ pullAnswerFromKey: 'gone' })];
    const missingQuestion = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: plain,
      sources: new Map([
        [SUB_ID, { formId: REF_FORM, payload: { other: 'still here' } }],
      ]),
    });
    expect(missingQuestion.vendor).toEqual({
      submissionId: SUB_ID,
      value: null,
      pullStatus: 'question_missing',
    });

    const missingSource = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: plain,
      sources: new Map(),
    });
    expect(missingSource.vendor).toEqual({
      submissionId: SUB_ID,
      value: null,
      pullStatus: 'source_unavailable',
    });

    const wrongForm = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: plain,
      sources: new Map([
        [SUB_ID, { formId: '33333333-3333-4333-8333-333333333333', payload: { gone: 1 } }],
      ]),
    });
    expect(wrongForm.vendor).toEqual({
      submissionId: SUB_ID,
      value: null,
      pullStatus: 'source_unavailable',
    });

    const stored = {
      vendor: {
        submissionId: SUB_ID,
        value: 'old',
        pullStatus: 'ok' as const,
      },
    };
    expect(coerceLookupPayloadToSubmissionIds(fields, stored).vendor).toBe(SUB_ID);
  });

  it('copies any stored answer type the owner picked, including empty and false', () => {
    const file = [{ fileName: 'photo.png', storageKey: 'k', mimeType: 'image/png' }];
    const fields = [lookupField({ pullAnswerFromKey: 'shot' })];
    const out = finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: plain,
      sources: new Map([[SUB_ID, { formId: REF_FORM, payload: { shot: file } }]]),
    });
    expect(out.vendor).toEqual({
      submissionId: SUB_ID,
      value: file,
      pullStatus: 'ok',
    });

    const blank = finalizeLookupPayload({
      answerPullOn: true,
      fields: [lookupField({ pullAnswerFromKey: 'flag' })],
      validatedPayload: plain,
      sources: new Map([[SUB_ID, { formId: REF_FORM, payload: { flag: false } }]]),
    });
    expect(blank.vendor).toEqual({
      submissionId: SUB_ID,
      value: false,
      pullStatus: 'ok',
    });
  });

  it('matches quality text and min sizes on a block payload', () => {
    const payload = { quality: 'Botticino', length: '80', width: 64, height: 57 };
    expect(payloadTextEquals(payload, 'quality', 'botticino')).toBe(true);
    expect(payloadMeetsSizeMins(payload, [{ key: 'length', min: 80 }, { key: 'width', min: 60 }])).toBe(
      true,
    );
    expect(payloadMeetsSizeMins(payload, [{ key: 'length', min: 90 }])).toBe(false);
  });
});
