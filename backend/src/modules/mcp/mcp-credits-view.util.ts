/**
 * Credits are the only AI money a customer sees (owner 2026-11-18: "dollar nhi credits dikhao").
 * The server still prices, caps and logs AI in USD; on the MCP edge every customer tool's answer
 * turns USD fields into credits (`costUsd` → `costCredits`, `usdPerSecond` → `creditsPerSecond`,
 * `dailyBudgetUsd` → `dailyBudgetCredits` …) and caps / confirmations sent in credits are turned
 * back into the USD the services expect. Super Admin / Leadhood-only tools keep USD.
 */

/** Rates and flags that mention USD but are not an AI cost (left as they are). */
const NOT_MONEY = /^(usdInr|inrPerUsd|usdPerCredit|creditsPerUsd|unitsPerUsd|baselineUnitsPerUsd|usdFor1000Inr|seesUsd)$|NotCharged$/;

/** A cap / limit / balance is shown rounded; a cost is rounded UP (a paid step never shows 0). */
const CAP_LIKE = /cap|budget|limit|max|min|remaining|allowance|left/i;

/** Tool-specific fields that hold USD without saying so in their name. */
const TUNEUP_COST = new Set(['spend7d', 'spendPrev7d', 'costPerReply', 'costPerReplyPrev', 'spikeDaySpend']);
const BARE_COST_KEYS: Record<string, ReadonlySet<string>> = {
  get_agent_impact: new Set(['cost', 'costPerActiveMember', 'unassignedCost', 'costByOp']),
  get_ai_tuneup: TUNEUP_COST,
  run_ai_tuneup_task: TUNEUP_COST,
  list_ai_tuneup_history: TUNEUP_COST,
};

/** Rupee copies of an AI budget (the credits fields replace them). Real money in ₹ stays. */
const EMPLOYEE_BUDGET_INR = new Set(['limitInr', 'spentTodayInr', 'spentWeekInr', 'maxInr', 'inrPerUsd']);
const DROP_KEYS: Record<string, ReadonlySet<string>> = {
  get_ai_employee_budget: EMPLOYEE_BUDGET_INR,
  update_ai_employee_budget: EMPLOYEE_BUDGET_INR,
};

/** Is this an AI-money field in USD (by its name)? */
export function isUsdMoneyKey(key: string): boolean {
  return /usd/i.test(key) && !NOT_MONEY.test(key);
}

/** `costUsd` → `costCredits`, `usd` → `credits`, `usdPerSecond` → `creditsPerSecond`, `cost` → `costCredits`. */
export function creditsKeyFor(key: string): string {
  if (key === 'usd' || key === 'USD') return 'credits';
  if (key.startsWith('usd')) return `credits${key.slice(3)}`;
  if (key.includes('Usd')) return key.replace('Usd', 'Credits');
  if (key.includes('USD')) return key.replace('USD', 'Credits');
  return `${key}Credits`;
}

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/**
 * One USD amount as credits: a cost is rounded UP (to 0.1 under 10 credits, so a per-second or
 * per-reply price is not blown up; whole credits above), a cap is rounded to whole credits.
 */
export function usdToCredits(usd: number, rate: number, capLike = false): number {
  if (!(usd > 0)) return 0;
  const v = usd * rate;
  if (capLike) return Math.max(1, Math.round(v));
  if (v < 10) return Math.max(0.1, Math.ceil(v * 10 - 1e-9) / 10);
  return Math.ceil(v - 1e-9);
}

function convertMoney(value: unknown, rate: number, capLike: boolean): { ok: boolean; value: unknown } {
  if (value === null) return { ok: true, value: null };
  const n = num(value);
  if (n !== null) return { ok: true, value: usdToCredits(n, rate, capLike) };
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    // { replies: 0.5, checks: 0.2 } under a USD key: every number is USD.
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.every(([, v]) => v === null || num(v) !== null)) {
      return {
        ok: true,
        value: Object.fromEntries(entries.map(([k, v]) => [k, v === null ? null : usdToCredits(num(v)!, rate, capLike)])),
      };
    }
  }
  return { ok: false, value };
}

/**
 * A tool's answer with every USD money field turned into credits (rate = credits per USD). Unknown
 * rate (0) leaves the answer as it is. Text inside strings is not touched.
 */
export function creditsView(value: unknown, rate: number, toolName = ''): unknown {
  if (!(rate > 0)) return value;
  const bare = BARE_COST_KEYS[toolName];
  const drop = DROP_KEYS[toolName];
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 30 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (v instanceof Date || Buffer.isBuffer(v)) return v;
    const src = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(src)) {
      if (drop?.has(key)) continue;
      if (isUsdMoneyKey(key) || bare?.has(key)) {
        const conv = convertMoney(val, rate, CAP_LIKE.test(key));
        if (conv.ok) {
          const target = creditsKeyFor(key);
          // The service already sent credits under that name: keep those, drop the USD.
          if (!(target in src) && !(target in out)) out[target] = conv.value;
          continue;
        }
        if (typeof val === 'boolean') {
          out[key] = val;
          continue;
        }
      }
      out[key] = walk(val, depth + 1);
    }
    return out;
  };
  return walk(value, 0);
}

/**
 * Credit inputs (caps, confirmations) and the USD argument each one stands for. The org AI spend
 * caps (dailySpendCapCredits, monthlySpendCapCredits, serviceDailyCapCredits) are not here: they
 * are stored in credits as sent (buildBudgetPatch), so a later rate change keeps the number.
 */
const CREDIT_INPUTS: Record<string, string> = {
  confirmCostCredits: 'confirmCostUsd',
  dailyBudgetCredits: 'dailyBudgetUsd',
  assistantDailyCredits: 'assistantDailyUsd',
  memberDailyBudgetCredits: 'memberDailyBudgetUsd',
  monthlyBudgetCredits: 'monthlyBudgetUsd',
  maxAiVideoCreditsPerVideo: 'maxAiVideoUsdPerVideo',
};

/**
 * Arguments with credit caps / confirmations turned into the USD the services take (at any depth).
 * A confirmation is rounded UP to 6 decimals so it still covers the USD estimate it was shown from.
 * An argument sent in USD as well wins (older callers).
 */
export function creditArgsToUsd(args: Record<string, unknown>, rate: number): Record<string, unknown> {
  if (!(rate > 0) || !args || typeof args !== 'object') return args;
  const toUsd = (credits: number, confirm: boolean) => {
    if (!(credits > 0)) return 0;
    const usd = credits / rate;
    return confirm ? Math.ceil(usd * 1e6) / 1e6 : Math.round(usd * 1e6) / 1e6;
  };
  const conv = (v: unknown, confirm: boolean): unknown => {
    if (v === null || v === undefined) return v;
    const n = num(v);
    if (n !== null) return toUsd(n, confirm);
    if (typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, conv(x, confirm)]));
    }
    return v;
  };
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > 20 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const src = v as Record<string, unknown>;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(src)) {
      const usdKey = CREDIT_INPUTS[key];
      if (usdKey) {
        changed = true;
        if (!(usdKey in src)) out[usdKey] = conv(val, key === 'confirmCostCredits');
        continue;
      }
      const next = walk(val, depth + 1);
      if (next !== val) changed = true;
      out[key] = next;
    }
    return changed ? out : v;
  };
  return walk(args, 0) as Record<string, unknown>;
}

/** Super Admin / Leadhood-only tools keep USD (platform cost audit, vendor prices, tenants usage). */
export function isPlatformMoneyTool(description: string | undefined): boolean {
  return /^(Leadhood (super admin|only|workspace only)|Super Admin)/i.test((description || '').trim());
}
