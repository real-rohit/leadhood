/**
 * Chat brain v3, fix package F5 ("set up the new AI" for any workspace): what the setup generator reads
 * from one workspace, and how it becomes a list of citable sources. Pure (unit-tested).
 *
 * The same SQL (`setupSourcesSql`) runs in the app (BrainV3SetupService) and, READ-ONLY, against prod from
 * `scripts/ai-eval/export-setup-sources.mjs` for local drafts. It returns business data plus a small
 * sample of the workspace's own best chats; chat text is anonymised here before any model sees it.
 */

export type SetupPurpose = 'sales' | 'support';

export interface SetupRaw {
  organizationId: string;
  slug?: string | null;
  profile?: {
    companyName?: string | null;
    industry?: string | null;
    description?: string | null;
    targetAudience?: string | null;
    toneOfVoice?: string | null;
    agentIdentityName?: string | null;
    agentPersona?: string | null;
    advancedPrompt?: string | null;
    aiPurpose?: string | null;
  } | null;
  signupBrief?: {
    about?: string | null;
    answers?: Array<{ key?: string; question?: string; answer?: string }>;
  } | null;
  rules?: Array<{
    id: string;
    ruleName?: string | null;
    category?: string | null;
    content?: string | null;
    priority?: number | null;
  }>;
  playbooks?: Array<{
    id: string;
    objectionType?: string | null;
    goal?: string | null;
    instructions?: string | null;
    responseFramework?: unknown;
  }>;
  escalationRules?: Array<{ id: string; rule?: unknown }>;
  negotiation?: {
    id?: string;
    maxDiscountPercent?: number | string | null;
    autoApprovalDiscountPercent?: number | string | null;
  } | null;
  categories?: Array<{
    id: string;
    name?: string | null;
    description?: string | null;
    products?: number | null;
    minPrice?: number | string | null;
    maxPrice?: number | string | null;
    currency?: string | null;
    unit?: string | null;
  }>;
  products?: Array<{
    id: string;
    name?: string | null;
    category?: string | null;
    price?: number | string | null;
    currency?: string | null;
    unit?: string | null;
  }>;
  catalogKnowledge?: Array<{
    id: string;
    name?: string | null;
    whatItIs?: string | null;
    answerMode?: string | null;
  }>;
  numbers?: Array<{
    id: string;
    name?: string | null;
    phone?: string | null;
    purpose?: string | null;
    isSalesNumber?: boolean | null;
  }>;
  members?: Array<{
    id: string;
    name?: string | null;
    role?: string | null;
    phone?: string | null;
  }>;
  chats?: Array<{
    conversationId: string;
    score?: number | null;
    lines: Array<{ role: string; text: string }>;
  }>;
  usage?: {
    customerMessages7d?: number | null;
    aiReplies7d?: number | null;
    dailySpendCapUsd?: number | string | null;
    /** The daily limit as the owner set it, in credits (newer orgs; the USD is the fallback). */
    dailySpendCapCredits?: number | string | null;
  } | null;
}

export interface SetupSource {
  /** Stable id the model cites: profile.description, rule:<id>, category:<id>, chat:2 … */
  ref: string;
  kind:
    | 'profile'
    | 'brief'
    | 'rule'
    | 'playbook'
    | 'escalation'
    | 'negotiation'
    | 'category'
    | 'product'
    | 'knowledge'
    | 'number'
    | 'chat';
  title: string;
  text: string;
}

export interface SetupTeamContact {
  name: string;
  phone: string;
  role: string;
  source: string;
  /** Members' own numbers are never given out until the owner ticks them. */
  needsOwnerCheck: boolean;
}

export interface SetupSourcesBundle {
  organizationId: string;
  slug: string | null;
  businessName: string;
  purpose: SetupPurpose;
  agentName: string;
  sources: SetupSource[];
  teamContacts: SetupTeamContact[];
  /** Rule / playbook refs the classifier must place (the old behaviour rules). */
  ruleRefs: string[];
  stats: Record<string, number>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const clean = (v: unknown, max = 4000) =>
  String(v ?? '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
    .slice(0, max);

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
  return Number.isFinite(n) ? n : null;
};

/** Digits only, for comparing phone numbers in any format. */
export const phoneDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/**
 * Customer-side anonymising for chat samples: phone numbers, e-mails and the customer's own name go.
 * Numbers of the business itself (its WhatsApp numbers, listed team numbers) stay, so a fact like
 * "call us on …" can still be cited.
 */
export function anonymiseLine(
  text: string,
  opts: { keepPhones?: string[]; names?: string[] } = {},
): string {
  const keep = new Set(
    (opts.keepPhones ?? []).map(phoneDigits).filter((d) => d.length >= 8),
  );
  let out = String(text ?? '')
    .replace(EMAIL_RE, '[email]')
    .replace(PHONE_RE, (m) => {
      const d = phoneDigits(m);
      if (d.length < 8) return m;
      for (const k of keep) if (d.endsWith(k.slice(-10))) return m;
      return '[phone]';
    });
  for (const n of opts.names ?? []) {
    const name = String(n ?? '').trim();
    if (name.length < 3) continue;
    out = out.replace(
      new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      '[customer]',
    );
  }
  return out;
}

/** Test / playground numbers ("+10000000000"): never a contact the AI may give out. */
export function isPlaceholderPhone(digits: string): boolean {
  const local = String(digits ?? '').slice(-10);
  return /^(\d)\1{6,}/.test(local) || /(\d)\1{7,}$/.test(local);
}

export function purposeOf(raw: SetupRaw): SetupPurpose {
  return String(raw.profile?.aiPurpose ?? '').toLowerCase() === 'support'
    ? 'support'
    : 'sales';
}

const priceText = (
  min: number | null,
  max: number | null,
  currency: string,
  unit: string,
) => {
  const cur = currency || '';
  const per = unit ? ` per ${unit}` : '';
  if (min === null && max === null) return 'no price saved';
  if (min !== null && max !== null && min !== max)
    return `prices from ${cur} ${min} to ${cur} ${max}${per}`.replace(/\s+/g, ' ');
  return `price ${cur} ${min ?? max}${per}`.replace(/\s+/g, ' ');
};

/**
 * Raw workspace data → citable sources + team contacts (no model call). Chat samples are anonymised;
 * members' numbers never enter the sources (they become owner-checked team contacts only).
 */
export function buildSourcesBundle(raw: SetupRaw): SetupSourcesBundle {
  if (!UUID.test(String(raw?.organizationId ?? '')))
    throw new Error('Setup sources need an organization id');
  const sources: SetupSource[] = [];
  const add = (s: SetupSource) => {
    if (s.text.trim()) sources.push(s);
  };
  const p = raw.profile ?? {};
  const profileFields: Array<[keyof NonNullable<SetupRaw['profile']>, string]> = [
    ['companyName', 'Business name'],
    ['industry', 'Industry'],
    ['description', 'What the business does'],
    ['targetAudience', 'Who the customers are'],
    ['toneOfVoice', 'Tone of voice'],
    ['agentIdentityName', 'AI assistant name'],
    ['agentPersona', 'AI persona'],
    ['advancedPrompt', 'Owner instructions for the AI'],
  ];
  for (const [k, title] of profileFields)
    add({ ref: `profile.${k}`, kind: 'profile', title, text: clean(p[k], 6000) });

  const brief = raw.signupBrief ?? {};
  add({ ref: 'brief.about', kind: 'brief', title: 'Sign-up: about the business', text: clean(brief.about) });
  (brief.answers ?? []).forEach((a, i) => {
    const key = clean(a?.key || `q${i + 1}`, 60).replace(/[^a-zA-Z0-9_.-]/g, '_');
    add({
      ref: `brief.${key}`,
      kind: 'brief',
      title: `Sign-up question: ${clean(a?.question, 200) || key}`,
      text: clean(a?.answer, 1500),
    });
  });

  const ruleRefs: string[] = [];
  for (const r of raw.rules ?? []) {
    const ref = `rule:${r.id}`;
    ruleRefs.push(ref);
    add({
      ref,
      kind: 'rule',
      title: `Old AI rule "${clean(r.ruleName, 160) || 'untitled'}"${r.category ? ` (${clean(r.category, 40)})` : ''}`,
      text: clean(r.content, 5000) || clean(r.ruleName, 160),
    });
  }
  for (const pb of raw.playbooks ?? []) {
    const ref = `playbook:${pb.id}`;
    ruleRefs.push(ref);
    const framework =
      typeof pb.responseFramework === 'string'
        ? pb.responseFramework
        : pb.responseFramework
          ? JSON.stringify(pb.responseFramework)
          : '';
    add({
      ref,
      kind: 'playbook',
      title: `Objection playbook ${clean(pb.objectionType, 80)}`,
      text: [clean(pb.goal, 500), clean(pb.instructions, 2500), clean(framework, 1500)]
        .filter(Boolean)
        .join('\n'),
    });
  }
  for (const e of raw.escalationRules ?? []) {
    const t = typeof e.rule === 'string' ? e.rule : JSON.stringify(e.rule ?? '');
    add({ ref: `escalation:${e.id}`, kind: 'escalation', title: 'Hand-over rule', text: clean(t, 1500) });
  }
  if (raw.negotiation) {
    const max = num(raw.negotiation.maxDiscountPercent);
    const auto = num(raw.negotiation.autoApprovalDiscountPercent);
    add({
      ref: 'negotiation',
      kind: 'negotiation',
      title: 'Discount limits',
      text: [
        max !== null ? `Highest discount allowed: ${max}%` : '',
        auto !== null ? `Discount the AI may give without approval: ${auto}%` : '',
      ]
        .filter(Boolean)
        .join('. '),
    });
  }
  for (const c of raw.categories ?? []) {
    add({
      ref: `category:${c.id}`,
      kind: 'category',
      title: `Product category ${clean(c.name, 120)}`,
      text: `${clean(c.name, 120)}: ${num(c.products) ?? 0} products, ${priceText(num(c.minPrice), num(c.maxPrice), clean(c.currency, 8), clean(c.unit, 30))}.${c.description ? ` ${clean(c.description, 600)}` : ''}`,
    });
  }
  for (const pr of (raw.products ?? []).slice(0, 60)) {
    const price = num(pr.price);
    add({
      ref: `product:${pr.id}`,
      kind: 'product',
      title: `Product ${clean(pr.name, 120)}`,
      text: `${clean(pr.name, 160)}${pr.category ? ` (category ${clean(pr.category, 80)})` : ''}: ${price !== null && price > 0 ? priceText(price, price, clean(pr.currency, 8), clean(pr.unit, 30)) : 'no price saved'}`,
    });
  }
  for (const k of raw.catalogKnowledge ?? []) {
    add({
      ref: `knowledge:${k.id}`,
      kind: 'knowledge',
      title: `Catalogue knowledge ${clean(k.name, 120)}`,
      text: `${clean(k.name, 120)}: ${clean(k.whatItIs, 600)}${k.answerMode ? ` (answer: ${clean(k.answerMode, 40)})` : ''}`,
    });
  }

  const teamContacts: SetupTeamContact[] = [];
  const ownPhones: string[] = [];
  (raw.numbers ?? []).forEach((n) => {
    const d = phoneDigits(n.phone);
    if (d.length < 8 || n.purpose === 'status_only' || isPlaceholderPhone(d)) return;
    ownPhones.push(d);
    add({
      ref: `number:${n.id}`,
      kind: 'number',
      title: `Business WhatsApp number ${clean(n.name, 80)}`,
      text: `${clean(n.name, 80) || 'WhatsApp'}: +${d}${n.purpose ? ` (${clean(n.purpose, 40)})` : ''}`,
    });
    teamContacts.push({
      name: clean(n.name, 80) || 'Business WhatsApp',
      phone: `+${d}`,
      role:
        n.isSalesNumber && purposeOf(raw) === 'sales'
          ? 'business WhatsApp (sales)'
          : 'business WhatsApp',
      source: `number:${n.id}`,
      needsOwnerCheck: false,
    });
  });
  for (const m of raw.members ?? []) {
    const d = phoneDigits(m.phone);
    if (d.length < 8 || ownPhones.includes(d) || isPlaceholderPhone(d)) continue;
    teamContacts.push({
      name: clean(m.name, 80) || 'Team member',
      phone: `+${d}`,
      role: clean(m.role, 30) || 'member',
      source: `member:${m.id}`,
      needsOwnerCheck: true,
    });
  }

  const keepPhones = teamContacts.map((c) => c.phone);
  (raw.chats ?? []).slice(0, 6).forEach((c, i) => {
    const lines = (c.lines ?? [])
      .slice(-24)
      .map((l) => {
        const who = l.role === 'customer' ? 'Customer' : l.role === 'staff' ? 'Team' : 'AI';
        return `${who}: ${anonymiseLine(clean(l.text, 600), { keepPhones })}`;
      })
      .filter((l) => l.length > 10);
    if (lines.length >= 4)
      add({ ref: `chat:${i + 1}`, kind: 'chat', title: `Real chat sample ${i + 1}`, text: lines.join('\n') });
  });

  const businessName =
    clean(p.companyName, 120) || clean(raw.slug, 80) || 'the business';
  const stats: Record<string, number> = {};
  for (const s of sources) stats[s.kind] = (stats[s.kind] ?? 0) + 1;
  return {
    organizationId: raw.organizationId,
    slug: raw.slug ?? null,
    businessName,
    purpose: purposeOf(raw),
    agentName: clean(p.agentIdentityName, 60),
    sources,
    teamContacts,
    ruleRefs,
    stats,
  };
}

/** The sources as one prompt block, cut to a character budget (chats and products go first when cut). */
export function sourcesBlock(
  sources: SetupSource[],
  opts: { maxChars?: number; kinds?: SetupSource['kind'][] } = {},
): string {
  const max = opts.maxChars ?? 60_000;
  const pick = opts.kinds ? sources.filter((s) => opts.kinds!.includes(s.kind)) : sources;
  const order: SetupSource['kind'][] = [
    'profile', 'brief', 'rule', 'playbook', 'negotiation', 'escalation', 'knowledge',
    'category', 'number', 'chat', 'product',
  ];
  const sorted = [...pick].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const parts: string[] = [];
  let used = 0;
  for (const s of sorted) {
    const block = `[${s.ref}] ${s.title}\n${s.text}`;
    if (used + block.length > max) {
      const room = max - used - s.ref.length - s.title.length - 20;
      if (room > 300) parts.push(`[${s.ref}] ${s.title}\n${s.text.slice(0, room)} …`);
      break;
    }
    parts.push(block);
    used += block.length + 2;
  }
  return parts.join('\n\n');
}

/**
 * One SQL statement returning the SetupRaw JSON of one org. The id is validated and inlined (the same
 * text runs in the app and through `psql -At` against prod, read-only). Chats: the workspace's own
 * conversations of the last 90 days with at least 3 customer and 3 business lines, preferring chats
 * whose lead reached a won / qualified stage, then the longest back-and-forth.
 */
export function setupSourcesSql(organizationId: string): string {
  if (!UUID.test(organizationId)) throw new Error('bad organization id');
  const O = `'${organizationId}'`;
  return `
WITH conv AS (
  SELECT c.id,
    count(*) FILTER (WHERE m.sender_type = 'customer') AS cust,
    count(*) FILTER (WHERE m.sender_type IN ('ai','user')) AS outb,
    bool_or(st.kind IN ('won') OR st.counts_as_qualified) AS good
  FROM conversations c
  JOIN messages m ON m.conversation_id = c.id AND m.organization_id = ${O}
    AND NOT m.is_internal AND m.deleted_at IS NULL AND m.created_at > now() - interval '90 days'
  LEFT JOIN leads l ON l.conversation_id = c.id AND l.organization_id = ${O} AND l.deleted_at IS NULL
  LEFT JOIN lead_stages st ON st.id = l.stage_id AND st.organization_id = ${O}
  WHERE c.organization_id = ${O} AND c.deleted_at IS NULL
  GROUP BY c.id
  HAVING count(*) FILTER (WHERE m.sender_type = 'customer') >= 3
     AND count(*) FILTER (WHERE m.sender_type IN ('ai','user')) >= 3
),
best AS (
  SELECT id, (CASE WHEN good THEN 100 ELSE 0 END) + least(cust, outb) * 2 + least(cust + outb, 40) AS score
  FROM conv ORDER BY score DESC LIMIT 5
)
SELECT json_build_object(
  'organizationId', o.id,
  'slug', o.slug,
  'profile', (SELECT json_build_object('companyName', b.company_name, 'industry', b.industry,
      'description', b.description, 'targetAudience', b.target_audience, 'toneOfVoice', b.tone_of_voice,
      'agentIdentityName', b.agent_identity_name, 'agentPersona', b.agent_persona,
      'advancedPrompt', b.advanced_prompt, 'aiPurpose', b.ai_purpose)
    FROM business_profiles b WHERE b.organization_id = o.id ORDER BY b.updated_at DESC LIMIT 1),
  'signupBrief', o.settings->'signupBrief',
  'rules', coalesce((SELECT json_agg(json_build_object('id', r.id, 'ruleName', r.rule_name, 'category', r.category,
      'content', r.content, 'priority', r.priority) ORDER BY r.priority DESC NULLS LAST, r.created_at)
    FROM ai_behavior_rules r WHERE r.organization_id = o.id AND r.is_active AND NOT coalesce(r.is_global, false)), '[]'::json),
  'playbooks', coalesce((SELECT json_agg(json_build_object('id', p.id, 'objectionType', p.objection_type, 'goal', p.goal,
      'instructions', p.instructions, 'responseFramework', p.response_framework))
    FROM objection_playbooks p WHERE p.organization_id = o.id AND p.is_active), '[]'::json),
  'escalationRules', coalesce((SELECT json_agg(json_build_object('id', e.id, 'rule', e.rule) ORDER BY e.priority)
    FROM escalation_rules e WHERE e.organization_id = o.id AND e.is_active), '[]'::json),
  'negotiation', (SELECT json_build_object('id', n.id, 'maxDiscountPercent', n.max_discount_percent,
      'autoApprovalDiscountPercent', n.auto_approval_discount_percent)
    FROM negotiation_rules n WHERE n.organization_id = o.id ORDER BY n.updated_at DESC LIMIT 1),
  'categories', coalesce((SELECT json_agg(x) FROM (
      SELECT pc.id, pc.name, pc.description, count(pr.id) AS products,
        min(pr.base_price) FILTER (WHERE pr.base_price > 0) AS "minPrice",
        max(pr.base_price) FILTER (WHERE pr.base_price > 0) AS "maxPrice",
        mode() WITHIN GROUP (ORDER BY pr.currency) AS currency,
        mode() WITHIN GROUP (ORDER BY pr.unit) AS unit
      FROM product_categories pc
      LEFT JOIN products pr ON pr.category_id = pc.id AND pr.organization_id = o.id
        AND pr.deleted_at IS NULL AND pr.is_active
      WHERE pc.organization_id = o.id AND pc.deleted_at IS NULL
      GROUP BY pc.id ORDER BY count(pr.id) DESC LIMIT 40) x), '[]'::json),
  'products', coalesce((SELECT json_agg(x) FROM (
      SELECT pr.id, pr.name, pc.name AS category, pr.base_price AS price, pr.currency, pr.unit
      FROM products pr LEFT JOIN product_categories pc ON pc.id = pr.category_id
      WHERE pr.organization_id = o.id AND pr.deleted_at IS NULL AND pr.is_active
      ORDER BY pr.updated_at DESC LIMIT 40) x), '[]'::json),
  'catalogKnowledge', coalesce((SELECT json_agg(json_build_object('id', k.id, 'name', k.name,
      'whatItIs', k.what_it_is, 'answerMode', k.answer_mode))
    FROM catalog_knowledge_entries k WHERE k.organization_id = o.id AND k.status = 'approved'), '[]'::json),
  'numbers', coalesce((SELECT json_agg(json_build_object('id', w.id, 'name', w.name, 'phone', w.phone_number,
      'purpose', w.purpose, 'isSalesNumber', w.is_sales_number))
    FROM whatsapp_instances w WHERE w.organization_id = o.id), '[]'::json),
  'members', coalesce((SELECT json_agg(json_build_object('id', om.id, 'name', u.name, 'role', om.role,
      'phone', coalesce(u.profile->>'phone', u.profile->>'phoneNumber')))
    FROM organization_memberships om JOIN users u ON u.id = om.user_id AND u.deleted_at IS NULL
    WHERE om.organization_id = o.id AND om.blocked_at IS NULL), '[]'::json),
  'chats', coalesce((SELECT json_agg(json_build_object('conversationId', best.id, 'score', best.score,
      'lines', (SELECT json_agg(json_build_object('role',
            CASE WHEN y.sender_type = 'customer' THEN 'customer'
                 WHEN y.sender_type = 'ai' OR y.ai THEN 'ai' ELSE 'staff' END,
            'text', left(y.content, 600)) ORDER BY y.created_at)
          FROM (SELECT mm.sender_type, mm.content, mm.created_at, (mm.metadata ? 'decisionTrace') AS ai FROM messages mm
                WHERE mm.conversation_id = best.id AND mm.organization_id = ${O}
                  AND NOT mm.is_internal AND mm.deleted_at IS NULL AND mm.sender_type <> 'system'
                  AND coalesce(mm.content, '') <> ''
                ORDER BY mm.created_at DESC LIMIT 24) y)) ORDER BY best.score DESC)
    FROM best), '[]'::json),
  'usage', json_build_object(
    'customerMessages7d', (SELECT count(*) FROM messages m WHERE m.organization_id = o.id
       AND m.sender_type = 'customer' AND m.created_at > now() - interval '7 days'),
    'aiReplies7d', (SELECT count(*) FROM messages m WHERE m.organization_id = o.id
       AND (m.sender_type = 'ai' OR m.metadata ? 'decisionTrace') AND m.created_at > now() - interval '7 days'),
    'dailySpendCapUsd', o.settings->'aiSettings'->'dailySpendCapUsd',
    'dailySpendCapCredits', o.settings->'aiSettings'->'dailySpendCapCredits')
)
FROM organizations o WHERE o.id = ${O}`;
}
