import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AssistantWatchService } from './assistant-watch.service.js';

/** A fake organizations row whose `settings` jsonb the service reads and merges into. */
function setup(savedSettings: Record<string, unknown> | null) {
  const row = { settings: savedSettings };
  const written: unknown[] = [];
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [row],
        }),
      }),
    }),
    update: () => ({
      set: (values: { settings: unknown }) => ({
        where: async () => {
          written.push(values.settings);
        },
      }),
    }),
  };
  const service = new AssistantWatchService(
    { db } as any,
    { getClient: () => ({ incr: async () => 1 }) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, written };
}

/** The `{ assistantWatch: … }` object the service appended to settings (the `||` jsonb merge). */
function writtenWatch(written: unknown[]): Record<string, unknown> {
  const chunks = (written[0] as { queryChunks: unknown[] }).queryChunks;
  const json = chunks.find((c) => typeof c === 'string' && c.startsWith('{"assistantWatch"')) as string | undefined;
  if (json) return JSON.parse(json).assistantWatch;
  // drizzle keeps bound values as params; find the one carrying our object
  const param = chunks.find(
    (c) => typeof c === 'object' && c !== null && typeof (c as { value?: unknown }).value === 'string'
      && ((c as { value: string }).value).startsWith('{"assistantWatch"'),
  ) as { value: string } | undefined;
  expect(param).toBeDefined();
  return JSON.parse(param!.value).assistantWatch;
}

describe('AssistantWatchService settings', () => {
  it('fills the budget defaults when nothing is saved', async () => {
    const { service } = setup(null);
    const s = await service.getSettings('org');
    expect(s.assistantDailyUsd).toBe(2.5);
    expect(s.memberDailyBudgetUsd).toBe(0.4);
    expect(s.enabled).toBe(true);
  });

  it('merges only the given keys onto the saved object (definedOnly)', async () => {
    const { service, written } = setup({
      assistantWatch: { enabled: false, hotReplyMinutes: 30, assistantDailyUsd: 1.5, futureKey: 'kept' },
    });
    const next = await service.updateSettings('org', 'owner', {
      memberDailyBudgetUsd: 0.25,
      escalateAfterMinutes: undefined,
      enabled: undefined,
    });
    expect(next.enabled).toBe(false); // undefined in the patch = untouched
    expect(next.hotReplyMinutes).toBe(30);
    expect(next.assistantDailyUsd).toBe(1.5);
    expect(next.memberDailyBudgetUsd).toBe(0.25);
    expect(next.escalateAfterMinutes).toBe(60); // default, not wiped to null

    const saved = writtenWatch(written);
    expect(saved.futureKey).toBe('kept'); // unknown keys survive the merge
    expect(saved.memberDailyBudgetUsd).toBe(0.25);
    expect(saved.enabled).toBe(false);
  });

  it('refuses a negative budget and rounds to two decimals', async () => {
    const { service } = setup({ assistantWatch: {} });
    await expect(service.updateSettings('org', 'admin', { assistantDailyUsd: -3 })).rejects.toBeInstanceOf(BadRequestException);
    const next = await service.updateSettings('org', 'admin', { memberDailyBudgetUsd: 0.123456 });
    expect(next.assistantDailyUsd).toBe(2.5); // unset → default
    expect(next.memberDailyBudgetUsd).toBe(0.12);
  });

  it('only the owner or an admin can change the settings', async () => {
    const { service, written } = setup({});
    await expect(service.updateSettings('org', 'agent', { enabled: false })).rejects.toBeInstanceOf(ForbiddenException);
    expect(written).toHaveLength(0);
  });
});
