/**
 * The map the live architecture page draws: services, the Redis job queues between them,
 * and which way work moves. Laid out in lanes, left to right in the order work happens:
 * the middle lane is a customer message, the back lane is timers, the front lane is data.
 * Queue names match the BullMQ queues on the server; a queue the map doesn't know shows
 * up in the back row once it gets work.
 */

export type Tone = 'cyan' | 'gold' | 'live' | 'violet' | 'alert' | 'text';

export type ServiceNode = {
  id: string;
  tone: Tone;
  pos: [number, number, number];
  /** Raise the label, so neighbours' names don't overlap. */
  lift?: boolean;
};

export type QueueRoute = {
  /** Short name drawn on the map; the panel shows the full queue name. */
  short: string;
  /** Where its jobs come from. */
  from: string[];
  /** Where finished jobs hand work to. */
  to: string[];
  pos: [number, number, number];
};

/** Lane depth (z) and column (x) spacing in world units. */
const LANE = 58;
const COL = 27;
const x = (col: number) => col * COL;

export const SERVICES: ServiceNode[] = [
  { id: 'whatsapp', tone: 'live', pos: [x(-4), 0, 0], lift: true },
  { id: 'channels', tone: 'cyan', pos: [x(-4), 0, LANE] },
  { id: 'api', tone: 'cyan', pos: [x(-3), 0, 0] },
  { id: 'ai', tone: 'violet', pos: [x(1), 0, 0] },
  { id: 'storage', tone: 'text', pos: [x(-1), 0, LANE * 1.75] },
  { id: 'db', tone: 'cyan', pos: [x(2), 0, LANE] },
  { id: 'socket', tone: 'gold', pos: [x(3), 0, LANE], lift: true },
  { id: 'apps', tone: 'live', pos: [x(4), 0, LANE] },
];

/** Known queues: their place over the Redis deck and the services around them. */
export const QUEUE_ROUTES: Record<string, QueueRoute> = {
  // Middle lane: a customer message, in order.
  'evolution-webhooks': { short: 'webhooks', from: ['api'], to: ['message-aggregation'], pos: [x(-2), 0, 0] },
  'message-aggregation': { short: 'aggregate', from: ['evolution-webhooks'], to: ['message-processing'], pos: [x(-1), 0, 0] },
  'message-processing': { short: 'process', from: ['message-aggregation'], to: ['ai', 'db'], pos: [x(0), 0, 0] },
  'outbound-messages': { short: 'outbound', from: ['ai', 'followups', 'broadcasts'], to: ['whatsapp'], pos: [x(2), 0, 0] },
  // Back lane: timers and scheduled work.
  'instance-health': { short: 'line health', from: ['whatsapp'], to: ['db'], pos: [x(-3), 0, -LANE] },
  'ai-auto-resume': { short: 'ai resume', from: ['db'], to: ['message-processing'], pos: [x(-2), 0, -LANE] },
  broadcasts: { short: 'broadcasts', from: ['api'], to: ['outbound-messages'], pos: [x(-1), 0, -LANE] },
  followups: { short: 'follow-ups', from: ['db'], to: ['outbound-messages'], pos: [x(0), 0, -LANE] },
  'group-bot': { short: 'group bot', from: ['whatsapp'], to: ['ai'], pos: [x(1), 0, -LANE] },
  'escalation-reminders': { short: 'escalations', from: ['db'], to: ['socket'], pos: [x(2), 0, -LANE] },
  // Front lane: data in and out.
  'indiamart-pull': { short: 'indiamart', from: ['channels'], to: ['api'], pos: [x(-3), 0, LANE] },
  'media-ingest': { short: 'media', from: ['api'], to: ['storage'], pos: [x(-2), 0, LANE] },
  'task-engine': { short: 'tasks', from: ['db'], to: ['db'], pos: [x(-1), 0, LANE] },
  'memory-extraction': { short: 'memory', from: ['ai'], to: ['db'], pos: [x(1), 0, LANE] },
  'product-embed': { short: 'embed', from: ['db'], to: ['ai'], pos: [x(0), 0, LANE] },
  'catalog-sync': { short: 'catalog', from: ['db'], to: ['whatsapp'], pos: [x(1), 0, LANE * 1.75] },
};

/** The plate everything stands on: x and z extent. */
export const DECK = { minX: x(-4.4), maxX: x(4.4), minZ: -LANE * 2.2, maxZ: LANE * 2.2 };

/** The three lanes drawn on the plate, front to back. */
export const LANES: Array<{ id: 'timers' | 'messages' | 'data'; z: number }> = [
  { id: 'timers', z: -LANE },
  { id: 'messages', z: 0 },
  { id: 'data', z: LANE },
];

/** Places for queues the map doesn't know: a back row, in order of first activity. */
export function backRowSlot(index: number): [number, number, number] {
  const perRow = 8;
  const row = Math.floor(index / perRow);
  return [x(-2.5) + (index % perRow) * (COL * 0.7), 0, -LANE * (1.75 + row * 0.4)];
}

/** Route for any queue: known ones from the map, the rest feed the database. */
export function routeFor(name: string, unknownIndex = 0): QueueRoute {
  return (
    QUEUE_ROUTES[name] || {
      short: name.length > 14 ? `${name.slice(0, 13)}…` : name,
      from: ['api'],
      to: ['db'],
      pos: backRowSlot(unknownIndex),
    }
  );
}

/** Service-to-service links that carry work without a queue in between. */
export const DIRECT_LINKS: Array<[string, string]> = [
  ['whatsapp', 'api'],
  ['channels', 'api'],
  ['ai', 'db'],
  ['db', 'socket'],
  ['socket', 'apps'],
];
