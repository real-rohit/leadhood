/** Shared done-checks and result readers for the playbooks (results are the tools' JSON). */
import type { PlaybookCheck, PlaybookCtx } from '../playbook.types.js';

export const str = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : '';
export const items = (r: any): any[] =>
  Array.isArray(r) ? r : Array.isArray(r?.items) ? r.items : [];

/** get_ai_model_settings → providerKeys.<provider>.saved */
export function aiKeySaved(provider: 'gemini' | 'claude'): PlaybookCheck {
  return {
    tool: 'get_ai_model_settings',
    passed: (r) => r?.providerKeys?.[provider]?.saved === true,
  };
}

/** The WhatsApp Web number this run added (or an unlinked one it adopted) is connected. */
export const evolutionNumberConnected: PlaybookCheck = {
  tool: 'get_whatsapp_connect_status',
  args: () => ({ provider: 'evolution' }),
  collect: (r, ctx) => {
    if (str(ctx.collected.instanceId)) return {};
    // Resume on any device: adopt a number that was added but never linked (no duplicate number).
    const open = items(r).find((i) => !i.connected);
    return open ? { instanceId: open.id } : {};
  },
  passed: (r, ctx) =>
    items(r).some(
      (i) => i.id === ctx.collected.instanceId && i.connected === true,
    ),
};

export const evolutionNumberAdded: PlaybookCheck = {
  ...evolutionNumberConnected,
  passed: (r, ctx) => items(r).some((i) => i.id === ctx.collected.instanceId),
};

export const metaCloudConnected: PlaybookCheck = {
  tool: 'get_whatsapp_connect_status',
  args: () => ({ provider: 'meta_cloud' }),
  passed: (r) => items(r).some((i) => i.connected === true),
};

export const metaPageConnected: PlaybookCheck = {
  tool: 'list_instagram_instances',
  passed: (r) =>
    items(r).some(
      (i) =>
        i &&
        i.isActive !== false &&
        !/disconnect|expired|error|revoked/i.test(String(i.status ?? '')),
    ),
};

export const youtubeConnected: PlaybookCheck = {
  tool: 'social_list_accounts',
  passed: (r) =>
    (Array.isArray(r?.accounts) ? r.accounts : []).some(
      (a: any) =>
        a?.provider === 'youtube' && String(a?.status ?? '') === 'connected',
    ),
};

export const youtubeAppSaved: PlaybookCheck = {
  tool: 'social_list_accounts',
  passed: (r) => {
    // configured = Connect has an app (the org's own or Leadhood's).
    return r?.providers?.youtube?.configured === true;
  },
};

/** Emails the run invited (collected.invited) that are now members. */
export const invitedMembersJoined: PlaybookCheck = {
  tool: 'list_members',
  passed: (r, ctx) => {
    const invited = invitedEmails(ctx);
    if (!invited.length) return false;
    const have = new Set(
      items(r).map((m) => str(m?.email ?? m?.user?.email).toLowerCase()),
    );
    return invited.every((e) => have.has(e));
  },
};

export function invitedEmails(ctx: PlaybookCtx): string[] {
  const list = Array.isArray(ctx.collected.invited)
    ? ctx.collected.invited
    : [];
  return list.map((i: any) => str(i?.email).toLowerCase()).filter(Boolean);
}

export const planPaid: PlaybookCheck = {
  tool: 'get_billing_status',
  passed: (r, ctx) => {
    const want = str(ctx.collected.plan);
    const status = str(
      r?.status ?? r?.billing?.status ?? r?.subscription?.status,
    );
    const plan = str(r?.plan ?? r?.billing?.plan ?? r?.currentPlan);
    return /^(active|paid)$/i.test(status) && (!want || plan === want);
  },
};
