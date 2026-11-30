import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The P2 seed files (scripts/ai-eval/seed/<org>/) → the object stored in
 * organizations.settings.chatBrainV3Brain. Same shape as scripts/ai-eval/brain-v3-seed-config.mjs.
 */
export function loadSeedBrainSettings(seedDir: string): {
  organizationId: string;
  brain: Record<string, unknown>;
} {
  const read = (f: string) =>
    JSON.parse(readFileSync(resolve(seedDir, f), 'utf8'));
  const briefing = read('briefing.json');
  const handbook = read('handbook.json');
  const limits = read('hard-limits.json');
  // F2: the business's own team numbers (the only numbers a reply may give out). Optional file.
  const team = existsSync(resolve(seedDir, 'team-contacts.json'))
    ? read('team-contacts.json')
    : { contacts: [] };
  const text = String(briefing.text || '').trim();
  if (!text) throw new Error(`No briefing text in ${seedDir}/briefing.json`);
  return {
    organizationId: String(briefing.organization_id || ''),
    brain: {
      briefing: text,
      hardPolicySummary: (limits.limits || [])
        .map((l: any) => `- ${String(l.rule || '').trim()}`)
        .filter((l: string) => l.length > 2)
        .join('\n'),
      handbook: (handbook.topics || []).map((t: any) => ({
        topic: t.topic,
        title: t.title || t.topic,
        body: t.body,
      })),
      examples: [],
      teamContacts: (team.contacts || []).filter((c: any) => c && c.phone),
      source: `p2-seed-v${briefing.version ?? 1}`,
      versionId: `p2-seed-v${briefing.version ?? 1}:${briefing.exported_at || 'unknown'}`,
    },
  };
}
