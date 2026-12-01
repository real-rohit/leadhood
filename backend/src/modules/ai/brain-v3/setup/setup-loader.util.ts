/**
 * Chat brain v3, F5: the prod-safe loader for a REVIEWED setup draft (the seed files in
 * scripts/ai-eval/seed/<workspace>/). It writes agent version N (live) + settings.chatBrainV3Brain,
 * after a backup row, and refuses a workspace that already has a live version unless told to replace it.
 * It never changes the chat brain v3 mode or share of chats (the owner does, in AI settings).
 *
 * `loadSetup` / `undoSetup` take a postgres.js client (the CLI backend/src/scripts/brain-v3-load-setup.ts
 * and the DB spec); `planSetupLoad` is pure.
 */
import { brainSettingsFromDraft } from './setup-generator.util.js';

export interface SetupSeedBundle {
  briefing: { organization_id?: string; text?: string; purpose?: string; version?: number };
  handbook: { topics?: Array<{ topic?: string; title?: string; body?: string }> };
  businessFacts: { facts?: Array<{ key?: string; value?: string; needs_owner_check?: boolean }> };
  hardLimits: { limits?: Array<{ key?: string; rule?: string }> };
  teamContacts?: { contacts?: Array<{ name?: string; phone?: string; role?: string }> };
}

export const SETUP_BACKUP_TABLE = 'brain_v3_setup_backups';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SetupLoadPlan {
  briefing: string;
  handbook: Array<{ topic: string; title: string; body: string }>;
  businessFacts: Array<{ key: string; value: string }>;
  limits: Array<{ rule: string }>;
  teamContacts: Array<{ name: string; phone: string; role?: string }>;
  skippedFacts: number;
  summary: string;
}

/** Pure: checks a reviewed bundle and works out what the loader writes. Throws a plain reason. */
export function planSetupLoad(bundle: SetupSeedBundle, organizationId: string): SetupLoadPlan {
  if (!UUID.test(organizationId)) throw new Error('Pass --org with the workspace id');
  const seedOrg = String(bundle?.briefing?.organization_id ?? '');
  if (seedOrg && seedOrg !== organizationId)
    throw new Error(`These files belong to workspace ${seedOrg}, not ${organizationId}`);
  const briefing = String(bundle?.briefing?.text ?? '').trim();
  if (briefing.length < 200) throw new Error('briefing.json has no briefing text (at least 200 characters)');
  if (briefing.length > 12_000) throw new Error('The briefing is longer than 12,000 characters');
  const handbook = (bundle.handbook?.topics ?? [])
    .filter((t) => t?.topic && t?.body)
    .map((t) => ({ topic: String(t.topic), title: String(t.title || t.topic), body: String(t.body) }));
  if (new Set(handbook.map((t) => t.topic)).size !== handbook.length)
    throw new Error('Two handbook topics have the same name');
  const all = bundle.businessFacts?.facts ?? [];
  const businessFacts = all
    .filter((f) => f?.key && f?.value && f.needs_owner_check !== true)
    .map((f) => ({ key: String(f.key), value: String(f.value) }));
  const limits = (bundle.hardLimits?.limits ?? [])
    .filter((l) => String(l?.rule ?? '').trim())
    .map((l) => ({ rule: String(l.rule) }));
  const teamContacts = (bundle.teamContacts?.contacts ?? [])
    .filter((c) => c?.phone)
    .map((c) => ({ name: String(c.name ?? ''), phone: String(c.phone), ...(c.role ? { role: String(c.role) } : {}) }));
  return {
    briefing,
    handbook,
    businessFacts,
    limits,
    teamContacts,
    skippedFacts: all.length - businessFacts.length,
    summary: `Loaded reviewed setup (${bundle.briefing?.purpose ?? 'sales'}): ${handbook.length} handbook topics, ${businessFacts.length} facts (${all.length - businessFacts.length} wait for an owner check), ${limits.length} limits, ${teamContacts.length} team contacts`,
  };
}

type Sql = any; // postgres.js client (tagged template + begin)

/** JSON as a text parameter cast in SQL (`${j(x)}::text::jsonb`): one form that works in the CLI and in jest. */
const j = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));

export async function ensureBackupTable(sql: Sql) {
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS ${SETUP_BACKUP_TABLE} (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    action text NOT NULL,
    settings_brain jsonb,
    settings_setup jsonb,
    live_version_id uuid,
    new_version_id uuid,
    undone_at timestamptz,
    note text
  )`);
}

export interface LoadResult {
  backupId: string;
  versionId: string;
  versionNo: number;
  replaced: string | null;
  undo: string;
}

/**
 * Backup row → retire the live version (only with replace) → insert the new live version → write
 * settings.chatBrainV3Brain + chatBrainV3Setup. One transaction; refuses when a live version exists
 * and `replace` is not set.
 */
export async function loadSetup(
  sql: Sql,
  organizationId: string,
  plan: SetupLoadPlan,
  opts: { replace?: boolean; note?: string; source?: string } = {},
): Promise<LoadResult> {
  await ensureBackupTable(sql);
  return sql.begin(async (tx: Sql) => {
    await tx`select set_config('app.current_org_id', ${organizationId}, true)`;
    const [org] = await tx`select id, settings from organizations where id = ${organizationId} for update`;
    if (!org) throw new Error('Workspace not found');
    const [live] = await tx`select id, version_no from agent_versions
      where organization_id = ${organizationId} and status = 'live' limit 1`;
    if (live && !opts.replace)
      throw new Error(
        `Workspace already has a live AI version (v${live.version_no}, ${live.id}). Pass --replace to swap it.`,
      );
    const settings = org.settings ?? {};
    const [backup] = await tx`insert into ${tx(SETUP_BACKUP_TABLE)}
      (organization_id, action, settings_brain, settings_setup, live_version_id, note)
      values (${organizationId}, 'load', ${j(settings.chatBrainV3Brain)}::text::jsonb,
        ${j(settings.chatBrainV3Setup)}::text::jsonb, ${live?.id ?? null}, ${opts.note ?? null})
      returning id`;
    if (live)
      await tx`update agent_versions set status = 'retired', retired_at = now()
        where organization_id = ${organizationId} and id = ${live.id}`;
    const [{ n }] = await tx`select coalesce(max(version_no), 0)::int as n from agent_versions
      where organization_id = ${organizationId}`;
    const flag = settings.chatBrainV3 ?? {};
    const [row] = await tx`insert into agent_versions (organization_id, version_no, status, briefing, handbook,
        business_facts, example_item_ids, active_item_ids, policy_version_ids, model, effort, rollout_percent,
        author_kind, change_summary, parent_version_id, went_live_at)
      values (${organizationId}, ${n + 1}, 'live', ${plan.briefing}, ${j(plan.handbook)}::text::jsonb,
        ${j(plan.businessFacts)}::text::jsonb, ${j([])}::text::jsonb, ${j([])}::text::jsonb, ${j([])}::text::jsonb,
        ${String(flag.model || 'claude-sonnet-5-5')}, ${String(flag.effort || 'low')}, 100, 'system',
        ${plan.summary}, ${live?.id ?? null}, now())
      returning id, version_no`;
    const brain = {
      ...brainSettingsFromDraft(
        { briefing: plan.briefing, handbook: plan.handbook, limits: plan.limits, teamContacts: plan.teamContacts },
        `f5-setup:${row.id}`,
        opts.source ?? 'f5-loader',
      ),
      seededAt: new Date().toISOString(),
    };
    const setup = {
      ...(settings.chatBrainV3Setup ?? {}),
      draftVersionId: null,
      status: 'approved',
      approvedAt: new Date().toISOString(),
      approvedBy: null,
      approvedVersionId: row.id,
      loadedBy: 'loader',
      backupId: backup.id,
    };
    await tx`update organizations set settings = jsonb_set(jsonb_set(coalesce(settings, '{}'::jsonb),
        '{chatBrainV3Brain}', ${j(brain)}::text::jsonb), '{chatBrainV3Setup}', ${j(setup)}::text::jsonb), updated_at = now()
      where id = ${organizationId}`;
    await tx`update ${tx(SETUP_BACKUP_TABLE)} set new_version_id = ${row.id} where id = ${backup.id}`;
    return {
      backupId: backup.id,
      versionId: row.id,
      versionNo: row.version_no,
      replaced: live?.id ?? null,
      undo: `--org ${organizationId} --undo ${backup.id}`,
    };
  });
}

/** Puts the workspace back as the backup row saw it: new version retired, old live restored, settings restored. */
export async function undoSetup(sql: Sql, organizationId: string, backupId: string) {
  await ensureBackupTable(sql);
  return sql.begin(async (tx: Sql) => {
    await tx`select set_config('app.current_org_id', ${organizationId}, true)`;
    const [b] = await tx`select * from ${tx(SETUP_BACKUP_TABLE)}
      where id = ${backupId} and organization_id = ${organizationId} for update`;
    if (!b) throw new Error('No such backup for this workspace');
    if (b.undone_at) throw new Error('This load was already undone');
    if (b.new_version_id)
      await tx`update agent_versions set status = 'retired', retired_at = now()
        where organization_id = ${organizationId} and id = ${b.new_version_id} and status = 'live'`;
    if (b.live_version_id)
      await tx`update agent_versions set status = 'live', retired_at = null
        where organization_id = ${organizationId} and id = ${b.live_version_id}`;
    const brainPath = b.settings_brain
      ? tx`jsonb_set(coalesce(settings, '{}'::jsonb), '{chatBrainV3Brain}', ${j(b.settings_brain)}::text::jsonb)`
      : tx`coalesce(settings, '{}'::jsonb) - 'chatBrainV3Brain'`;
    await tx`update organizations set settings = ${brainPath}, updated_at = now() where id = ${organizationId}`;
    await tx`update organizations set settings = ${
      b.settings_setup
        ? tx`jsonb_set(settings, '{chatBrainV3Setup}', ${j(b.settings_setup)}::text::jsonb)`
        : tx`settings - 'chatBrainV3Setup'`
    } where id = ${organizationId}`;
    await tx`update ${tx(SETUP_BACKUP_TABLE)} set undone_at = now() where id = ${backupId}`;
    return { undone: backupId, restoredLiveVersion: b.live_version_id ?? null, retiredVersion: b.new_version_id ?? null };
  });
}
