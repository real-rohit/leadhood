/**
 * Chat brain v3, F5: load a REVIEWED new-AI setup (scripts/ai-eval/seed/<workspace>/*.json) into one
 * workspace as its live agent version + settings.chatBrainV3Brain. Writes a backup row first
 * (table brain_v3_setup_backups), prints the undo, and refuses a workspace that already has a live
 * version unless --replace. It never switches chat brain v3 on: mode and share stay the owner's.
 *
 * Dry run by default (prints the plan). On a non-local database it also needs --prod.
 *
 *   # local
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-load-setup.js \
 *     --org <id> --seed-dir ../scripts/ai-eval/seed/<workspace> [--replace] [--apply]
 *   # one JSON file for the server (the seed files in one object)
 *   node dist-tmp/src/scripts/brain-v3-load-setup.js --seed-dir <dir> --print-bundle > bundle.json
 *   # prod (the planner, after the owner's OK): pipe the bundle into the backend container
 *   ssh aws 'C=$(sudo docker ps --format "{{.Names}}" | grep w4awof7qrtcadhxxfmmagjhh | head -1); \
 *     sudo docker exec -i $C node dist/src/scripts/brain-v3-load-setup.js --org <id> --bundle - --prod --apply' < bundle.json
 *   # undo (prints after every load)
 *   ... brain-v3-load-setup.js --org <id> --undo <backupId> [--prod]
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import {
  loadSetup,
  planSetupLoad,
  undoSetup,
  type SetupSeedBundle,
} from '../modules/ai/brain-v3/setup/setup-loader.util.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

function readBundle(): SetupSeedBundle {
  const dir = arg('seed-dir');
  if (dir) {
    const read = (f: string) => JSON.parse(readFileSync(resolve(dir, f), 'utf8'));
    return {
      briefing: read('briefing.json'),
      handbook: read('handbook.json'),
      businessFacts: read('business-facts.json'),
      hardLimits: read('hard-limits.json'),
      teamContacts: existsSync(resolve(dir, 'team-contacts.json')) ? read('team-contacts.json') : { contacts: [] },
    };
  }
  const file = arg('bundle');
  if (!file) throw new Error('Pass --seed-dir <dir> or --bundle <file|->');
  return JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'));
}

async function main() {
  if (flag('print-bundle')) {
    const b = readBundle();
    process.stdout.write(JSON.stringify(b));
    return;
  }
  const org = arg('org');
  if (!org) throw new Error('Pass --org <workspace id>');
  const url = process.env.DATABASE_URL || '';
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
  if (!url) throw new Error('DATABASE_URL is not set');
  if (!local && !flag('prod'))
    throw new Error('DATABASE_URL is not a local database. Add --prod only with the owner\'s OK.');
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const undo = arg('undo');
    if (undo) {
      const r = await undoSetup(sql, org, undo);
      console.log(JSON.stringify({ ok: true, ...r }, null, 1));
      return;
    }
    const plan = planSetupLoad(readBundle(), org);
    const [live] = await sql`select id, version_no from agent_versions where organization_id = ${org} and status = 'live' limit 1`;
    console.log(
      JSON.stringify(
        {
          org,
          database: local ? 'local' : 'NOT LOCAL',
          plan: plan.summary,
          briefingChars: plan.briefing.length,
          liveVersion: live ? `v${live.version_no} ${live.id}` : null,
          replace: flag('replace'),
        },
        null,
        1,
      ),
    );
    if (live && !flag('replace')) {
      console.error('Refusing: this workspace already has a live AI version. Pass --replace to swap it.');
      process.exitCode = 2;
      return;
    }
    if (!flag('apply')) {
      console.log('Dry run. Pass --apply to write.');
      return;
    }
    const r = await loadSetup(sql, org, plan, { replace: flag('replace'), note: arg('note') });
    console.log(JSON.stringify({ ok: true, ...r }, null, 1));
    console.log(`Undo: node dist/src/scripts/brain-v3-load-setup.js ${r.undo}${local ? '' : ' --prod'}`);
    console.log('Chat brain v3 mode / share are unchanged: switch shadow or live in Settings → AI.');
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
