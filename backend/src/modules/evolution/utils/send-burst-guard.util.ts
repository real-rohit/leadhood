import { createHash } from 'crypto';
import type { WhatsappSendSafetySettings } from './send-safety.util.js';

/**
 * Send burst guard for WhatsApp Web (Evolution) numbers. Bursts (30 photos to one chat in a
 * minute, the same text to 25 chats in 10 minutes) get a number flagged by WhatsApp. Sends are
 * never dropped: each send takes the next free slot per chat, per number and per repeated text,
 * and waits for it when the burst allowance is used up.
 *
 * Generic cell rate: each key keeps a "theoretical arrival time" (tat). A send at `now` moves tat
 * to max(tat, now) + interval and may go at tat_new - burst * interval.
 */
export interface RateRule {
  key: string;
  /** Milliseconds between sends once the burst is used. */
  intervalMs: number;
  /** How many sends may go back to back before spacing starts. */
  burst: number;
}

/** Only texts this long count as "the same text" (short "ok" / "thanks" repeat by nature). */
export const SAME_TEXT_MIN_LENGTH = 20;
const SAME_TEXT_WINDOW_MS = 10 * 60 * 1000;

export function normalizeForRepeat(text: string | null | undefined): string {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function burstRules(
  settings: Pick<
    WhatsappSendSafetySettings,
    'perChatPerMinute' | 'perNumberPerMinute' | 'sameTextPer10Min'
  >,
  input: { providerInstanceId: string; to: string; text?: string | null },
): RateRule[] {
  const pid = input.providerInstanceId;
  const chat = String(input.to || '').replace(/[^\d@a-z.-]/gi, '');
  const rules: RateRule[] = [
    {
      key: `evo_burst:n:${pid}`,
      intervalMs: 60_000 / settings.perNumberPerMinute,
      burst: settings.perNumberPerMinute,
    },
  ];
  if (chat) {
    rules.push({
      key: `evo_burst:c:${pid}:${chat}`,
      intervalMs: 60_000 / settings.perChatPerMinute,
      burst: settings.perChatPerMinute,
    });
  }
  const norm = normalizeForRepeat(input.text);
  if (norm.length >= SAME_TEXT_MIN_LENGTH) {
    const hash = createHash('sha1').update(norm).digest('hex').slice(0, 16);
    rules.push({
      key: `evo_burst:t:${pid}:${hash}`,
      intervalMs: SAME_TEXT_WINDOW_MS / settings.sameTextPer10Min,
      burst: settings.sameTextPer10Min,
    });
  }
  return rules;
}

/**
 * Reserve one slot on every rule atomically and return the time the send may go (ms epoch).
 * The send takes the latest slot of all rules; each tat moves to that time + its interval, so a
 * waiting send keeps its place and later sends queue behind it.
 * KEYS = rule keys; ARGV = now, then intervalMs and burst per key.
 */
export const RESERVE_SLOT_LUA = `
local now = tonumber(ARGV[1])
local n = #KEYS
local allow = now
local tats = {}
for i = 1, n do
  local interval = tonumber(ARGV[2 + (i - 1) * 2])
  local burst = tonumber(ARGV[3 + (i - 1) * 2])
  local tat = tonumber(redis.call('GET', KEYS[i]) or '0')
  if tat < now then tat = now end
  tats[i] = tat
  local a = tat + interval - burst * interval
  if a > allow then allow = a end
end
for i = 1, n do
  local interval = tonumber(ARGV[2 + (i - 1) * 2])
  local burst = tonumber(ARGV[3 + (i - 1) * 2])
  local tat = tats[i]
  local base = tat
  if allow > base then base = allow end
  local nextTat = base + interval
  local ttl = math.ceil((nextTat - now) / 1000) + math.ceil(interval * burst / 1000) + 60
  redis.call('SET', KEYS[i], tostring(nextTat), 'EX', ttl)
end
return tostring(allow)
`;

/** Same as RESERVE_SLOT_LUA, in TypeScript (the spec checks the two agree on one flow). */
export function reserveSlot(
  store: Map<string, number>,
  rules: RateRule[],
  now: number,
): number {
  let allow = now;
  const tats = rules.map((r) => Math.max(store.get(r.key) ?? 0, now));
  rules.forEach((r, i) => {
    allow = Math.max(allow, tats[i] + r.intervalMs - r.burst * r.intervalMs);
  });
  rules.forEach((r, i) => {
    store.set(r.key, Math.max(tats[i], allow) + r.intervalMs);
  });
  return allow;
}
