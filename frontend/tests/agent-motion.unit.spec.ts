/**
 * Pure unit tests for the AI Agent motion layer (cosmetic plan C1–C3). No browser, no server:
 * `npx playwright test tests/agent-motion.unit.spec.ts` (owner decision: no vitest).
 */
import { expect, test } from '@playwright/test';
import { orbLoopPriority, resolveOrbState } from '../src/components/assistant/AgentOrb';
import { firstCelebration, SAME_EVENT_MS } from '../src/components/assistant/celebrate';
import { grantLoops, LOOP_PRIORITY, motionMs } from '../src/components/assistant/motion';
import { paceStep, splitWords } from '../src/components/assistant/pacer';
import { motion } from '../src/theme/tokens.generated';

test.describe('word pacer', () => {
  test('units join back to the same text', () => {
    for (const text of ['Hello, world! How are you?', 'Rate ₹85/sqft — ok?\nSecond line.', 'नमस्ते, आप कैसे हैं?', '  leading', '']) {
      expect(splitWords(text).join('')).toBe(text);
    }
  });

  test('spaces and punctuation stay with the word before them', () => {
    expect(splitWords('Hello, world!')).toEqual(['Hello, ', 'world!']);
  });

  test('one word per wordMs, never past the end', () => {
    expect(paceStep(0, 10, 12, 12)).toBe(1);
    expect(paceStep(0, 10, 36, 12)).toBe(3);
    expect(paceStep(9, 10, 500, 12)).toBe(10);
    expect(paceStep(3, 10, 5, 12)).toBe(3);
  });

  test('wordMs 0 (motion off) shows everything at once', () => {
    expect(paceStep(0, 400, 16, 0)).toBe(400);
  });

  test('a big backlog catches up within about a second', () => {
    let shown = 0;
    const total = 2000;
    let frames = 0;
    while (shown < total && frames < 200) {
      shown = paceStep(shown, total, 16, 12);
      frames++;
    }
    expect(shown).toBe(total);
    expect(frames * 16).toBeLessThan(1500);
  });
});

test.describe('loop budget', () => {
  test('at most max loops, highest priority first, earlier claim wins a tie', () => {
    const claims = [
      { id: 1, priority: LOOP_PRIORITY.idle },
      { id: 2, priority: LOOP_PRIORITY.strip },
      { id: 3, priority: LOOP_PRIORITY.orb },
      { id: 4, priority: LOOP_PRIORITY.strip },
    ];
    expect([...grantLoops(claims, 2)].sort()).toEqual([2, 3]);
    expect([...grantLoops(claims, 0)]).toEqual([]);
    expect(grantLoops(claims.slice(0, 1), 2).has(1)).toBe(true);
  });

  test('the token budget is 2', () => {
    expect(motion.loop.maxOnScreen).toBe(2);
  });
});

test.describe('orb state machine', () => {
  test('priority: listening > thinking > speaking > success > offline > alert > idle', () => {
    const all = { listening: true, busy: true, speaking: true, success: true, offline: true, alert: true };
    expect(resolveOrbState(all)).toBe('listening');
    expect(resolveOrbState({ ...all, listening: false })).toBe('thinking');
    expect(resolveOrbState({ speaking: true, success: true })).toBe('speaking');
    expect(resolveOrbState({ success: true, offline: true })).toBe('success');
    expect(resolveOrbState({ offline: true, alert: true })).toBe('offline');
    expect(resolveOrbState({ alert: true })).toBe('alert');
    expect(resolveOrbState({})).toBe('idle');
  });

  test('only live states and idle may loop', () => {
    expect(orbLoopPriority('thinking')).toBe('orb');
    expect(orbLoopPriority('listening')).toBe('orb');
    expect(orbLoopPriority('idle')).toBe('idle');
    expect(orbLoopPriority('success')).toBeNull();
    expect(orbLoopPriority('alert')).toBeNull();
    expect(orbLoopPriority('offline')).toBeNull();
  });
});

test.describe('celebration ladder', () => {
  test('the same event id celebrates once within the window, again after it', () => {
    const t0 = 1_000_000;
    expect(firstCelebration('call:lead-1', t0)).toBe(true);
    expect(firstCelebration('call:lead-1', t0 + 500)).toBe(false);
    expect(firstCelebration('call:lead-2', t0 + 500)).toBe(true);
    expect(firstCelebration('call:lead-1', t0 + SAME_EVENT_MS + 1)).toBe(true);
  });

  test('no id always celebrates', () => {
    expect(firstCelebration(undefined)).toBe(true);
    expect(firstCelebration(null)).toBe(true);
  });
});

test.describe('JS-timed durations follow the Animations setting', () => {
  test('off = 0 everywhere; less = no spatial tier; full = the tokens', () => {
    expect(motionMs('standard', 'off')).toBe(0);
    expect(motionMs('effects', 'off')).toBe(0);
    expect(motionMs('spatial', 'less')).toBe(0);
    expect(motionMs('spatialSlow', 'less')).toBe(0);
    expect(motionMs('standard', 'less')).toBe(motion.duration.standard);
    expect(motionMs('spatial', 'full')).toBe(motion.duration.spatial);
  });
});
