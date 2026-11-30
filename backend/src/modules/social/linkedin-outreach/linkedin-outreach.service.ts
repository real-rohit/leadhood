import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, ilike, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leads,
  organizations,
  users,
} from '../../../core/database/schema/index.js';
import {
  linkedinTargets,
  type LinkedinTargetSource,
  type LinkedinTargetStatus,
} from '../../../core/database/schema/linkedin.js';
import type { RequestScope } from '../../../core/auth/rbac/scope.util.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { ContextBuilderService } from '../../ai/services/context-builder.service.js';
import { LeadsService } from '../../leads/leads.service.js';
import { isSocialApprover } from '../social.util.js';
import {
  IMPORT_MAX,
  LINKEDIN_MESSAGE_SCHEMA,
  LINKEDIN_NOTE_SCHEMA,
  LINKEDIN_SOURCES,
  MESSAGE_MAX,
  NOTE_MAX,
  argText,
  cleanLinkedinMessages,
  cleanLinkedinNotes,
  cleanPersonRow,
  cleanProfileLink,
  limitReached,
  linkedinMessageSystemPrompt,
  linkedinNoteSystemPrompt,
  linkedinPersonPrompt,
  linkedinSearchUrl,
  mergeLinkedinSettings,
  readLinkedinSettings,
  startOfIndiaDay,
  type LinkedinMessageRaw,
  type LinkedinNoteRaw,
  type LinkedinOutreachSettings,
  type LinkedinPersonInput,
} from './linkedin-outreach.util.js';

const AI_OP = 'marketing_linkedin_outreach';
/** A claimed person nobody finished goes back to the queue after this. */
const CLAIM_TTL_MIN = 30;
export const LINKEDIN_LEAD_TAG = 'Source: LinkedIn';
const STATUSES: LinkedinTargetStatus[] = [
  'new',
  'claimed',
  'sent',
  'accepted',
  'messaged',
  'skipped',
];

type Row = typeof linkedinTargets.$inferSelect;

export interface LinkedinTargetView {
  id: string;
  name: string;
  title: string | null;
  company: string | null;
  city: string | null;
  project: string | null;
  source: LinkedinTargetSource;
  notes: string | null;
  profileUrl: string | null;
  /** Where the extension opens this person: the profile, or a LinkedIn search when it is not known yet. */
  openUrl: string;
  drafts: string[];
  messageDrafts: string[];
  status: LinkedinTargetStatus;
  finalNote: string | null;
  sentAt: string | null;
  sentByName?: string | null;
  acceptedAt: string | null;
  leadId: string | null;
  finalMessage: string | null;
  messagedAt: string | null;
  skipReason: string | null;
  createdAt: string;
}

const view = (r: Row, sentByName?: string | null): LinkedinTargetView => ({
  id: r.id,
  name: r.name,
  title: r.title,
  company: r.company,
  city: r.city,
  project: r.project,
  source: r.source,
  notes: r.notes,
  profileUrl: r.profileUrl,
  openUrl: r.profileUrl ?? linkedinSearchUrl(r),
  drafts: Array.isArray(r.drafts) ? r.drafts : [],
  messageDrafts: Array.isArray(r.messageDrafts) ? r.messageDrafts : [],
  status: r.status,
  finalNote: r.finalNote,
  sentAt: r.sentAt?.toISOString() ?? null,
  ...(sentByName !== undefined ? { sentByName } : {}),
  acceptedAt: r.acceptedAt?.toISOString() ?? null,
  leadId: r.leadId,
  finalMessage: r.finalMessage,
  messagedAt: r.messagedAt?.toISOString() ?? null,
  skipReason: r.skipReason,
  createdAt: r.createdAt.toISOString(),
});

/**
 * LinkedIn outreach: a queue of builders' owners and purchase heads. The AI writes a personal
 * connection note and, after they accept, a first message. The Leadhood Capture extension opens each
 * profile and fills LinkedIn's note box; the person presses LinkedIn's own Send button. Leadhood never
 * sends a request or a message itself (LinkedIn restricts accounts that automate).
 */
@Injectable()
export class LinkedinOutreachService {
  private readonly logger = new Logger(LinkedinOutreachService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly contextBuilder: ContextBuilderService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  private leadsService(): LeadsService {
    return this.moduleRef.get(LeadsService, { strict: false });
  }

  // ── Settings ──

  private async orgSettings(
    organizationId: string,
  ): Promise<Record<string, any>> {
    const [o] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!o) throw new NotFoundException('Organization not found');
    return o.settings ?? {};
  }

  async getSettings(organizationId: string): Promise<LinkedinOutreachSettings> {
    const s = await this.orgSettings(organizationId);
    return readLinkedinSettings(s.social?.linkedinOutreach);
  }

  async updateSettings(
    organizationId: string,
    role: string,
    patch: Record<string, unknown>,
  ): Promise<LinkedinOutreachSettings> {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change LinkedIn outreach settings',
      );
    const s = await this.orgSettings(organizationId);
    const next = mergeLinkedinSettings(s.social?.linkedinOutreach, patch ?? {});
    await this.db
      .update(organizations)
      .set({
        settings: {
          ...s,
          social: { ...(s.social ?? {}), linkedinOutreach: next },
        },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }

  /** Settings, queue counts, today's requests per person, this week, acceptance. */
  async overview(organizationId: string) {
    const settings = await this.getSettings(organizationId);
    const today = startOfIndiaDay();
    const counts = (await this.db.execute(sql`
      select status, count(*)::int as n from linkedin_targets
      where organization_id = ${organizationId} group by status
    `)) as unknown as { status: string; n: number }[];
    const people = (await this.db.execute(sql`
      select u.id::text as "userId", u.name, count(*)::int as sent
      from linkedin_targets t join users u on u.id = t.sent_by
      where t.organization_id = ${organizationId} and t.sent_at >= ${today.toISOString()}::timestamptz
      group by u.id, u.name order by sent desc
    `)) as unknown as { userId: string; name: string; sent: number }[];
    const [w] = Array.from(
      (await this.db.execute(sql`
        select
          count(*) filter (where sent_at >= now() - interval '7 days')::int as "sentWeek",
          count(*) filter (where sent_at >= now() - interval '30 days')::int as "sent30",
          count(*) filter (where sent_at >= now() - interval '30 days' and accepted_at is not null)::int as "accepted30",
          count(*) filter (where lead_id is not null)::int as leads
        from linkedin_targets where organization_id = ${organizationId}
      `)) as unknown as {
        sentWeek: number;
        sent30: number;
        accepted30: number;
        leads: number;
      }[],
    );
    const byStatus = Object.fromEntries(
      Array.from(counts).map((c) => [c.status, c.n]),
    );
    return {
      settings,
      queue: Object.fromEntries(
        STATUSES.map((s) => [s, byStatus[s] ?? 0]),
      ) as Record<LinkedinTargetStatus, number>,
      sentThisWeek: w?.sentWeek ?? 0,
      sentLast30: w?.sent30 ?? 0,
      acceptedLast30: w?.accepted30 ?? 0,
      leadsCreated: w?.leads ?? 0,
      today: Array.from(people),
    };
  }

  async list(
    organizationId: string,
    opts: { status?: string; q?: string; limit?: number },
  ) {
    const limit = Math.max(
      1,
      Math.min(200, Math.round(Number(opts.limit) || 50)),
    );
    const status = (STATUSES as string[]).includes(String(opts.status))
      ? (opts.status as LinkedinTargetStatus)
      : null;
    const q = argText(opts.q).trim().slice(0, 100);
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const rows = await this.db
      .select({ t: linkedinTargets, sentByName: users.name })
      .from(linkedinTargets)
      .leftJoin(users, eq(users.id, linkedinTargets.sentBy))
      .where(
        and(
          eq(linkedinTargets.organizationId, organizationId),
          status ? eq(linkedinTargets.status, status) : undefined,
          q
            ? or(
                ilike(linkedinTargets.name, like),
                ilike(linkedinTargets.company, like),
                ilike(linkedinTargets.city, like),
                ilike(linkedinTargets.title, like),
              )
            : undefined,
        ),
      )
      .orderBy(
        status === 'sent'
          ? desc(linkedinTargets.sentAt)
          : status === 'accepted'
            ? desc(linkedinTargets.acceptedAt)
            : status === 'messaged'
              ? desc(linkedinTargets.messagedAt)
              : desc(linkedinTargets.updatedAt),
      )
      .limit(limit);
    return { items: rows.map((r) => view(r.t, r.sentByName ?? null)) };
  }

  // ── Adding people ──

  /** A queued person with the same profile, or (no profile) the same name at the same company. */
  private async findSame(
    organizationId: string,
    p: Pick<LinkedinPersonInput, 'name' | 'company' | 'profile'>,
  ): Promise<Row | null> {
    const conds = [];
    if (p.profile) conds.push(eq(linkedinTargets.profileSlug, p.profile.slug));
    if (p.company)
      conds.push(
        and(
          sql`lower(${linkedinTargets.name}) = ${p.name.toLowerCase()}`,
          sql`lower(${linkedinTargets.company}) = ${p.company.toLowerCase()}`,
        ),
      );
    if (!conds.length) return null;
    const [row] = await this.db
      .select()
      .from(linkedinTargets)
      .where(
        and(eq(linkedinTargets.organizationId, organizationId), or(...conds)),
      )
      .orderBy(desc(linkedinTargets.profileSlug))
      .limit(1);
    return row ?? null;
  }

  /** Insert one person, or fill the gaps of the same person already queued. */
  private async upsert(
    organizationId: string,
    userId: string | null,
    p: LinkedinPersonInput,
  ): Promise<{ result: 'added' | 'updated' | 'same'; row: Row }> {
    const existing = await this.findSame(organizationId, p);
    if (existing) {
      const patch: Partial<Row> = {};
      if (!existing.profileSlug && p.profile) {
        patch.profileSlug = p.profile.slug;
        patch.profileUrl = p.profile.url;
      }
      for (const k of [
        'title',
        'company',
        'city',
        'project',
        'notes',
      ] as const) {
        if (!existing[k] && p[k]) patch[k] = p[k];
      }
      if (!Object.keys(patch).length) return { result: 'same', row: existing };
      const [saved] = await this.db
        .update(linkedinTargets)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(linkedinTargets.id, existing.id))
        .returning();
      return { result: 'updated', row: saved ?? existing };
    }
    const [inserted] = await this.db
      .insert(linkedinTargets)
      .values({
        organizationId,
        profileUrl: p.profile?.url ?? null,
        profileSlug: p.profile?.slug ?? null,
        name: p.name,
        title: p.title,
        company: p.company,
        city: p.city,
        project: p.project,
        notes: p.notes,
        source: p.source,
        addedBy: userId,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted) return { result: 'added', row: inserted };
    // Lost a race with the same profile: report the queued copy.
    const again = await this.findSame(organizationId, p);
    if (!again) throw new BadRequestException('Could not add this person');
    return { result: 'same', row: again };
  }

  /** Many people from a list (CSV on the web page, Apollo export, or an AI over MCP). */
  async importPeople(
    organizationId: string,
    userId: string | null,
    rows: unknown,
    source?: unknown,
  ) {
    if (!Array.isArray(rows) || !rows.length)
      throw new BadRequestException('Give at least one person (rows).');
    if (rows.length > IMPORT_MAX)
      throw new BadRequestException(`At most ${IMPORT_MAX} people at a time.`);
    const src = (LINKEDIN_SOURCES as string[]).includes(argText(source))
      ? (argText(source) as LinkedinTargetSource)
      : 'import';
    let added = 0;
    let updated = 0;
    let same = 0;
    const skipped: { row: number; reason: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const p = cleanPersonRow(rows[i], src);
      if (!p) {
        skipped.push({
          row: i + 1,
          reason: 'needs a name and a company or a LinkedIn profile link',
        });
        continue;
      }
      const r = await this.upsert(organizationId, userId, p);
      if (r.result === 'added') added++;
      else if (r.result === 'updated') updated++;
      else same++;
    }
    return {
      added,
      updated,
      alreadyQueued: same,
      skipped: skipped.length,
      skippedRows: skipped.slice(0, 50),
    };
  }

  /** One person (web page, extension "Add this profile", MCP). */
  async add(
    organizationId: string,
    userId: string | null,
    input: Record<string, unknown>,
  ) {
    const p = cleanPersonRow(
      { ...input, source: argText(input.source) || 'manual' },
      'manual',
    );
    if (!p)
      throw new BadRequestException(
        "Give the person's name and their company or LinkedIn profile link.",
      );
    if (argText(input.profileUrl || input.url).trim() && !p.profile)
      throw new BadRequestException(
        'That is not a LinkedIn profile link (it should look like linkedin.com/in/name).',
      );
    const r = await this.upsert(organizationId, userId, p);
    return {
      added: r.result === 'added',
      updated: r.result === 'updated',
      item: view(r.row),
    };
  }

  /** Is the profile open in the extension in the queue? (The panel shows its state.) */
  async findByProfile(organizationId: string, url: unknown) {
    const link = cleanProfileLink(url);
    if (!link) throw new BadRequestException('Give a LinkedIn profile link.');
    const [row] = await this.db
      .select()
      .from(linkedinTargets)
      .where(
        and(
          eq(linkedinTargets.organizationId, organizationId),
          eq(linkedinTargets.profileSlug, link.slug),
        ),
      )
      .limit(1);
    return { item: row ? view(row) : null };
  }

  // ── A person's session ──

  private async sentCounts(organizationId: string, userId: string) {
    const [r] = Array.from(
      (await this.db.execute(sql`
        select
          count(*) filter (where sent_at >= ${startOfIndiaDay().toISOString()}::timestamptz)::int as today,
          count(*) filter (where sent_at >= now() - interval '7 days')::int as week
        from linkedin_targets
        where organization_id = ${organizationId} and sent_by = ${userId} and sent_at is not null
      `)) as unknown as { today: number; week: number }[],
    );
    return { today: r?.today ?? 0, week: r?.week ?? 0 };
  }

  private async limits(organizationId: string, userId: string) {
    const settings = await this.getSettings(organizationId);
    const c = await this.sentCounts(organizationId, userId);
    return {
      settings,
      base: {
        today: c.today,
        limit: settings.dailyLimit,
        week: c.week,
        weeklyLimit: settings.weeklyLimit,
        pauseSeconds: settings.pauseSeconds,
      },
      stop: limitReached(settings, c.today, c.week),
    };
  }

  private async recentNotes(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ text: linkedinTargets.finalNote })
      .from(linkedinTargets)
      .where(
        and(
          eq(linkedinTargets.organizationId, organizationId),
          isNotNull(linkedinTargets.finalNote),
        ),
      )
      .orderBy(desc(linkedinTargets.sentAt))
      .limit(12);
    return rows.map((r) => String(r.text)).filter(Boolean);
  }

  private async business(organizationId: string) {
    const ctx = await this.contextBuilder.buildContext(organizationId);
    return {
      companyName: ctx.businessProfile?.companyName || 'our company',
      industry: ctx.businessProfile?.industry,
      description: ctx.businessProfile?.description,
      toneOfVoice: ctx.agentIdentity?.toneOfVoice,
    };
  }

  /** The AI's notes for one person: string[] to show, null = the AI says this person is not a fit. */
  private async draftNotes(row: Row): Promise<string[] | null> {
    const [settings, business, recent] = await Promise.all([
      this.getSettings(row.organizationId),
      this.business(row.organizationId),
      this.recentNotes(row.organizationId),
    ]);
    const raw = await this.aiCore.generateStructured<LinkedinNoteRaw>(
      row.organizationId,
      AI_OP,
      linkedinPersonPrompt(row, recent),
      LINKEDIN_NOTE_SCHEMA,
      linkedinNoteSystemPrompt(business, settings.guidance),
      'low',
      { claudeEffort: 'low' },
    );
    const notes = cleanLinkedinNotes(raw, recent);
    if (!notes)
      this.logger.log(
        `LinkedIn outreach: no note for ${row.id}: ${raw?.reason || 'nothing usable'}`,
      );
    return notes;
  }

  private async withNotes(
    row: Row,
    base: Record<string, unknown>,
  ): Promise<
    Record<string, unknown> & {
      item: LinkedinTargetView | null;
      notFit?: boolean;
    }
  > {
    if (row.drafts?.length) return { ...base, item: view(row) };
    try {
      const drafts = await this.draftNotes(row);
      if (!drafts) return { ...base, item: view(row), notFit: true };
      const [saved] = await this.db
        .update(linkedinTargets)
        .set({ drafts, updatedAt: new Date() })
        .where(eq(linkedinTargets.id, row.id))
        .returning();
      return { ...base, item: view(saved ?? { ...row, drafts }) };
    } catch (err) {
      return {
        ...base,
        item: view(row),
        draftError:
          `The AI could not write a note: ${(err as Error).message}`.slice(
            0,
            300,
          ),
      };
    }
  }

  /**
   * The next person for this user: their own unfinished one, or a new one claimed for them, with
   * the AI's notes. Stops at the daily or weekly limit. A person the AI says is not a fit is skipped
   * and the next one is tried. When the AI fails the person still comes back (draftError set) so the
   * user can write their own note.
   */
  async next(organizationId: string, userId: string) {
    const { base, stop } = await this.limits(organizationId, userId);
    if (stop) return { ...base, item: null, ...stop };

    await this.db.execute(sql`
      update linkedin_targets set status = 'new', claimed_by = null, claimed_at = null, updated_at = now()
      where organization_id = ${organizationId} and status = 'claimed' and claimed_at < now() - make_interval(mins => ${CLAIM_TTL_MIN})
    `);

    for (let attempt = 0; attempt < 6; attempt++) {
      let [row] = await this.db
        .select()
        .from(linkedinTargets)
        .where(
          and(
            eq(linkedinTargets.organizationId, organizationId),
            eq(linkedinTargets.status, 'claimed'),
            eq(linkedinTargets.claimedBy, userId),
          ),
        )
        .orderBy(desc(linkedinTargets.claimedAt))
        .limit(1);
      if (!row) {
        // People with a known profile first (no searching), then the ones added by hand.
        const claimed = (await this.db.execute(sql`
          update linkedin_targets set status = 'claimed', claimed_by = ${userId}, claimed_at = now(), updated_at = now()
          where id = (
            select t.id from linkedin_targets t
            where t.organization_id = ${organizationId} and t.status = 'new'
            order by (t.profile_slug is not null) desc, (t.source in ('manual', 'extension')) desc, t.created_at
            limit 1 for update skip locked
          )
          returning id::text as id
        `)) as unknown as { id: string }[];
        const id = Array.from(claimed)[0]?.id;
        if (!id)
          return {
            ...base,
            item: null,
            reason: 'empty',
            message:
              'Nobody left in the LinkedIn queue. Import a list or add profiles from the extension.',
          };
        [row] = await this.db
          .select()
          .from(linkedinTargets)
          .where(eq(linkedinTargets.id, id))
          .limit(1);
      }
      if (!row) continue;
      const out = await this.withNotes(row, base);
      if (out.notFit) {
        await this.finish(row.id, userId, 'skipped', {
          skipReason: 'ai_not_fit',
        });
        continue;
      }
      return out;
    }
    return {
      ...base,
      item: null,
      reason: 'empty',
      message:
        'The next people in the queue did not look like buyers. Try again later.',
    };
  }

  private async mine(organizationId: string, id: string): Promise<Row> {
    const [row] = await this.db
      .select()
      .from(linkedinTargets)
      .where(
        and(
          eq(linkedinTargets.organizationId, organizationId),
          eq(linkedinTargets.id, id),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException('Person not found in the LinkedIn queue');
    return row;
  }

  /** Open one queued person now (extension "Connect here now", or a row on the web page). */
  async claim(organizationId: string, userId: string, id: string) {
    const row = await this.mine(organizationId, id);
    if (['sent', 'accepted', 'messaged'].includes(row.status))
      throw new BadRequestException(
        'A connection request already went to this person.',
      );
    if (row.status === 'claimed' && row.claimedBy && row.claimedBy !== userId)
      throw new BadRequestException(
        'A teammate has this person open right now.',
      );
    const { base, stop } = await this.limits(organizationId, userId);
    if (stop) throw new BadRequestException(stop.message);
    await this.db
      .update(linkedinTargets)
      .set({
        status: 'claimed',
        claimedBy: userId,
        claimedAt: new Date(),
        skipReason: null,
        updatedAt: new Date(),
      })
      .where(eq(linkedinTargets.id, id));
    const out = await this.withNotes(await this.mine(organizationId, id), base);
    if (out.notFit) {
      delete out.notFit;
      out.draftError =
        'The AI thinks this person is not a buyer. Write your own note, or skip.';
    }
    return out;
  }

  /** New notes for a person (the user did not like the first ones). */
  async redraft(organizationId: string, id: string) {
    const row = await this.mine(organizationId, id);
    try {
      const drafts = await this.draftNotes({ ...row, drafts: [] });
      if (!drafts)
        return {
          item: view(row),
          draftError:
            'The AI thinks this person is not a buyer. Write your own note, or skip.',
        };
      const [saved] = await this.db
        .update(linkedinTargets)
        .set({ drafts, updatedAt: new Date() })
        .where(eq(linkedinTargets.id, id))
        .returning();
      return { item: view(saved ?? row) };
    } catch (err) {
      return {
        item: view(row),
        draftError:
          `The AI could not write a note: ${(err as Error).message}`.slice(
            0,
            300,
          ),
      };
    }
  }

  /** The person found this queued contact's profile through a search: save the link. */
  async setProfile(organizationId: string, id: string, url: unknown) {
    const link = cleanProfileLink(url);
    if (!link)
      throw new BadRequestException(
        'That is not a LinkedIn profile link (it should look like linkedin.com/in/name).',
      );
    const row = await this.mine(organizationId, id);
    const [other] = await this.db
      .select({ id: linkedinTargets.id, name: linkedinTargets.name })
      .from(linkedinTargets)
      .where(
        and(
          eq(linkedinTargets.organizationId, organizationId),
          eq(linkedinTargets.profileSlug, link.slug),
        ),
      )
      .limit(1);
    if (other && other.id !== id)
      throw new BadRequestException(
        `This profile is already in the queue as ${other.name}.`,
      );
    const [saved] = await this.db
      .update(linkedinTargets)
      .set({
        profileUrl: link.url,
        profileSlug: link.slug,
        updatedAt: new Date(),
      })
      .where(eq(linkedinTargets.id, row.id))
      .returning();
    return { item: view(saved ?? row) };
  }

  private async finish(
    id: string,
    userId: string | null,
    status: 'sent' | 'skipped',
    extra: Partial<Row>,
  ) {
    const now = new Date();
    await this.db
      .update(linkedinTargets)
      .set({
        ...extra,
        status,
        doneBy: userId,
        ...(status === 'sent' ? { sentBy: userId, sentAt: now } : {}),
        claimedBy: null,
        claimedAt: null,
        updatedAt: now,
      })
      .where(eq(linkedinTargets.id, id));
  }

  /**
   * What happened: sent (the person pressed LinkedIn's Send; text = the note sent, empty = no note),
   * skipped, accepted (they accepted: becomes a lead), or messaged (text = the first message sent).
   */
  async mark(
    organizationId: string,
    scope: RequestScope,
    id: string,
    input: { result: unknown; text?: unknown },
  ) {
    const row = await this.mine(organizationId, id);
    const result = argText(input.result);
    const text = argText(input.text).trim();
    const userId = scope.userId;
    if (result === 'sent') {
      if (!['sent', 'accepted', 'messaged'].includes(row.status))
        await this.finish(id, userId, 'sent', {
          finalNote: text ? text.slice(0, NOTE_MAX) : null,
          skipReason: null,
        });
    } else if (result === 'skipped') {
      if (['sent', 'accepted', 'messaged'].includes(row.status))
        throw new BadRequestException(
          'The request already went out; it cannot be skipped now.',
        );
      await this.finish(id, userId, 'skipped', { skipReason: 'person' });
    } else if (result === 'accepted') {
      await this.accept(organizationId, scope, row);
    } else if (result === 'messaged') {
      if (!text)
        throw new BadRequestException('Give the message that was sent.');
      if (row.status !== 'messaged' && row.status !== 'accepted')
        await this.accept(organizationId, scope, row);
      await this.db
        .update(linkedinTargets)
        .set({
          status: 'messaged',
          finalMessage: text.slice(0, MESSAGE_MAX * 2),
          messagedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(linkedinTargets.id, id));
    } else {
      throw new BadRequestException(
        'result must be sent, skipped, accepted or messaged',
      );
    }
    const c = await this.sentCounts(organizationId, userId);
    const settings = await this.getSettings(organizationId);
    return {
      ok: true,
      today: c.today,
      limit: settings.dailyLimit,
      week: c.week,
      weeklyLimit: settings.weeklyLimit,
      pauseSeconds: settings.pauseSeconds,
      item: view(await this.mine(organizationId, id)),
    };
  }

  /** They accepted: status accepted, and (setting on) a lead tagged "Source: LinkedIn". */
  private async accept(organizationId: string, scope: RequestScope, row: Row) {
    if (row.status === 'accepted' || row.status === 'messaged') return;
    const settings = await this.getSettings(organizationId);
    let leadId = row.leadId;
    if (!leadId && settings.createLeads) {
      leadId = await this.leadFor(organizationId, scope, row).catch((err) => {
        this.logger.warn(
          `LinkedIn outreach: lead for ${row.id} failed: ${(err as Error).message}`,
        );
        return null;
      });
    }
    await this.db
      .update(linkedinTargets)
      .set({
        status: 'accepted',
        acceptedAt: new Date(),
        leadId,
        // Sent outside the queue (or marked accepted straight away): count it as sent by this person.
        ...(row.sentAt ? {} : { sentAt: new Date(), sentBy: scope.userId }),
        claimedBy: null,
        claimedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(linkedinTargets.id, row.id));
  }

  private async leadFor(
    organizationId: string,
    scope: RequestScope,
    row: Row,
  ): Promise<string | null> {
    // Same profile already a lead, or the same name at the same company.
    const conds = [];
    if (row.profileSlug)
      conds.push(
        sql`lower(${leads.customerData}->'linkedin'->>'profileUrl') = ${row.profileUrl?.toLowerCase() ?? ''}`,
      );
    if (row.company)
      conds.push(
        and(
          sql`lower(${leads.name}) = ${row.name.toLowerCase()}`,
          sql`lower(${leads.company}) = ${row.company.toLowerCase()}`,
        ),
      );
    if (conds.length) {
      const [hit] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.organizationId, organizationId), or(...conds)))
        .limit(1);
      if (hit) {
        await this.addTag(hit.id);
        return hit.id;
      }
    }
    const svc = this.leadsService();
    const owner = row.sentBy ?? scope.userId;
    const lead: any = await svc.create(
      organizationId,
      scope.userId,
      {
        name: row.name,
        company: row.company ?? undefined,
        source: 'linkedin',
        assignedUserId: owner ?? undefined,
        customerData: {
          linkedin: {
            profileUrl: row.profileUrl,
            title: row.title,
            city: row.city,
            project: row.project,
            acceptedAt: new Date().toISOString(),
          },
        },
      },
      scope,
    );
    if (!lead?.id) return null;
    await this.addTag(lead.id);
    const note = [
      'Accepted our LinkedIn connection request.',
      row.title ? `Title: ${row.title}.` : null,
      row.city ? `City: ${row.city}.` : null,
      row.project ? `Project: ${row.project}.` : null,
      row.profileUrl ? `Profile: ${row.profileUrl}` : null,
      row.finalNote ? `Our note: "${row.finalNote}"` : null,
    ]
      .filter(Boolean)
      .join('\n');
    await svc
      .addNote(organizationId, scope.userId, lead.id, { content: note }, scope)
      .catch(() => undefined);
    return lead.id as string;
  }

  /** "Source: LinkedIn" is a system tag: added after creation, so tag governance applies only to tags a person picks. */
  private async addTag(leadId: string) {
    const [row] = await this.db
      .select({ tags: leads.tags })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    const have = Array.isArray(row?.tags) ? row.tags : [];
    if (
      have.some(
        (t) => String(t).toLowerCase() === LINKEDIN_LEAD_TAG.toLowerCase(),
      )
    )
      return;
    await this.db
      .update(leads)
      .set({ tags: [LINKEDIN_LEAD_TAG, ...have], updatedAt: new Date() })
      .where(eq(leads.id, leadId));
  }

  /**
   * The person opened LinkedIn's "My Network → Connections" page: every queued person whose request
   * went out and whose profile is in that list accepted.
   */
  async acceptByProfiles(
    organizationId: string,
    scope: RequestScope,
    urls: unknown,
  ) {
    const slugs = [
      ...new Set(
        (Array.isArray(urls) ? urls : [])
          .slice(0, 500)
          .map((u) => cleanProfileLink(u)?.slug)
          .filter((s): s is string => Boolean(s)),
      ),
    ];
    if (!slugs.length) return { accepted: 0, names: [] as string[] };
    const rows = await this.db
      .select()
      .from(linkedinTargets)
      .where(
        and(
          eq(linkedinTargets.organizationId, organizationId),
          eq(linkedinTargets.status, 'sent'),
          inArray(linkedinTargets.profileSlug, slugs),
        ),
      );
    for (const r of rows) await this.accept(organizationId, scope, r);
    return { accepted: rows.length, names: rows.map((r) => r.name) };
  }

  /** Two first messages for someone who accepted (saved, so the extension and web show the same). */
  async draftMessage(organizationId: string, id: string) {
    const row = await this.mine(organizationId, id);
    if (row.status !== 'accepted' && row.status !== 'messaged')
      throw new BadRequestException(
        'Write the first message after they accept the request.',
      );
    try {
      const [settings, business] = await Promise.all([
        this.getSettings(organizationId),
        this.business(organizationId),
      ]);
      const raw = await this.aiCore.generateStructured<LinkedinMessageRaw>(
        organizationId,
        AI_OP,
        linkedinPersonPrompt(row, [], row.finalNote),
        LINKEDIN_MESSAGE_SCHEMA,
        linkedinMessageSystemPrompt(business, settings.guidance),
        'low',
        // The first message reads the person, the note and the business: medium. The note is low.
        { claudeEffort: 'medium' },
      );
      const messageDrafts = cleanLinkedinMessages(raw);
      if (!messageDrafts.length)
        return {
          item: view(row),
          draftError: 'The AI did not write a usable message. Write your own.',
        };
      const [saved] = await this.db
        .update(linkedinTargets)
        .set({ messageDrafts, updatedAt: new Date() })
        .where(eq(linkedinTargets.id, id))
        .returning();
      return { item: view(saved ?? row) };
    } catch (err) {
      return {
        item: view(row),
        draftError:
          `The AI could not write a message: ${(err as Error).message}`.slice(
            0,
            300,
          ),
      };
    }
  }
}
