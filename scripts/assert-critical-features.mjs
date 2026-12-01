#!/usr/bin/env node
/**
 * Fails if critical product surfaces are missing from the working tree.
 * Run after merges / worktree switches: node scripts/assert-critical-features.mjs
 */
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const required = [
  'frontend/src/app/dashboard/photo-gallery/page.tsx',
  'frontend/src/services/photo-gallery.service.ts',
  'mobile/lib/features/gallery/photo_gallery_screen.dart',
  'mobile/lib/features/performance/daily_target_commit_dialog.dart',
  'mobile/lib/features/inbox/chat_screen.dart',
  'frontend/src/app/dashboard/inbox/page.tsx',
];

const missing = required.filter((rel) => !existsSync(join(root, rel)));

if (missing.length) {
  console.error('Critical features missing from working tree:');
  for (const m of missing) console.error(`  - ${m}`);
  console.error(
    '\nThis usually means an old worktree/branch, not that git deleted the feature.',
  );
  process.exit(1);
}

console.log(`OK — ${required.length} critical feature paths present.`);
