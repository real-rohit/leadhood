import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  instagramInstances,
  messengerInstances,
  organizations,
  platformSettings,
  whatsappInstances,
} from '../../core/database/schema/index.js';
import {
  clampSignupTrialDays,
  clampTrialStartAfterDays,
  isWaitingTrial,
  startWaitingTrial,
} from './subscription.util.js';

/** platform_settings key of the sign-up trial (System Console → Sales funnel → Free trial). */
export const SIGNUP_TRIAL_SETTINGS_KEY = 'signup_trial';
const SWEEP_EVERY_MS = 2 * 60_000;
const CACHE_MS = 60_000;

export type SignupTrialSettings = {
  trialDays: number;
  /** Days after sign-up when the trial starts even with no channel connected (0 = never). */
  startAfterDays: number;
};

export type TrialStartedEvent = {
  organizationId: string;
  trialStartedAt: string;
  trialEndsAt: string;
  trialDays: number;
};

/**
 * New sign-ups get a trial whose clock starts when their first chat channel connects: a WhatsApp
 * number (any provider), an Instagram account or a Facebook page. If none connects, it starts
 * `startAfterDays` after sign-up anyway (default 3), so no trial stays open for ever. Both numbers
 * are platform settings. Orgs made before this rule never have
 * `trialStartsOnWhatsApp`, so nothing here ever touches them.
 */
/** Sign-up + days, once that moment has passed; null when not yet or the fallback is off (0). */
export function trialFallbackStart(
  signedUpAt: Date,
  startAfterDays: number,
  now: Date,
): Date | null {
  if (!startAfterDays || !Number.isFinite(signedUpAt.getTime())) return null;
  const due = new Date(signedUpAt.getTime() + startAfterDays * 86_400_000);
  return due.getTime() <= now.getTime() ? due : null;
}

@Injectable()
export class SignupTrialService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SignupTrialService.name);
  private timer?: ReturnType<typeof setInterval>;
  private cache: { at: number; value: SignupTrialSettings } | null = null;

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(
      () => void this.sweep().catch(() => undefined),
      SWEEP_EVERY_MS,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async getSettings(): Promise<SignupTrialSettings> {
    const c = this.cache;
    if (c && Date.now() - c.at < CACHE_MS) return c.value;
    let raw: Record<string, unknown> | null = null;
    try {
      const [row] = await this.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, SIGNUP_TRIAL_SETTINGS_KEY))
        .limit(1);
      raw = row?.value ?? null;
    } catch (err: any) {
      this.logger.warn(
        `Sign-up trial setting read failed: ${err?.message || err}`,
      );
    }
    const value = {
      trialDays: clampSignupTrialDays(raw?.trialDays),
      startAfterDays: clampTrialStartAfterDays(raw?.startAfterDays),
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  /** Super admin (route guard / MCP executor check the right). Only new sign-ups use the new length. */
  async setSettings(
    input: { trialDays?: unknown; startAfterDays?: unknown },
    updatedBy: string | null,
  ): Promise<SignupTrialSettings> {
    this.cache = null;
    const current = await this.getSettings();
    const value = {
      trialDays:
        input?.trialDays === undefined
          ? current.trialDays
          : clampSignupTrialDays(input.trialDays),
      startAfterDays:
        input?.startAfterDays === undefined
          ? current.startAfterDays
          : clampTrialStartAfterDays(input.startAfterDays),
    };
    await this.db
      .insert(platformSettings)
      .values({ key: SIGNUP_TRIAL_SETTINGS_KEY, value, updatedBy })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedBy, updatedAt: new Date() },
      });
    this.cache = null;
    return this.getSettings();
  }

  /**
   * Starts the trial of one org if it waits and has a connected WhatsApp number. Pass the org's
   * settings when already read: an org that is not waiting costs no query at all.
   * Returns the new settings when the trial started now, else null.
   */
  async startIfConnected(
    organizationId: string,
    settings?: Record<string, any> | null,
    now: Date = new Date(),
  ): Promise<Record<string, any> | null> {
    if (settings !== undefined && !isWaitingTrial(settings)) return null;
    try {
      let current = settings;
      if (current === undefined) {
        const [org] = await this.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .limit(1);
        current = (org?.settings as Record<string, any> | null) ?? null;
        if (!isWaitingTrial(current)) return null;
      }
      if (await this.hasChannel(organizationId))
        return await this.start(organizationId, now);
      // No channel yet: the fallback day starts it anyway (the clock runs from that day).
      const due = await this.fallbackDue(organizationId, now);
      return due ? await this.start(organizationId, due) : null;
    } catch (err: any) {
      this.logger.warn(
        `Trial start check for ${organizationId} failed: ${err?.message || err}`,
      );
      return null;
    }
  }

  /** A connected WhatsApp number, Instagram account or Facebook page. */
  private async hasChannel(organizationId: string): Promise<boolean> {
    const [wa] = await this.db
      .select({ id: whatsappInstances.id })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.status, 'CONNECTED'),
        ),
      )
      .limit(1);
    if (wa) return true;
    const [ig] = await this.db
      .select({ id: instagramInstances.id })
      .from(instagramInstances)
      .where(
        and(
          eq(instagramInstances.organizationId, organizationId),
          eq(instagramInstances.status, 'CONNECTED'),
        ),
      )
      .limit(1);
    if (ig) return true;
    const [fb] = await this.db
      .select({ id: messengerInstances.id })
      .from(messengerInstances)
      .where(
        and(
          eq(messengerInstances.organizationId, organizationId),
          eq(messengerInstances.status, 'CONNECTED'),
        ),
      )
      .limit(1);
    return Boolean(fb);
  }

  /** The fallback start (sign-up + startAfterDays) once it has passed, else null. */
  private async fallbackDue(
    organizationId: string,
    now: Date,
  ): Promise<Date | null> {
    const { startAfterDays } = await this.getSettings();
    if (!startAfterDays) return null;
    const [org] = await this.db
      .select({ createdAt: organizations.createdAt })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org?.createdAt) return null;
    return trialFallbackStart(new Date(org.createdAt), startAfterDays, now);
  }

  /**
   * The 2-minute pass: a waiting org with a connected channel starts now; one past the fallback
   * day starts on that day.
   */
  async sweep(now: Date = new Date()): Promise<number> {
    const { startAfterDays } = await this.getSettings();
    const rows = (await this.db.execute(sql`
      SELECT o.id, o.created_at AS "createdAt",
        (
          EXISTS (SELECT 1 FROM whatsapp_instances w
                  WHERE w.organization_id = o.id AND w.status = 'CONNECTED')
          OR EXISTS (SELECT 1 FROM instagram_instances i
                  WHERE i.organization_id = o.id AND i.status = 'CONNECTED')
          OR EXISTS (SELECT 1 FROM messenger_instances m
                  WHERE m.organization_id = o.id AND m.status = 'CONNECTED')
        ) AS "connected"
      FROM organizations o
      WHERE o.settings->'subscription'->>'trialStartsOnWhatsApp' = 'true'
        AND o.settings->'subscription'->>'status' = 'trial'
        AND coalesce(o.settings->'subscription'->>'trialEndsAt', '') = ''
      LIMIT 500`)) as unknown as Array<{
      id: string;
      createdAt: string | Date;
      connected: boolean;
    }>;
    let n = 0;
    for (const r of rows) {
      const at = r.connected
        ? now
        : trialFallbackStart(new Date(r.createdAt), startAfterDays, now);
      if (!at) continue;
      if (await this.start(r.id, at).catch(() => null)) n++;
    }
    return n;
  }

  /**
   * Writes the started trial. The WHERE repeats the waiting check, so two workers (or the sweep
   * and a page load) can never start it twice or move an end date already set.
   */
  private async start(
    organizationId: string,
    now: Date,
  ): Promise<Record<string, any> | null> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings as Record<string, any> | null) ?? {};
    const { trialDays } = await this.getSettings();
    const next = startWaitingTrial(settings.subscription, now, trialDays);
    if (!next) return null;
    const updated = await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{subscription}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: now,
      })
      .where(
        and(
          eq(organizations.id, organizationId),
          sql`${organizations.settings}->'subscription'->>'trialStartsOnWhatsApp' = 'true'`,
          sql`coalesce(${organizations.settings}->'subscription'->>'trialEndsAt', '') = ''`,
        ),
      )
      .returning({ id: organizations.id });
    if (!updated.length) return null;
    this.logger.log(
      `Trial started for org ${organizationId}: ${next.trialDays} days, ends ${next.trialEndsAt}`,
    );
    const event: TrialStartedEvent = {
      organizationId,
      trialStartedAt: next.trialStartedAt,
      trialEndsAt: next.trialEndsAt,
      trialDays: next.trialDays,
    };
    this.events?.emit('trial.started', event);
    return { ...settings, subscription: next };
  }
}
