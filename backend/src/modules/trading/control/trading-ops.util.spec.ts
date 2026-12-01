import { BadRequestException } from '@nestjs/common';
import { parseTradingOpsPatch, resolveTradingOps } from './trading-ops.util';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('tradingOps settings', () => {
  it('fills defaults: brief on at 09:00, no transporters', () => {
    expect(resolveTradingOps(undefined)).toEqual({ briefEnabled: true, briefHour: 9, transporterLeadIds: [], lastBriefDay: null });
  });

  it('keeps stored values and drops bad ids', () => {
    expect(resolveTradingOps({ briefEnabled: false, briefHour: 18, transporterLeadIds: [A, 'x', A, B], lastBriefDay: '2026-11-17' })).toEqual({
      briefEnabled: false,
      briefHour: 18,
      transporterLeadIds: [A, B],
      lastBriefDay: '2026-11-17',
    });
    expect(resolveTradingOps({ briefHour: 24 }).briefHour).toBe(9);
  });

  it('patch takes only the sent fields and never lastBriefDay', () => {
    expect(parseTradingOpsPatch({ briefHour: 7, lastBriefDay: 'x' })).toEqual({ briefHour: 7 });
    expect(parseTradingOpsPatch({ transporterLeadIds: [A, A] })).toEqual({ transporterLeadIds: [A] });
  });

  it('patch refuses wrong values', () => {
    expect(() => parseTradingOpsPatch({ briefHour: 9.5 })).toThrow(BadRequestException);
    expect(() => parseTradingOpsPatch({ briefEnabled: 'yes' })).toThrow(BadRequestException);
    expect(() => parseTradingOpsPatch({ transporterLeadIds: ['nope'] })).toThrow(BadRequestException);
    expect(() => parseTradingOpsPatch({ transporterLeadIds: Array.from({ length: 11 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`) })).toThrow(
      BadRequestException,
    );
  });
});
