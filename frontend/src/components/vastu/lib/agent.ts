// Vastu AI agent, browser side (Leadhood only): the compact project summary the model reads every turn, and the
// small helpers its tools need (finding a room by what the user called it, turning colour words into paint).
// The tools themselves run in editor/VastuEditor.tsx; their declarations live in the backend (vastu-agent.ts).

import { FT } from './geo';
import { STOREY_M, type House3D } from './house3d';
import type { HouseDesign, Results, VastuState } from './types';

const r1 = (n: number) => Math.round(n * 10) / 10;

/** What the agent can ask the 3D view to show: street, zones, day / night, or walk into a room (by room id). */
export type View3D = 'street' | 'zones' | 'day' | 'night' | { room: string };
let pending3d: View3D | null = null;
/** Sends a command to the 3D view; kept until the view takes it, as it may only be mounting now. */
export function send3d(what: View3D) {
  pending3d = what;
  globalThis.dispatchEvent?.(new CustomEvent('vastu:3d', { detail: what }));
}
/** The command waiting for the 3D view, cleared once taken. */
export function take3d(): View3D | null {
  const p = pending3d;
  pending3d = null;
  return p;
}

/** What the model needs to know about the project right now, in a few hundred words. */
export function agentContext(s: VastuState, r: Results | null, m: House3D | null): string {
  const L: string[] = [];
  L.push(`Flow: ${s.flow === 'build' ? 'designing a new house from the plot' : 'checking an uploaded plan'}.`);
  if (s.plotPts?.length) L.push(`Plot drawn on the map: ${s.plotPts.length} corners${s.shape ? `, ${s.shape.sqft} sq ft` : ''}.`);
  if (s.flow === 'build') {
    const h = s.house;
    L.push(`House: ${h.type}, ${h.floors} floor(s), ${h.beds} bedroom(s), extras: ${h.extras.join(', ') || 'none'}, setbacks ft (front/back/left/right): ${h.sb.front}/${h.sb.back}/${h.sb.left}/${h.sb.right}.`);
  }
  if (r) {
    L.push(`Vastu score ${r.score ?? 'n/a'}/100. Facing ${r.z16} (${r1(r.face)}°)${r.door ? `, main door in ${r.door.z16} (pada ${r.door.pada.code ?? ''} ${r.door.pada.name ?? ''})` : ''}.`);
    const rooms = r.rooms.map(rm => `${rm.label || rm.name} in ${rm.z}${rm.fx ? ` (${rm.fx})` : ''}`);
    if (rooms.length) L.push(`Rooms on the current floor: ${rooms.join('; ')}.`);
    const bad = r.issues.slice(0, 5).map(i => `${i.title}${i.fix ? ` (fix: ${i.fix})` : ''}`);
    if (bad.length) L.push(`Top issues: ${bad.join(' | ')}.`);
  }
  if (m) {
    L.push(`3D: ${m.storeys.length} storey(s), height ${r1((m.storeys.length * STOREY_M) / FT)} ft; storeys: ${m.storeys.map(st => `${st.name} (${st.slabs.filter(sl => sl.roomId && !sl.outside).map(sl => sl.name).join(', ')})`).join('; ')}.`);
  }
  const d: HouseDesign | null | undefined = s.design;
  if (d) {
    const stones = [d.defaultStone?.name && `default floor ${d.defaultStone.name}`, ...Object.entries(d.floorStone ?? {}).slice(0, 8).map(([id, st]) => `${roomName(m, id) ?? id}: ${st.name}`)].filter(Boolean);
    if (stones.length) L.push(`Floor stones: ${stones.join('; ')}.`);
    if (d.facade) L.push(`Front design: ${d.facade.description || 'custom'}.`);
    if (d.road) L.push(`Road set by user: ${d.road.side}, ${Math.round(d.road.gap / FT)} ft away, ${d.road.width} m wide.`);
    if (d.objects?.length) L.push(`Furniture placed: ${d.objects.length} items.`);
  }
  return L.join('\n');
}

const roomName = (m: House3D | null, id: string) => m?.storeys.flatMap(st => st.slabs).find(sl => sl.roomId === id)?.name ?? null;

const norm = (t: string) => t.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Words people use for room types (English and Hinglish). */
const ALIASES: Record<string, string[]> = {
  kitchen: ['kitchen', 'rasoi', 'rasoda'], master_bedroom: ['master', 'master bedroom', 'master bed'], bedroom: ['bedroom', 'bed room', 'kamra', 'room'],
  kids_bedroom: ['kids', 'children', 'bachon'], guest_bedroom: ['guest'], pooja: ['pooja', 'puja', 'mandir', 'temple'], toilet: ['toilet', 'bathroom', 'washroom', 'bath'],
  living: ['living', 'drawing', 'hall', 'baithak'], dining: ['dining'], study: ['study', 'padhai'], staircase: ['stair', 'seedhi', 'sidhi'], store: ['store', 'storage'],
  parking: ['parking', 'garage'], balcony: ['balcony'], utility: ['utility', 'wash area'], office: ['office'], lounge: ['lounge', 'family'],
};

/**
 * Index of the room the user means among `rooms` (name + type): an exact name, else a name containing the words,
 * else the first room of a matching type. -1 when nothing fits.
 */
export function findRoom(rooms: { name: string; type: string }[], said: string): number {
  const q = norm(said);
  if (!q) return -1;
  let i = rooms.findIndex(r => norm(r.name) === q);
  if (i >= 0) return i;
  i = rooms.findIndex(r => norm(r.name).includes(q) || q.includes(norm(r.name)));
  if (i >= 0) return i;
  for (const [type, words] of Object.entries(ALIASES)) {
    if (words.some(w => q.includes(w))) {
      i = rooms.findIndex(r => r.type === type);
      if (i >= 0) return i;
    }
  }
  return -1;
}

/** Paint colours by everyday name (also Hindi words); hex passes through. */
const PAINT_WORDS: Record<string, number> = {
  white: 0xf5f3ee, 'off white': 0xf1ece0, ivory: 0xf3ead2, cream: 0xf1e3c4, beige: 0xe3d3b6, sand: 0xd9c6a2, grey: 0xb9bcbf, gray: 0xb9bcbf,
  'light grey': 0xd4d6d8, charcoal: 0x45484c, black: 0x222326, 'sage green': 0xb5c2a5, green: 0x8fae7a, mint: 0xcfe5d2, 'sky blue': 0xbcd6ea,
  blue: 0x6f93b8, navy: 0x2f4060, yellow: 0xf1d98a, mustard: 0xd6a64a, peach: 0xf3c9a8, pink: 0xeec3c6, terracotta: 0xc0704f, brown: 0x8a5a3b,
  maroon: 0x7a2f2a, lavender: 0xcfc4e2, safed: 0xf5f3ee, peela: 0xf1d98a, hara: 0x8fae7a, neela: 0x6f93b8, gulabi: 0xeec3c6, laal: 0xb5473a, red: 0xb5473a,
};
/** '#rrggbb' for a colour word or hex, null when unknown. */
export function paintFromWords(said: string): string | null {
  const q = norm(said);
  if (/^#?[0-9a-f]{6}$/.test(q)) return q.startsWith('#') ? q : `#${q}`;
  const hit = Object.keys(PAINT_WORDS).sort((a, b) => b.length - a.length).find(k => q.includes(k));
  return hit ? `#${PAINT_WORDS[hit].toString(16).padStart(6, '0')}` : null;
}
