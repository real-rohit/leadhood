/** Registry of setup helpers (playbooks), in order of value. */
import type { Playbook } from './playbook.types.js';
import { EVOLUTION_QR } from './catalog/evolution-qr.playbook.js';
import { GEMINI_KEY } from './catalog/gemini-key.playbook.js';
import { TEAM_MEMBERS } from './catalog/team-members.playbook.js';
import { META_EMBEDDED } from './catalog/meta-embedded.playbook.js';
import { IG_FB_PAGE } from './catalog/ig-fb-page.playbook.js';
import { YOUTUBE } from './catalog/youtube.playbook.js';
import { META_OWN_APP } from './catalog/meta-own-app.playbook.js';
import { CLAUDE_KEY } from './catalog/claude-key.playbook.js';
import { ADS_MANAGER_GUIDE, FB_FEED_GUIDE } from './catalog/guides.playbook.js';

export const PLAYBOOKS: readonly Playbook[] = [
  EVOLUTION_QR,
  GEMINI_KEY,
  TEAM_MEMBERS,
  META_EMBEDDED,
  IG_FB_PAGE,
  YOUTUBE,
  META_OWN_APP,
  CLAUDE_KEY,
  ADS_MANAGER_GUIDE,
  FB_FEED_GUIDE,
]
  .slice()
  .sort((a, b) => a.order - b.order);

export const PLAYBOOK_KEYS = PLAYBOOKS.map((p) => p.key);

export function playbookByKey(key: unknown): Playbook | null {
  return PLAYBOOKS.find((p) => p.key === key) ?? null;
}

export * from './playbook.types.js';
