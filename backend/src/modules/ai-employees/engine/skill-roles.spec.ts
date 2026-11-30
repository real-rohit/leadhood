import {
  EMPLOYEE_TEMPLATES,
  EMPLOYEE_TEMPLATE_KEYS,
  normalizeDuties,
} from '../../assistant/assistant-employees.util.js';
import { EMPLOYEE_ROLES } from '../contracts.js';
import { EMPLOYEE_V2_ROLES } from '../grants/presets.js';
import { TOOL_TIERS } from '../policy/tool-tiers.js';
import {
  SKILL_ROLE_KEYS,
  SKILL_ROLE_PACKS,
  SKILL_ROLE_TEMPLATES,
} from './skill-roles.js';
import { TOOL_PACK_KEYS, toolPackFor } from './tool-packs.js';

describe('superpower roles (skill-roles.ts)', () => {
  it.each(SKILL_ROLE_KEYS)(
    '%s is a role, a template and a pack everywhere',
    (key) => {
      expect(EMPLOYEE_ROLES).toContain(key);
      expect(EMPLOYEE_V2_ROLES).toContain(key);
      expect(EMPLOYEE_TEMPLATE_KEYS).toContain(key);
      expect(TOOL_PACK_KEYS).toContain(key);
      expect(EMPLOYEE_TEMPLATES[key]).toBe(SKILL_ROLE_TEMPLATES[key]);
      expect(toolPackFor({ template: key })).toBe(SKILL_ROLE_PACKS[key]);
    },
  );

  it.each(SKILL_ROLE_KEYS)(
    '%s offers only real, tiered MCP tools, at most 30, no duplicates',
    (key) => {
      const pack = SKILL_ROLE_PACKS[key];
      expect(pack.length).toBeLessThanOrEqual(30);
      expect(new Set(pack).size).toBe(pack.length);
      for (const tool of pack)
        expect([
          tool,
          (TOOL_TIERS as Record<string, unknown>)[tool] !== undefined,
        ]).toEqual([tool, true]);
    },
  );

  it.each(SKILL_ROLE_KEYS)(
    '%s template is a valid hire: name, job, duties that pass normalizeDuties',
    (key) => {
      const t = SKILL_ROLE_TEMPLATES[key];
      expect(t.name).toBeTruthy();
      expect(t.title).toBeTruthy();
      expect(t.job.length).toBeGreaterThan(80);
      expect(normalizeDuties(t.duties)).toHaveLength(t.duties.length);
      expect(t.duties.some((d) => d.kind === 'report')).toBe(true);
    },
  );

  it('every tool a template names in its job or duties is in its own pack', () => {
    for (const key of SKILL_ROLE_KEYS) {
      const t = SKILL_ROLE_TEMPLATES[key];
      const text = [t.job, ...t.duties.map((d) => d.text ?? '')].join(' ');
      const named = [...text.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)]
        .map((m) => m[1])
        .filter(
          (n) => (TOOL_TIERS as Record<string, unknown>)[n] !== undefined,
        );
      for (const n of named)
        expect([key, n, SKILL_ROLE_PACKS[key].includes(n)]).toEqual([
          key,
          n,
          true,
        ]);
    }
  });

  it('the Payment Collector gets the new collection tools; customer sends and money writes stay gated tiers', () => {
    const pack = SKILL_ROLE_PACKS.collections_desk;
    expect(pack).toEqual(
      expect.arrayContaining([
        'get_payment_dues',
        'draft_payment_reminder',
        'check_gstin',
      ]),
    );
    const tier = (n: string) => TOOL_TIERS[n]?.[0] ?? -1;
    expect(tier('get_payment_dues')).toBe(0);
    expect(tier('send_message')).toBeGreaterThanOrEqual(3);
    expect(tier('add_proforma_payment')).toBeGreaterThanOrEqual(3);
  });
});
