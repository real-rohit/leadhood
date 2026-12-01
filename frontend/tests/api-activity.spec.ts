import { expect, test } from '@playwright/test';
import {
  trackApiRequest,
  useApiActivityStore,
} from '../src/store/api-activity.store';

test.beforeEach(() => {
  useApiActivityStore.setState({ pendingRequests: 0 });
});

test('stays busy until every overlapping request finishes', async () => {
  let finishFirst!: (value: string) => void;
  let finishSecond!: (value: string) => void;
  const first = trackApiRequest(
    () =>
      new Promise<string>((resolve) => {
        finishFirst = resolve;
      }),
  );
  const second = trackApiRequest(
    () =>
      new Promise<string>((resolve) => {
        finishSecond = resolve;
      }),
  );
  expect(useApiActivityStore.getState().pendingRequests).toBe(2);
  finishFirst('first');
  expect(await first).toBe('first');
  expect(useApiActivityStore.getState().pendingRequests).toBe(1);
  finishSecond('second');
  expect(await second).toBe('second');
  expect(useApiActivityStore.getState().pendingRequests).toBe(0);
});

for (const name of ['Error', 'CanceledError', 'AbortError']) {
  test(`clears activity and preserves ${name} failures`, async () => {
    const error = new Error('request failed');
    error.name = name;
    const result = trackApiRequest(async () => {
      throw error;
    });
    await expect(result).rejects.toBe(error);
    expect(useApiActivityStore.getState().pendingRequests).toBe(0);
  });
}

test('cleans up when starting a request throws synchronously', async () => {
  const error = new Error('request setup failed');
  await expect(
    trackApiRequest(() => {
      throw error;
    }),
  ).rejects.toBe(error);
  expect(useApiActivityStore.getState().pendingRequests).toBe(0);
});
