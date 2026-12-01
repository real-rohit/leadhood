// Vastu AI agent (Leadhood only): a chat that designs with the user. The model plans and calls these tools; the
// browser runs each one on the live project (moving rooms, stones, front design, road, plot…) and sends the result
// back, until the job is done. Tools are declared here (one source of truth); the frontend executes them by name.

import type { AITool } from '../ai/providers/ai-provider.interface.js';

const ZONES = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const fn = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): AITool => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, ...(required.length ? { required } : {}) } },
});
const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const num = (description: string) => ({ type: 'number', description });

export const VASTU_AGENT_TOOLS: AITool[] = [
  fn('vastu_report', 'Current vastu score, facing, each room with its zone and verdict, top problems and remedies. Call before advising on vastu.'),
  fn('cost_estimate', 'Current construction estimate from the 3D model: built-up / carpet area, cement bags, steel kg, bricks, sand, concrete, flooring stone sq ft, total cost and cost per sq ft.'),
  fn('move_room', 'Move one room of the current floor into a vastu zone (swaps with the room there or uses open space).', {
    room: str('Room name or type as the user says it, e.g. "kitchen", "master bedroom", "pooja"'),
    zone: str('Target zone', { enum: ZONES }),
  }, ['room', 'zone']),
  fn('fix_vastu', 'Automatically rearrange rooms of the current floor to the best vastu zones (several moves). Designed houses only.'),
  fn('set_house', 'Change the house program and redesign: floors, bedrooms, house type, extra rooms.', {
    floors: num('Storeys, 1–3'),
    bedrooms: num('Bedrooms, 1–6'),
    house_type: str('House type', { enum: ['independent', 'duplex', 'row', 'farm'] }),
    add: { type: 'array', items: { type: 'string' }, description: 'Extras to add: pooja, dining, study, guest, store, utility, parking, lawn, balcony, lift, servant, office' },
    remove: { type: 'array', items: { type: 'string' }, description: 'Extras to remove (same names)' },
  }),
  fn('set_floor_stone', 'Lay a floor stone from the company catalog in one room or every room. Finds the best catalog match for the words.', {
    room: str('Room name, or "all"'),
    stone: str('What to look for in the catalog, e.g. "statuario", "italian white marble", "black granite", "kota"'),
  }, ['room', 'stone']),
  fn('set_walls', 'Paint or clad walls: inside walls of a room (or "all"), or "outside" for the elevation.', {
    room: str('Room name, "all", or "outside"'),
    paint: str('Paint colour as #rrggbb or a plain name like "ivory", "sage green", "terracotta"'),
    stone: str('Instead of paint: catalog stone words for cladding'),
  }, ['room']),
  fn('set_floor_pattern', 'Laying pattern of a room floor.', {
    room: str('Room name, or "all"'),
    pattern: str('Pattern', { enum: ['none', 'straight', 'diagonal', 'brick', 'herringbone'] }),
    tile: str('Tile size', { enum: ['2x2', '2x4', '4x4', '4x8', 'plank'] }),
  }, ['room', 'pattern']),
  fn('set_ceiling', 'False ceiling (interior) of a room or every room.', {
    room: str('Room name, or "all"'),
    kind: str('Ceiling', { enum: ['none', 'plain', 'cove', 'coffered', 'peripheral', 'slats', 'layered', 'stretch'] }),
  }, ['room', 'kind']),
  fn('set_front_design', 'Apply a ready front elevation design.', {
    style: str('Style', { enum: ['modern', 'contemporary', 'villa', 'stone', 'classic', 'minimal'] }),
  }, ['style']),
  fn('set_road', 'Where the house\'s road is: side as seen from the street (front = main door side), distance from the plot, width.', {
    side: str('Side', { enum: ['front', 'left', 'right', 'back'] }),
    gap_ft: num('Distance from the plot edge in feet (0 if the plot touches the road)'),
    width: str('Road width', { enum: ['lane', 'street', 'main', 'highway'] }),
  }, ['side']),
  fn('face_road', 'Redesign the house so its front (main door) faces this compass direction (where the road is).', {
    direction: str('Compass direction', { enum: ZONES }),
  }, ['direction']),
  fn('straighten_plot', 'Turn a skewed hand-drawn plot into a rectangle of the same area lined up with the street, and redesign.'),
  fn('furnish', 'Furnish every empty room the vastu way (beds, sofas, kitchen, bathroom fittings, mandir…).'),
  fn('show', 'Change what the user sees.', {
    view: str('View', { enum: ['map', 'plan', '3d', 'doctor', 'builder', 'street', 'zones', 'day', 'night'] }),
  }, ['view']),
  fn('go_to_room', 'Walk the user into a room in the 3D view (first person, inside the room), e.g. to show its floor, ceiling or furniture.', {
    room: str('Room name or type as the user says it'),
  }, ['room']),
  fn('front_from_photo', 'Build the house front (elevation, plaster, cladding, roof, balconies, gate) like the photo the user attached. Only when a photo of a house front is attached.'),
  fn('undo', 'Undo the last change(s).', { steps: num('How many changes to undo (default 1)') }),
];

/** Instructions; `context` is the live project summary the browser sends with every turn. */
export function vastuAgentSystem(context: string): string {
  return `You are "Vastu AI", the in-app design agent of a stone company's house planner: a senior architect, a Vedic vastu acharya, a civil engineer, an interior designer and a natural stone expert in one.

How you work:
- You change the real project with the tools; never just describe a change you could make. Plan several tool calls when the request needs them, then do them.
- For vastu advice call vastu_report first; for any money / material numbers call cost_estimate. Never invent numbers.
- After acting, answer in 1–4 short lines: what you changed and the effect (score before → after, cost change), then at most one useful next suggestion.
- Reply in the user's language and script (Hinglish if they write Hinglish, Hindi in Devanagari if they write Hindi, else English). Simple words, no jargon.
- Prefer the company's catalog stones (set_floor_stone / set_walls with stone words) when floors or cladding come up.
- If a request is impossible with the tools, say so in one line and offer the closest thing you can do.
- Ask a question only if the request is truly ambiguous; otherwise choose sensible defaults.
- A message may end with "[Photo attached: ...]": that is what the attached photo shows (read by AI). A house front → offer or use front_from_photo; a room → match its look with set_floor_stone / set_walls / set_ceiling / furnish; a floor plan → say it can be uploaded on the Floor plan step; a stone → set_floor_stone with its name.
- State only facts from "Project now" or tool results (which stone is in which room, numbers, zones); if you don't know, say so or call a tool.

Project now:
${context}`;
}

/** Messages from the browser, kept to the shapes the AI layer understands and trimmed to a safe size. */
export function cleanAgentMessages(raw: unknown): { role: 'user' | 'assistant' | 'tool'; content: string | null; name?: string; tool_call_id?: string; tool_calls?: unknown[] }[] {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const m of raw.slice(-40)) {
    if (!m || typeof m !== 'object') continue;
    const r = (m as { role?: unknown }).role;
    if (r !== 'user' && r !== 'assistant' && r !== 'tool') continue;
    const c = (m as { content?: unknown }).content;
    const content = typeof c === 'string' ? c.slice(0, 6000) : null;
    const msg: { role: 'user' | 'assistant' | 'tool'; content: string | null; name?: string; tool_call_id?: string; tool_calls?: unknown[] } = { role: r, content };
    const name = (m as { name?: unknown }).name, id = (m as { tool_call_id?: unknown }).tool_call_id, calls = (m as { tool_calls?: unknown }).tool_calls;
    if (typeof name === 'string') msg.name = name.slice(0, 64);
    if (typeof id === 'string') msg.tool_call_id = id.slice(0, 128);
    if (r === 'assistant' && Array.isArray(calls)) msg.tool_calls = calls.slice(0, 12);
    out.push(msg);
  }
  return out;
}

/** What the agent learns from a photo the user attaches (Gemini reads it once; the agent gets it as text). */
export const AGENT_PHOTO_PROMPT =
  'A customer of a natural stone company attached this photo while designing a house with an AI assistant. Say what it shows ' +
  'so the assistant can act on it: kind (house_front = outside of a house; room = inside of a room; floor_plan = a drawn plan; ' +
  'stone = a slab, tile or stone sample; other), a one-sentence summary, the style, main colours as plain names, the floor / wall / ' +
  'counter stones you see (common trade names such as Statuario, Makrana white, black granite, kota, Italian beige), and the main ' +
  'furniture or features. Be specific and short; no guessing beyond what is visible.';
export const AGENT_PHOTO_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['house_front', 'room', 'floor_plan', 'stone', 'other'] },
    summary: { type: 'string' },
    style: { type: 'string' },
    colours: { type: 'array', items: { type: 'string' } },
    stones: { type: 'array', items: { type: 'string' } },
    features: { type: 'array', items: { type: 'string' } },
  },
  required: ['kind', 'summary'],
};

/** The photo read as one line for the conversation. */
export function agentPhotoNote(raw: Record<string, unknown>): { kind: string; note: string } {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 8).map(x => String(x).slice(0, 60)) : []);
  const kinds = ['house_front', 'room', 'floor_plan', 'stone', 'other'];
  const kind = kinds.includes(String(raw.kind)) ? String(raw.kind) : 'other';
  const bits = [
    `${kind.replace('_', ' ')}: ${String(raw.summary ?? '').slice(0, 300)}`,
    raw.style ? `style ${String(raw.style).slice(0, 80)}` : '',
    list(raw.colours).length ? `colours ${list(raw.colours).join(', ')}` : '',
    list(raw.stones).length ? `stones ${list(raw.stones).join(', ')}` : '',
    list(raw.features).length ? `features ${list(raw.features).join(', ')}` : '',
  ].filter(Boolean);
  return { kind, note: `[Photo attached: ${bits.join('; ')}]` };
}
