import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * AI Employees v1 is gone (2026-11-11): no phase 'v1', no v1 runner, no upgrade flow. This walks the
 * code that could bring it back (backend AI employee / assistant / MCP modules, the web app, the
 * Flutter app) and fails on any of it. Specs and migrations are history and are skipped.
 */
const ROOT = path.resolve(__dirname, '../../../..');
const DIRS = ['backend/src/modules/ai-employees', 'backend/src/modules/assistant', 'backend/src/modules/mcp', 'frontend/src/components/assistant', 'frontend/src/services', 'frontend/src/i18n/app', 'frontend/src/components/mcp-hints', 'mobile/lib/features/assistant'];
const FORBIDDEN: Array<[string, RegExp]> = [
  ["phase value 'v1'", /phase\b[^\n;]{0,40}['"]v1['"]|['"]v1['"]\s*\|\s*['"]shadow['"]/],
  ['v1 hold adapter', /\b(createV1|pendingV1|claimV1|V1_HOLD_TTL_MS|V1Hold)\b/],
  ['v1 runner', /\b(importLegacyHolds|buildEmployeeTools|employeeWritePolicy|EMPLOYEE_ACT_TOOLS|EMPLOYEE_SUGGEST_ONLY_TOOLS|employeeSystemPrompt|dutyPrompt)\b/],
  ['upgrade flow', /\b(upgradeToV2|upgrade_ai_employee_to_v2|UpgradeEmployeeToV2Dto)\b|upgrade-v2|webEmployeesV2\.(phase\.v1|upgrade)/],
  ['old tool switches', /tools\??\.(suggest|act)\b/],
];

function files(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(rel));
    else if (/\.(ts|tsx|dart)$/.test(entry.name) && !/\.(spec|test)\.tsx?$|_test\.dart$|\.fixture\.ts$/.test(entry.name)) out.push(rel);
  }
  return out;
}

describe('AI Employees: no v1 left', () => {
  it('no code names the v1 phase, runner, hold adapter, tool switches or upgrade flow', () => {
    const scanned = DIRS.flatMap(files);
    expect(scanned.length).toBeGreaterThan(20);
    const hits: string[] = [];
    for (const rel of scanned) {
      const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
      lines.forEach((line, i) => {
        for (const [what, re] of FORBIDDEN) if (re.test(line)) hits.push(`${rel}:${i + 1} ${what}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('EmployeePhase is shadow | live', () => {
    const contracts = fs.readFileSync(path.join(ROOT, 'backend/src/modules/ai-employees/contracts.ts'), 'utf8');
    expect(contracts).toMatch(/export type EmployeePhase = 'shadow' \| 'live';/);
  });
});
