/**
 * Pure unit tests for the AI Agent top bar reveal (headroom.ts). No browser, no server:
 * `npx playwright test tests/agent-headroom.unit.spec.ts`.
 */
import { expect, test } from '@playwright/test';
import { nextHeadroom, type HeadroomState } from '../src/components/assistant/headroom';

const shown: HeadroomState = { hidden: false, pinned: false };
const BAR = 140;

test('near the top the bar is shown and not pinned', () => {
  expect(nextHeadroom({ hidden: true, pinned: true }, 40, 300, BAR)).toEqual(shown);
});

test('scrolling down past the bar hides it; any scroll up brings it back', () => {
  const down = nextHeadroom(shown, 900, 600, BAR);
  expect(down).toEqual({ hidden: true, pinned: true });
  const up = nextHeadroom(down, 880, 900, BAR);
  expect(up).toEqual({ hidden: false, pinned: true });
});

test('jitter under the slack keeps the state (same object)', () => {
  const s: HeadroomState = { hidden: true, pinned: true };
  expect(nextHeadroom(s, 903, 900, BAR)).toBe(s);
});

test('focus inside the bar keeps it shown while scrolling down', () => {
  expect(nextHeadroom(shown, 900, 600, BAR, true)).toEqual({ hidden: false, pinned: true });
});
