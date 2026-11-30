import { FollowupsWorker } from '../workers/followups.worker.js';

/** Fake db: each awaited select chain resolves the next queued result, in order. */
function workerWith(results: unknown[][]) {
  const queue = [...results];
  const calls = { selects: 0 };
  const chain: any = {};
  for (const m of ['from', 'where', 'orderBy', 'limit', 'offset'])
    chain[m] = () => chain;
  chain.then = (
    resolve: (v: unknown) => unknown,
    reject: (e: unknown) => unknown,
  ) => Promise.resolve(queue.shift() ?? []).then(resolve, reject);
  const worker = Object.create(FollowupsWorker.prototype);
  worker.db = {
    db: {
      select: () => {
        calls.selects++;
        return chain;
      },
    },
  };
  const check = (id = 'conv-1'): Promise<boolean> =>
    worker.onlyAutoRepliesFromCustomer(id);
  return { check, calls };
}

const bot = {
  content: 'Thank you for contacting Sharma Marbles! How can we help you?',
};
const person = { content: 'Bhai Alaska granite ka rate batao' };
const page = (n: number, row: { content: string }) =>
  Array.from({ length: n }, () => row);

describe('FollowupsWorker.onlyAutoRepliesFromCustomer', () => {
  it('a chat where the customer never wrote is not "only auto-replies"', async () => {
    const { check } = workerWith([[]]);
    await expect(check()).resolves.toBe(false);
  });

  it('every message flagged as an auto-reply (none left unflagged) → true', async () => {
    const { check } = workerWith([[{ id: 'm1' }], []]);
    await expect(check()).resolves.toBe(true);
  });

  it('unflagged old history that matches the bot patterns → true', async () => {
    const { check } = workerWith([[{ id: 'm1' }], [bot, bot]]);
    await expect(check()).resolves.toBe(true);
  });

  it('a person wrote once → false', async () => {
    const { check } = workerWith([[{ id: 'm1' }], [bot, person, bot]]);
    await expect(check()).resolves.toBe(false);
  });

  it('a person buried under more than 200 bot messages is still found (no fixed cap)', async () => {
    const { check, calls } = workerWith([
      [{ id: 'm1' }],
      page(200, bot),
      page(200, bot),
      [bot, person],
    ]);
    await expect(check()).resolves.toBe(false);
    expect(calls.selects).toBe(4);
  });

  it('no conversation id → false without a query', async () => {
    const { check, calls } = workerWith([]);
    await expect(check('')).resolves.toBe(false);
    expect(calls.selects).toBe(0);
  });
});
