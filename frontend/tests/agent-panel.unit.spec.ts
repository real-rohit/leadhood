/**
 * Pure unit tests for the AI Agent page side panel: hire-from-chat intent, the capabilities
 * catalogue (who sees what, every text in three languages) and the AI team status chip.
 * No browser, no server: `npx playwright test tests/agent-panel.unit.spec.ts` (owner decision: no vitest).
 */
import { expect, test } from '@playwright/test';
import { parseHireIntent } from '../src/components/assistant/side/hireIntent';
import {
  CAPABILITIES,
  CAPABILITY_AREAS,
  capAreaKey,
  capPromptKey,
  capTitleKey,
  capabilityGroups,
} from '../src/components/assistant/side/capabilities';
import { employeeChip } from '../src/components/assistant/side/employeeChip';
import { MESSAGES as PANEL } from '../src/i18n/app/webAgentPanel';

test.describe('hire from the chat', () => {
  test('the owner example opens the follow-up desk', () => {
    expect(
      parseHireIntent('hire an employee who follows up on cold leads'),
    ).toEqual({ role: 'followup_desk', name: null });
  });

  test('roles from the wording, supervisor by default', () => {
    expect(
      parseHireIntent('Hire an AI employee to audit our chats')?.role,
    ).toBe('quality_auditor');
    expect(parseHireIntent('Hire someone for order dispatch')?.role).toBe(
      'order_desk',
    );
    expect(
      parseHireIntent('hire an AI supervisor for my sales team')?.role,
    ).toBe('sales_supervisor');
    expect(parseHireIntent('Hire an AI employee')?.role).toBe(
      'sales_supervisor',
    );
    expect(
      parseHireIntent('create an AI employee that chases follow-ups')?.role,
    ).toBe('followup_desk');
  });

  test('Hinglish and Hindi', () => {
    expect(
      parseHireIntent(
        'Ek AI employee hire karo jo cold leads ka follow-up kare',
      )?.role,
    ).toBe('followup_desk');
    expect(parseHireIntent('ek employee rakho jo order dekhe')?.role).toBe(
      'order_desk',
    );
    expect(
      parseHireIntent('एक AI कर्मचारी रखो जो ठंडी लीड का फ़ॉलो-अप करे')?.role,
    ).toBe('followup_desk');
  });

  test('a name after "named" / "called"', () => {
    expect(
      parseHireIntent(
        'Hire an AI employee named Riya to follow up on cold leads',
      ),
    ).toEqual({ role: 'followup_desk', name: 'Riya' });
  });

  test('ordinary work and a "no" never open the wizard', () => {
    for (const text of [
      'Show my hot leads from this week',
      'Create a task for employee Ramesh',
      'Set a follow-up for tomorrow 11 am with Sharma',
      "Don't hire anyone yet",
      'employee mat rakho abhi',
      'How many employees do we have?',
      '',
    ]) {
      expect(parseHireIntent(text), text).toBeNull();
    }
  });
});

test.describe('capabilities catalogue', () => {
  const viewer = { canDirect: false, isOwner: false, canHire: false };

  test('every item and area has a title and prompt in English, Hinglish and Hindi', () => {
    const msgs = PANEL as Record<
      string,
      { english: string; hinglish: string; hindi: string }
    >;
    const keys = [
      ...CAPABILITIES.flatMap((c) => [capTitleKey(c), capPromptKey(c)]),
      ...CAPABILITY_AREAS.map(capAreaKey),
    ];
    for (const k of keys) {
      const e = msgs[k];
      expect(e, k).toBeTruthy();
      expect(e.english.trim().length, k).toBeGreaterThan(0);
      expect(e.hinglish.trim().length, k).toBeGreaterThan(0);
      expect(e.hindi.trim().length, k).toBeGreaterThan(0);
    }
  });

  test('a member sees no team items and can ask the boss', () => {
    const items = capabilityGroups(viewer).flatMap((g) =>
      g.items.map((c) => `${c.area}.${c.key}`),
    );
    expect(items).not.toContain('team.pulse');
    expect(items).not.toContain('team.hire');
    expect(items).toContain('memory.askBoss');
    expect(capabilityGroups(viewer).map((g) => g.area)).not.toContain('team');
  });

  test('the owner sees the team and hiring, not Ask the boss', () => {
    const items = capabilityGroups({
      canDirect: true,
      isOwner: true,
      canHire: true,
    }).flatMap((g) => g.items.map((c) => `${c.area}.${c.key}`));
    expect(items).toEqual(
      expect.arrayContaining(['team.pulse', 'team.instruct', 'team.hire']),
    );
    expect(items).not.toContain('memory.askBoss');
  });

  test('the hire example is read as a hire', () => {
    expect(
      parseHireIntent(PANEL['webAgentPanel.cap.team.hire.prompt'].english)
        ?.role,
    ).toBe('followup_desk');
    expect(
      parseHireIntent(PANEL['webAgentPanel.cap.team.hire.prompt'].hinglish)
        ?.role,
    ).toBe('followup_desk');
    expect(
      parseHireIntent(PANEL['webAgentPanel.cap.team.hire.prompt'].hindi)?.role,
    ).toBe('followup_desk');
  });

  test('other examples are not read as a hire', () => {
    for (const c of CAPABILITIES.filter((x) => x.key !== 'hire')) {
      expect(parseHireIntent((PANEL as Record<string, { english: string }>)[capPromptKey(c)].english), c.key).toBeNull();
    }
  });
});

test.describe('AI team status chip', () => {
  test('paused wins, then shadow, else live', () => {
    expect(employeeChip('paused', { phase: 'shadow', stoppedAt: null })).toBe(
      'paused',
    );
    expect(
      employeeChip('active', {
        phase: 'live',
        stoppedAt: '2026-11-10T10:00:00Z',
      }),
    ).toBe('paused');
    expect(employeeChip('active', { phase: 'shadow', stoppedAt: null })).toBe(
      'shadow',
    );
    expect(employeeChip('active', { phase: 'live', stoppedAt: null })).toBe(
      'live',
    );
    expect(employeeChip('active', null)).toBe('live');
  });
});
