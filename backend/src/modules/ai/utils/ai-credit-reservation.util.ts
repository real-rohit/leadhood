/**
 * Atomic credit check + reserve before a paid AI call (one Redis script per call, no SQL lock).
 *
 * The balance check used to read the balance and let the call run; parallel calls for one org all
 * saw the same "credits left" and could overdraw it together. Now each paid call reserves an
 * estimate in one hash per org (`ai:credits:resv:<org>`) inside the same Redis script that reads
 * the used counter and the top-up balance, so two calls can never both take the last credits.
 *
 * - kind `call`: one model / vendor call (assertSpendCapNotExceeded). Its reservation is removed when
 *   the call is logged (logUsage, logFailure, timed-out row) for the same operation, or by its TTL.
 * - kind `job`: an estimate for a whole job (assertCreditsFor, e.g. a Studio render). It is drawn
 *   down by every logged credit of the org until it is used up or its TTL ends.
 *
 * Field `<kind>|<op>|<id>` → value `<credits>|<expiresAtMs>`. Expired entries are dropped by both
 * scripts, and the whole hash expires after the longest TTL, so a crashed call frees itself.
 */

export type CreditReservationKind = 'call' | 'job';

export const creditReservationKey = (organizationId: string) =>
  `ai:credits:resv:${organizationId}`;

/** A model call that never logs (crash, lost process) frees its reservation after this. */
export const CALL_RESERVATION_TTL_MS = 3 * 60 * 1000;
/** A job estimate (Studio render, batch photos) is held this long at most. */
export const JOB_RESERVATION_TTL_MS = 20 * 60 * 1000;
/** What one call reserves when no estimate is given (a typical reply-turn model call). */
export const DEFAULT_CALL_RESERVE_USD = 0.01;

/** Operation names never hold `|`; an unnamed call is `-`. */
export function reservationOp(operationType?: string | null): string {
  const op = String(operationType || '')
    .replace(/\|/g, '_')
    .slice(0, 80);
  return op || '-';
}

export function reservationField(
  kind: CreditReservationKind,
  operationType: string | null | undefined,
  id: string,
): string {
  return `${kind}|${reservationOp(operationType)}|${id}`;
}

/**
 * KEYS: 1 reservations hash, 2 used counter, 3 top-up balance cache.
 * ARGV: 1 field, 2 credits needed (0 = any balance > 0), 3 credits to reserve, 4 expiresAtMs,
 *       5 nowMs, 6 allowance, 7 used (when the counter is missing), 8 top-up left (when the cache is
 *       missing), 9 hash TTL ms.
 * Returns { ok (1/0), credits available before this call (after other reservations), reserved }.
 */
export const RESERVE_CREDITS_LUA = `
local now = tonumber(ARGV[5])
local reserved = 0
local all = redis.call('HGETALL', KEYS[1])
for i = 1, #all, 2 do
  local v = all[i + 1]
  local sep = string.find(v, '|', 1, true)
  local amt = 0
  local exp = 0
  if sep then
    amt = tonumber(string.sub(v, 1, sep - 1)) or 0
    exp = tonumber(string.sub(v, sep + 1)) or 0
  end
  if exp <= now then
    redis.call('HDEL', KEYS[1], all[i])
  else
    reserved = reserved + amt
  end
end
local used = tonumber(redis.call('GET', KEYS[2]) or ARGV[7]) or 0
local topup = tonumber(redis.call('GET', KEYS[3]) or ARGV[8]) or 0
local allowance = tonumber(ARGV[6]) or 0
local planLeft = allowance - used
if planLeft < 0 then planLeft = 0 end
if topup < 0 then topup = 0 end
local avail = planLeft + topup - reserved
local need = tonumber(ARGV[2]) or 0
if avail <= 0 or (need > 0 and avail < need) then
  return {0, tostring(avail), tostring(reserved)}
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3] .. '|' .. ARGV[4])
local ttl = tonumber(ARGV[9])
if redis.call('PTTL', KEYS[1]) < ttl then redis.call('PEXPIRE', KEYS[1], ttl) end
return {1, tostring(avail), tostring(reserved)}
`;

/**
 * KEYS: 1 reservations hash. ARGV: 1 operation, 2 credits logged, 3 nowMs.
 * Removes the call reservation of this operation (else an unnamed `-` one), then draws the logged
 * credits down from job reservations, oldest expiry first. Returns { calls removed, credits drawn }.
 */
export const SETTLE_CREDITS_LUA = `
local now = tonumber(ARGV[3])
local op = ARGV[1]
local credits = tonumber(ARGV[2]) or 0
local all = redis.call('HGETALL', KEYS[1])
local callExact, callExactExp, callAny, callAnyExp = nil, nil, nil, nil
local jobs = {}
for i = 1, #all, 2 do
  local f = all[i]
  local v = all[i + 1]
  local sep = string.find(v, '|', 1, true)
  local amt = 0
  local exp = 0
  if sep then
    amt = tonumber(string.sub(v, 1, sep - 1)) or 0
    exp = tonumber(string.sub(v, sep + 1)) or 0
  end
  if exp <= now then
    redis.call('HDEL', KEYS[1], f)
  else
    local s1 = string.find(f, '|', 1, true)
    local kind = s1 and string.sub(f, 1, s1 - 1) or ''
    local rest = s1 and string.sub(f, s1 + 1) or ''
    local s2 = string.find(rest, '|', 1, true)
    local fop = s2 and string.sub(rest, 1, s2 - 1) or rest
    if kind == 'call' then
      if fop == op and (callExactExp == nil or exp < callExactExp) then callExact = f; callExactExp = exp end
      if fop == '-' and (callAnyExp == nil or exp < callAnyExp) then callAny = f; callAnyExp = exp end
    elseif kind == 'job' then
      table.insert(jobs, {f, amt, exp})
    end
  end
end
local removed = 0
local target = callExact or callAny
if target then
  redis.call('HDEL', KEYS[1], target)
  removed = 1
end
table.sort(jobs, function(a, b) return a[3] < b[3] end)
local drawn = 0
for _, j in ipairs(jobs) do
  if credits <= 0 then break end
  local take = math.min(credits, j[2])
  local left = j[2] - take
  if left <= 0.00001 then
    redis.call('HDEL', KEYS[1], j[1])
  else
    redis.call('HSET', KEYS[1], j[1], string.format('%.4f', left) .. '|' .. tostring(j[3]))
  end
  credits = credits - take
  drawn = drawn + take
end
return {removed, tostring(drawn)}
`;

export interface ReserveResult {
  ok: boolean;
  /** Credits the org could still use before this call (after the other reservations). */
  available: number;
  reserved: number;
}

/** Redis script reply → numbers. */
export function parseReserveReply(reply: unknown): ReserveResult {
  const r = Array.isArray(reply) ? reply : [];
  return {
    ok: Number(r[0]) === 1,
    available: parseFloat(String(r[1] ?? '0')) || 0,
    reserved: parseFloat(String(r[2] ?? '0')) || 0,
  };
}
