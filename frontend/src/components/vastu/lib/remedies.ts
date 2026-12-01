// Vastu doctor (Leadhood only): for every problem `computeResults` finds, first the ways to fix it by rearranging
// (move / swap the room, move the main door into a good pada), then traditional non-demolition remedies (upay) with
// what to do, where, materials, the pancha bhoota element and the zone's ruling deity / planet. Also the five-element
// balance of the plan and the 81-pada Vastu Purusha Mandala laid over the built area.
// Remedy texts are knowledge data in English, like ROOM_WHY / ROOM_TIP in vastu.ts.

import { D2R, norm } from './geo';
import { idealSpots, roomMoveOptions, type FloorCtx, type RoomMoveOption } from './fix';
import type {
  Dir8, Finish, Floor, Fx, PadaSide, PlanPoint, Rect, Results, RoomResult, RoomType, Side, StoneRef, VastuState, Zone16,
} from './types';
import {
  CUT_INFO, EXT_INFO, PADAS, Z16, ZNAME, bearingFrac, planSizeM, roomPoints, roomWeight, ruleOf, zone16,
} from './vastu';

// ---------- pancha bhoota ----------

export type Element = 'earth' | 'water' | 'fire' | 'air' | 'space';
export const ELEMENTS: Element[] = ['water', 'air', 'fire', 'earth', 'space'];

/** Element of each of the 16 zones (N / NE water, E air, SE / S fire, SW earth, W space, NW air). */
export const ZONE_ELEMENT: Record<Zone16, Element> = {
  N: 'water', NNE: 'water', NE: 'water', ENE: 'air', E: 'air', ESE: 'air', SE: 'fire', SSE: 'fire',
  S: 'fire', SSW: 'earth', SW: 'earth', WSW: 'space', W: 'space', WNW: 'space', NW: 'air', NNW: 'water',
};

/** Colours, shapes and things that carry each element (used in the remedies). */
export const ELEMENT_INFO: Record<Element, { colours: string[]; shape: string; things: string[] }> = {
  water: { colours: ['blue', 'black'], shape: 'wavy', things: ['a glass bowl of clean water', 'a small water fountain', 'a crystal'] },
  air: { colours: ['green'], shape: 'long rectangle', things: ['healthy green plants', 'wooden items'] },
  fire: { colours: ['red', 'orange', 'pink'], shape: 'triangle', things: ['a lamp or red bulb', 'a candle stand'] },
  earth: { colours: ['yellow', 'beige', 'light brown'], shape: 'square', things: ['clay pots', 'stone or granite pieces', 'heavy furniture'] },
  space: { colours: ['white', 'grey', 'golden', 'silver'], shape: 'circle', things: ['brass or metal bowls', 'a bell', 'open, clutter-free space'] },
};

/** Generating cycle (water feeds air / wood, air feeds fire, fire makes earth, earth gives metal / space, space holds water). */
export const ELEMENT_FEEDS: Record<Element, Element> = { water: 'air', air: 'fire', fire: 'earth', earth: 'space', space: 'water' };
/** Controlling cycle (water puts out fire, fire melts metal / space, space cuts air / wood, air breaks earth, earth blocks water). */
export const ELEMENT_CONTROLS: Record<Element, Element> = { water: 'fire', fire: 'space', space: 'air', air: 'earth', earth: 'water' };

export type ElementRelation = 'same' | 'support' | 'clash';
/** How an element placed in a zone gets on with the zone's own element. */
export function elementRelation(placed: Element, zone: Element): ElementRelation {
  if (placed === zone) return 'same';
  if (ELEMENT_FEEDS[placed] === zone || ELEMENT_FEEDS[zone] === placed) return 'support';
  return 'clash';
}
/** The element that reconciles two clashing elements: fed by the controller and feeding the controlled one. Null when they do not clash. */
export function bridgeElement(a: Element, b: Element): Element | null {
  if (ELEMENT_CONTROLS[a] === b) return ELEMENT_FEEDS[a];
  if (ELEMENT_CONTROLS[b] === a) return ELEMENT_FEEDS[b];
  return null;
}

/** Element a room carries (null = no element of its own, e.g. a toilet is a disposal space). */
export const ROOM_ELEMENT: Record<RoomType, Element | null> = {
  kitchen: 'fire', master_bedroom: 'earth', bedroom: 'earth', kids_bedroom: 'space', guest_bedroom: 'air', pooja: 'water',
  toilet: null, living: 'air', dining: 'space', study: 'space', staircase: 'earth', store: 'earth', ug_water: 'water',
  oh_tank: 'earth', septic: null, parking: 'air', balcony: 'air', lounge: 'air', utility: 'air', lift: 'earth',
  servant: 'air', office: 'water', other: null,
};

/** Ruling deity and planet of each zone (the main directions' devta; sub-zones carry the two entrance padas they hold). */
export const ZONE_RULER: Record<Zone16 | 'centre', string> = {
  N: 'Kuber, Soma · Mercury', NNE: 'Bhujag, Aditi · Mercury / Jupiter', NE: 'Ishaan (Shiva) · Jupiter', ENE: 'Parjanya, Jayant · Jupiter / Sun',
  E: 'Indra, Surya · Sun', ESE: 'Satya, Bhrisha · Sun / Venus', SE: 'Agni · Venus', SSE: 'Pusha, Vitatha · Venus / Mars',
  S: 'Yama · Mars', SSW: 'Gandharva, Bhringraj · Mars / Rahu', SW: 'Nairutya (Pitra) · Rahu', WSW: 'Dauvarik, Sugreev · Rahu / Saturn',
  W: 'Varun · Saturn', WNW: 'Asura, Shosha · Saturn / Moon', NW: 'Vayu · Moon', NNW: 'Naga, Mukhya · Moon / Mercury',
  centre: 'Brahma · all nine planets',
};

/** Metal for strips / helix in each zone, after the zone planet (Mercury brass, Sun copper, Rahu lead, Saturn iron, Moon aluminium). */
export const ZONE_METAL: Record<Zone16, string> = {
  N: 'brass', NNE: 'brass', NE: 'copper', ENE: 'copper', E: 'copper', ESE: 'copper', SE: 'copper', SSE: 'copper',
  S: 'copper', SSW: 'lead', SW: 'lead', WSW: 'lead', W: 'steel (iron)', WNW: 'zinc', NW: 'aluminium', NNW: 'aluminium',
};
const DIR_ZONE: Record<Dir8, Zone16> = { N: 'N', NE: 'NE', E: 'E', SE: 'SE', S: 'S', SW: 'SW', W: 'W', NW: 'NW' };

// ---------- remedy templates ----------

/** Where a remedy goes: in the room, in the zone, at the main door or in the centre. */
type At = 'room' | 'zone' | 'door' | 'centre';
interface Tpl { t: string; w: string; m: string[]; e: Element; at?: At }
const R = (t: string, w: string, m: string[], e: Element, at?: At): Tpl => ({ t, w, m, e, at });

/** Remedies for a room that cannot be moved, per room type (placeholders: {zone} {metal} {room}). */
export const ROOM_REMEDIES: Record<RoomType, Tpl[]> = {
  kitchen: [
    R('Stove in the SE of the kitchen', 'Move the gas stove to the South-East corner of the kitchen and cook facing East. This alone brings back much of the fire zone benefit.', ['gas stove'], 'fire'),
    R('Keep fire and water apart', 'Keep the sink and the stove at least 2 ft apart. If they sit side by side, put a green plant or a wooden chopping board between them.', ['green plant', 'wooden board'], 'air'),
    R('Fire colours in the kitchen', 'Use red, orange or pink on one kitchen wall, the dado tiles or the platform edging (a red granite edge works well) to strengthen fire.', ['red / orange tiles', 'red granite edging'], 'fire'),
    R('Evening lamp', 'Keep a small red bulb or a ghee lamp lit in the South-East corner of the kitchen every evening.', ['red bulb or ghee lamp'], 'fire'),
  ],
  master_bedroom: [
    R('Bed in the SW of the room', 'Place the bed in the South-West part of the room and sleep with your head towards the South (or East).', ['solid wooden bed'], 'earth'),
    R('Earth colours', 'Paint the walls beige, cream, peach or light brown and use a warm stone or wooden floor; avoid blue, black and bright red.', ['beige / cream paint', 'beige marble or wooden flooring'], 'earth'),
    R('Heavy wardrobe on the S / W wall', 'Keep the almirah and other heavy furniture on the South or West wall of the room to add stability.', ['wardrobe / almirah'], 'earth'),
    R('Couple photo in the SW', 'Hang a happy photo of the couple (or a pair of swans / mandarin ducks) on the South-West wall of the room.', ['couple photo in a wooden frame'], 'earth'),
  ],
  bedroom: [
    R('Head towards South or East', 'Keep the bed against the South or West wall and sleep with your head towards South or East, never North.', ['bed'], 'earth'),
    R('No mirror facing the bed', 'Remove or cover any mirror that reflects the bed while you sleep.', ['cloth cover for the mirror'], 'space'),
    R('Calm earthy colours', 'Use light earthy colours (cream, beige, light yellow) for walls and bed linen.', ['cream / beige paint'], 'earth'),
  ],
  kids_bedroom: [
    R('Study facing East or North', 'Place the study table so the child faces East or North while studying.', ['study table'], 'air'),
    R('Crystal globe on the desk', 'Keep a crystal globe or a small Saraswati picture in the North-East corner of the study table.', ['crystal globe', 'Saraswati picture'], 'water'),
    R('Fresh light colours', 'Use light green, light yellow or white in the room; avoid dark and red shades.', ['light green / yellow paint'], 'air'),
  ],
  guest_bedroom: [
    R('Keep it light and airy', 'Keep the furniture light and the room uncluttered so guests are comfortable but do not overstay.', ['light furniture'], 'air'),
    R('White or light grey walls', 'Use white, cream or light grey walls; add a small bowl of rock salt in a corner and change it every week.', ['white / light grey paint', 'rock salt bowl'], 'space'),
  ],
  pooja: [
    R('Face East or North while praying', 'Arrange the idols so that you face East or North while praying; idols should not face each other or touch the wall.', ['wooden mandir / marble platform'], 'water'),
    R('Copper kalash with water', 'Keep a copper kalash filled with clean water in the North-East of the pooja space; change the water daily.', ['copper kalash'], 'water'),
    R('Daily ghee lamp', 'Light a ghee lamp in the South-East of the pooja space every morning and evening.', ['brass diya', 'ghee'], 'fire'),
    R('Small mandir in the NE', 'Also keep a small mandir or a picture of your deity on the North-East wall of the house.', ['small mandir or deity picture'], 'water', 'zone'),
  ],
  toilet: [
    R('Rock salt bowl', 'Keep a glass or ceramic bowl of rock salt (sendha namak) or sea salt inside the toilet; replace it every week. Salt soaks up the negative energy.', ['rock salt / sea salt', 'glass bowl'], 'earth'),
    R('Door shut, lid down', 'Always keep the toilet door closed and the seat lid down; fit a good exhaust fan.', ['exhaust fan', 'door closer'], 'air'),
    R('Salt-water mopping', 'Mop the toilet floor with water mixed with a handful of sea salt twice a week.', ['sea salt'], 'water'),
    R('Dry and leak-free', 'Fix every leaking tap and flush at once; a wet toilet in the wrong zone doubles the dosh.', ['plumber'], 'water'),
    R('No deity pictures nearby', 'Never place deity pictures, the pooja or the locker on a wall shared with the toilet.', [], 'space'),
  ],
  living: [
    R('Seat the family in the SW of the room', 'Place the main sofa in the South-West part of the room so the family sits facing North or East.', ['sofa'], 'earth'),
    R('Keep N and E light', 'Keep the North and East of the room light and open; open those windows in the morning.', ['light curtains'], 'air'),
    R('Plant in the North', 'Keep a money plant or a green plant in the North of the room.', ['money plant'], 'air'),
  ],
  dining: [
    R('Eat facing East or North', 'Arrange the chairs so the head of the family eats facing East or North.', ['dining chairs'], 'space'),
    R('Fresh fruit bowl', 'Keep a bowl of fresh fruit on the dining table at all times (never empty).', ['fruit bowl'], 'earth'),
    R('Warm colours', 'Use light yellow, peach or cream on the dining walls; a square or rectangular table is best.', ['light yellow paint', 'square / rectangular table'], 'earth'),
  ],
  study: [
    R('Face East or North', 'Sit facing East or North while studying, with a solid wall (not a window) behind you.', ['study table'], 'air'),
    R('Saraswati / crystal on the desk', 'Keep a Saraswati picture or a crystal pyramid in the North-East corner of the desk.', ['Saraswati picture', 'crystal pyramid'], 'water'),
    R('Green plant on the desk', 'Keep a small healthy green plant on the East side of the desk.', ['small green plant'], 'air'),
  ],
  staircase: [
    R('Climb clockwise', 'The stairs should turn clockwise as you go up. If they turn anti-clockwise, place a small mirror on the landing wall facing up the stairs.', ['small mirror'], 'space'),
    R('Keep under the stairs empty', 'Never put the pooja, the kitchen or a toilet under the stairs; at most a light store, kept tidy.', [], 'space'),
    R('Bright and clean', 'Keep the staircase well lit; fix a brass strip on the first step.', ['bright light', 'brass strip'], 'fire'),
  ],
  store: [
    R('Heavy on the S / W side', 'Keep the heaviest sacks and boxes on the South and West side of the store.', ['heavy racks'], 'earth'),
    R('Never keep containers empty', 'Keep grain and pulse containers at least partly full; empty containers bring a feeling of lack.', ['grain containers'], 'earth'),
    R('Yellow walls', 'Paint the store yellow or beige.', ['yellow / beige paint'], 'earth'),
  ],
  ug_water: [
    R('Covered and leak-free', 'Keep the tank or borewell covered with a tight lid and check it for leaks every season.', ['tight lid'], 'water'),
    R('Do not draw water from a wrong-zone tank', 'If you can, dig a new borewell / tank in the North-East or North and stop using this one; fill the old one with sand.', ['sand to fill the old tank'], 'earth'),
  ],
  oh_tank: [
    R('Raised on a platform', 'Raise the overhead tank on a platform at least 1–2 ft above the roof, on legs, so its weight sits off the roof.', ['steel stand / platform'], 'earth'),
    R('Leak-free and covered', 'Keep the tank covered and fix any overflow or leak at once.', ['lid', 'overflow pipe'], 'water'),
  ],
  septic: [
    R('Sealed and clean', 'Keep the septic tank sealed, cleaned on time and away from the boundary corners.', ['sealed lid'], 'earth'),
    R('Sea salt on the lid', 'Sprinkle sea salt around the lid once a month and keep the area dry.', ['sea salt'], 'earth'),
  ],
  parking: [
    R('Park facing North or East', 'Park the vehicles facing North or East and keep the area free of junk.', [], 'air'),
    R('Light-coloured floor', 'Use a light-coloured floor (light granite / kota) in the parking.', ['light granite or kota stone'], 'earth'),
  ],
  balcony: [
    R('Light planters only', 'Keep only light planters and flowering plants; move heavy pots to the South-West of the house.', ['light planters', 'flowering plants'], 'air'),
    R('Keep it open', 'Do not cover the balcony fully; let light and air come in.', [], 'air'),
  ],
  lounge: [
    R('Bright and open', 'Keep the lounge bright and open towards North or East; sit in its South-West part.', ['light curtains'], 'air'),
    R('Family photo in the SW', 'Hang a happy family photo on the South-West wall of the lounge.', ['family photo'], 'earth'),
  ],
  utility: [
    R('Drain towards N or E', 'Slope the utility floor so the water drains towards North or East; keep the area dry.', ['floor slope'], 'water'),
    R('Washing machine in the NW', 'Keep the washing machine in the North-West part of the utility.', ['washing machine'], 'air'),
  ],
  lift: [
    R('Clutter-free lift lobby', 'Keep the lift lobby clean, bright and free of shoes or boxes.', ['bright light'], 'space'),
    R('Brass strip at the lift door', 'Fix a brass strip at the lift threshold on each floor.', ['brass strip'], 'space'),
  ],
  servant: [
    R('Clean and ventilated', 'Keep the room clean, ventilated and well lit.', ['window / exhaust'], 'air'),
  ],
  office: [
    R('Face North or East', 'Sit facing North or East with a solid wall behind you; avoid sitting under a beam.', ['office table'], 'water'),
    R('Locker opening to the North', 'Keep the cash locker in the South-West of the room so its door opens towards the North.', ['cash locker'], 'earth'),
    R('Kuber yantra / money plant', 'Place a Kuber yantra or a money plant on the North wall of the office.', ['Kuber yantra', 'money plant'], 'water'),
  ],
  other: [
    R('Keep it light and clutter-free', 'Keep that part of the house light, clean and clutter-free.', [], 'space'),
  ],
};

/** Extra remedies for the placements most schools treat as serious ('centre' = in the Brahmasthan). */
export const SPECIAL_REMEDIES: Partial<Record<RoomType, Partial<Record<Zone16 | 'centre', Tpl[]>>>> = {
  kitchen: {
    NE: [
      R('Plan to shift the kitchen', 'A kitchen in the North-East (Ishaan) burns the most sacred water corner. At the next renovation move it to the South-East or North-West.', [], 'water'),
      R('Cream / yellow kitchen', 'Until then paint the kitchen cream or light yellow and keep the stove in the South-East corner of the kitchen.', ['cream / yellow paint'], 'earth'),
      R('Brass pot of water', 'Keep a brass pot filled with water near the cooking platform and change the water daily.', ['brass pot'], 'water'),
    ],
    N: [R('Kuber yantra outside', 'Place a Kuber yantra on the North wall just outside the kitchen to protect the money flow.', ['Kuber yantra'], 'water')],
    NNE: [R('Copper vessel for health', 'Keep a copper vessel of drinking water in the North-East of the kitchen and drink from it daily; the NNE zone rules health.', ['copper vessel'], 'water')],
    SW: [
      R('Heavy and yellow', 'A South-West kitchen burns relationships. Keep heavy cabinets on its South / West walls, use yellow or beige tiles and avoid red.', ['yellow tiles', 'heavy cabinets'], 'earth'),
      R('Lead strip at the door', 'Fix a lead strip under the kitchen threshold.', ['lead strip'], 'earth'),
    ],
    centre: [R('Keep the centre of the kitchen open', 'Keep the stove off the centre of the house: put it in the South-East corner of the kitchen and keep the middle free.', [], 'space')],
  },
  toilet: {
    NE: [
      R('Shift at the next renovation', 'A toilet in the North-East is the most serious dosh. When you renovate, shift it to WNW, SSW or ESE and turn this into a store or a dry room.', [], 'water'),
      R('Copper helix / pyramid strip', 'Fix a copper Vastu helix or a set of copper pyramids on the outer wall of the toilet facing the North-East.', ['copper helix or pyramid strip'], 'water'),
      R('Sea salt in the NE corner', 'Keep an open bowl of sea salt in the North-East corner of the toilet and a crystal ball just outside it.', ['sea salt bowl', 'crystal ball'], 'water'),
    ],
    N: [
      R('Brass strip and green', 'Fix a brass strip under the threshold; paint the toilet light green or light blue; keep a money plant just outside (not inside).', ['brass strip', 'light green paint', 'money plant'], 'air'),
    ],
    NNE: [
      R('Health protection', 'Keep a snake plant or tulsi just outside the toilet and a bowl of sea salt inside; keep it spotless — NNE rules health.', ['snake plant / tulsi', 'sea salt'], 'air'),
    ],
    SW: [
      R('Lead strip and heavy weight', 'Fix a lead strip under the threshold; place a heavy stone or brass object on the South-West wall outside the toilet; use beige / yellow walls.', ['lead strip', 'heavy granite block', 'yellow paint'], 'earth'),
    ],
    centre: [
      R('Seal it when you can', 'A toilet in the Brahmasthan hurts the whole house. Plan to convert it into a store; until then keep it bone-dry, closed and with an exhaust always on.', [], 'space'),
      R('Brass pyramid above the door', 'Fix a brass Vastu pyramid above the toilet door, outside.', ['brass pyramid'], 'space'),
    ],
  },
  septic: {
    NE: [R('Copper pyramids around the lid', 'Place copper pyramids around the septic tank lid and plan to shift the tank to the North-West.', ['copper pyramids'], 'water')],
    N: [R('Brass strip and sealed lid', 'Seal the lid completely, fix a brass strip around it and keep the area dry.', ['brass strip'], 'water')],
    SW: [R('Lead and heavy cover', 'Cover the tank with a heavy stone slab and fix a lead strip around it.', ['heavy stone slab', 'lead strip'], 'earth')],
  },
  master_bedroom: {
    NE: [
      R('Keep the NE corner empty', 'Sleeping long in the North-East disturbs the head of the family. Keep the NE corner of the room empty with a crystal or a bowl of water; keep the bed in the room’s SW, head South.', ['crystal', 'glass bowl of water'], 'water'),
      R('No heavy furniture', 'Move heavy wardrobes out of this room or onto its South / West walls.', [], 'earth'),
    ],
    SE: [
      R('Soft colours, no red', 'A South-East bedroom brings arguments. Use cream or light pink, avoid red bed linen, and keep the bed in the room’s South-West.', ['cream / light pink paint'], 'earth'),
      R('Pair of white crystals', 'Keep a pair of white crystals or two rose quartz stones on the South-West side of the bed.', ['white crystals / rose quartz'], 'earth'),
    ],
  },
  pooja: {
    S: [R('Mandir facing East', 'With the pooja in the South, place the idols on the West side so you face East while praying, and keep a copper kalash in the room’s NE.', ['copper kalash'], 'water')],
    SW: [R('Small mandir in the NE as well', 'Keep the main daily prayer at a small mandir in the North-East; use this room only for festivals.', ['small mandir'], 'water', 'zone')],
    SSW: [R('Light lamp daily', 'Keep a ghee lamp lit and the room spotless; place the idols so you face East or North.', ['ghee lamp'], 'fire')],
  },
  staircase: {
    NE: [
      R('Make the stairs light', 'Stairs in the North-East press the lightest corner. Use open risers or a steel frame so they look light; keep the floor below them clean and empty.', ['open-riser or steel stairs'], 'space'),
      R('Copper pyramid and tulsi', 'Place a copper pyramid at the foot of the stairs and a tulsi plant near the North-East window.', ['copper pyramid', 'tulsi plant'], 'water'),
    ],
    N: [R('Brass strip and money plant', 'Fix a brass strip on every third step and keep a money plant at the foot of the stairs.', ['brass strip', 'money plant'], 'water')],
    centre: [
      R('Open, light stairs', 'Stairs in the Brahmasthan block the centre. Keep them open-riser and well lit, and keep the space under them empty.', ['open-riser stairs', 'bright light'], 'space'),
      R('Brass pyramid at the base', 'Place a brass or copper pyramid at the base of the stairs.', ['brass pyramid'], 'space'),
    ],
  },
  ug_water: {
    SW: [R('Heavy weight above it', 'Underground water in the South-West brings losses. Stop using it if you can; place a heavy granite slab over it and fix a lead strip around the lid.', ['heavy granite slab', 'lead strip'], 'earth')],
    S: [R('Copper strip around the lid', 'Fix a copper strip around the lid and keep the tank always covered.', ['copper strip'], 'fire')],
    SE: [R('Green around the tank', 'Water in the fire zone: put green plants or a wooden lid frame around the tank to bridge water and fire.', ['green plants', 'wooden frame'], 'air')],
  },
  oh_tank: {
    NE: [R('Shift the weight', 'An overhead tank in the North-East loads the lightest corner. Move it to the South-West or West; until then keep it on a raised steel stand, not a solid block.', ['steel stand'], 'earth')],
    N: [R('Raised stand, light colour', 'Keep the tank on a raised steel stand and paint it white; plan to move it to the South-West.', ['steel stand', 'white paint'], 'space')],
  },
};

// ---------- main door: the 32 entrance padas ----------

/** Metal for the threshold strip on each side, after the side's planet (N Mercury brass, E Sun copper, S Mars copper, W Saturn iron). */
const SIDE_METAL: Record<PadaSide, string> = { N: 'brass', E: 'copper', S: 'copper', W: 'steel (iron)' };
const SIDE_ELEMENT: Record<PadaSide, Element> = { N: 'water', E: 'air', S: 'fire', W: 'space' };

/** Specific remedy for each entrance pada (bad and neutral ones; good padas only need care). */
export const PADA_REMEDY: Record<string, { w: string; m: string[] }> = {
  N1: { w: 'Roga brings illness. Fix a brass strip under the threshold, keep a tulsi plant beside the door and hang a fresh mango-leaf toran.', m: ['brass strip', 'tulsi plant', 'mango-leaf toran'] },
  N2: { w: 'Naga brings envy and enmity. Fix a brass strip under the threshold and place two Ganesh idols back to back on the door frame (one facing in, one facing out).', m: ['brass strip', 'two Ganesh idols'] },
  N3: { w: 'Mukhya is a good pada: keep the door clean, well lit and with a metal nameplate.', m: ['metal nameplate'] },
  N4: { w: 'Bhallat is a good pada: keep the door clean and add a toran on festivals.', m: ['toran'] },
  N5: { w: 'Soma is a good pada: keep the door clean, bright and unobstructed.', m: [] },
  N6: { w: 'Bhujag brings disputes. Fix a brass strip, draw a swastik with haldi on both sides of the door and avoid red at the entrance.', m: ['brass strip', 'haldi swastik'] },
  N7: { w: 'Aditi brings family friction. Fix a brass strip, paint the door white or light cream and keep shoes away from the door.', m: ['brass strip', 'white / cream door paint', 'closed shoe rack'] },
  N8: { w: 'Diti gives average results. Fix a brass strip and a metal nameplate; keep the entrance bright.', m: ['brass strip', 'metal nameplate'] },
  E1: { w: 'Shikhi brings fire risk and losses. Fix a copper strip, keep an urli (bowl) of water with floating flowers near the door and avoid red at the entrance.', m: ['copper strip', 'urli with flowers'] },
  E2: { w: 'Parjanya brings high expenses. Fix a copper strip, raise the threshold with a marble / granite dehleez and hang a green toran.', m: ['copper strip', 'marble / granite threshold', 'green toran'] },
  E3: { w: 'Jayant is a good pada: keep the door clean and offer water to the rising Sun.', m: [] },
  E4: { w: 'Mahendra is a good pada: keep the door clean and well lit.', m: [] },
  E5: { w: 'Surya brings anger and ego. Fix a copper strip, paint the door cream or green (not red) and offer water to the Sun every morning.', m: ['copper strip', 'cream / green door paint', 'copper lota'] },
  E6: { w: 'Satya brings trust issues. Fix a copper strip and draw a swastik with sindoor on both sides of the door.', m: ['copper strip', 'sindoor swastik'] },
  E7: { w: 'Bhrisha brings harshness. Fix a copper strip and keep two healthy green plants on either side of the door.', m: ['copper strip', 'two green plants'] },
  E8: { w: 'Antariksh brings theft and loss. Fix a copper strip, use a strong lock and keep a bright light on at the entrance at night; place a Ganesh idol above the door.', m: ['copper strip', 'bright light', 'Ganesh idol'] },
  S1: { w: 'Anil weakens children. Fix a copper strip and place a Panchmukhi Hanuman picture above the door, outside.', m: ['copper strip', 'Panchmukhi Hanuman picture'] },
  S2: { w: 'Pusha brings dependency. Fix a copper strip and keep the door heavy and solid (wood), in a brown or maroon shade.', m: ['copper strip', 'solid wooden door'] },
  S3: { w: 'Vitatha is a good pada: keep the door solid and clean.', m: [] },
  S4: { w: 'Grihakshat is a good pada: keep the door solid and clean.', m: [] },
  S5: { w: 'Yama brings heavy expenses. Fix a copper strip, a Panchmukhi Hanuman picture above the door and a raised marble / granite threshold.', m: ['copper strip', 'Panchmukhi Hanuman picture', 'raised marble / granite threshold'] },
  S6: { w: 'Gandharva brings poverty and ill-fame. Fix a lead strip under the threshold and two Ganesh idols back to back on the door frame.', m: ['lead strip', 'two Ganesh idols'] },
  S7: { w: 'Bhringraj brings losses. Fix a lead strip, keep the door dark brown and solid, and place a Panchmukhi Hanuman picture above it.', m: ['lead strip', 'Panchmukhi Hanuman picture'] },
  S8: { w: 'Mriga gives weak results. Fix a lead strip and a heavy wooden door; keep a stone or brass elephant pair beside the door.', m: ['lead strip', 'pair of stone / brass elephants'] },
  W1: { w: 'Pitra brings health issues. Fix a steel (iron) strip and light a lamp for the ancestors near the door on every Amavasya.', m: ['steel strip', 'mustard-oil diya'] },
  W2: { w: 'Dauwarik brings job dissatisfaction. Fix a steel strip and hang a metal (brass) bell or wind chime near the door.', m: ['steel strip', 'brass bell'] },
  W3: { w: 'Sugreev is a good pada: keep the door clean and bright.', m: [] },
  W4: { w: 'Pushpdant is a good pada: keep fresh flowers near the door.', m: ['fresh flowers'] },
  W5: { w: 'Varun gives average results. Fix a steel strip and keep the door white or light grey.', m: ['steel strip', 'white / grey door paint'] },
  W6: { w: 'Asura brings low mood. Fix a steel strip, keep the entrance brightly lit and place a Ganesh idol above the door.', m: ['steel strip', 'bright light', 'Ganesh idol'] },
  W7: { w: 'Shosha brings sorrow. Fix a steel strip and a lead strip together under the threshold; keep the door white or golden.', m: ['steel strip', 'lead strip', 'white / golden door paint'] },
  W8: { w: 'Papyakshma brings addictions. Fix a steel and lead strip under the threshold and hang a mango-leaf toran with a swastik above the door.', m: ['steel strip', 'lead strip', 'mango-leaf toran', 'swastik'] },
};

/** General entrance remedies that help any door in a bad pada. */
const DOOR_GENERAL: Tpl[] = [
  R('Two Ganesh idols back to back', 'Place two small Ganesh idols back to back on the door frame — one looking out, one looking in.', ['two small Ganesh idols'], 'space', 'door'),
  R('Swastik, Om and toran', 'Draw a swastik (haldi or sindoor) on both sides of the door, an Om above it, and hang a fresh mango-leaf toran.', ['haldi / sindoor', 'mango-leaf toran'], 'fire', 'door'),
  R('Raised marble / granite threshold', 'Fit a raised threshold (dehleez) of marble or granite at the main door; it stops negative energy at the entrance.', ['marble or granite threshold'], 'earth', 'door'),
  R('Bright, clean entrance', 'Keep the entrance well lit, clean and free of shoes, dustbins and clutter.', ['bright light', 'closed shoe rack'], 'fire', 'door'),
];

// ---------- plot shape: cut and extended corners ----------

export const CUT_REMEDIES: Record<Dir8, Tpl[]> = {
  NE: [
    R('Mirrors on the cut walls', 'Fix mirrors on the two walls that form the North-East cut (facing inwards) to visually complete the corner.', ['two wall mirrors'], 'water'),
    R('Copper pyramid / helix', 'Place a copper Vastu pyramid or helix at the inner corner of the cut.', ['copper pyramid or helix'], 'water'),
    R('Water and tulsi in the NE', 'Keep a small water fountain or a tulsi plant in the North-East of the remaining plot.', ['water fountain', 'tulsi plant'], 'water'),
    R('Crystal ball', 'Hang a clear crystal ball near the North-East window.', ['crystal ball'], 'water'),
  ],
  SW: [
    R('Heavy weight in the SW', 'Place a heavy stone or granite block (or heavy planters) where the South-West corner should be, to rebuild the earth.', ['heavy granite block', 'heavy planters'], 'earth'),
    R('Lead strip / lead pyramid', 'Fix a lead strip along the cut line, or bury a lead pyramid at the corner.', ['lead strip or lead pyramid'], 'earth'),
    R('Keep the SW heaviest', 'Keep the heaviest furniture of the house in the South-West rooms.', ['heavy furniture'], 'earth'),
  ],
  SE: [
    R('Red lamp in the SE', 'Keep a red bulb or a lamp burning in the South-East corner of the house every evening.', ['red bulb'], 'fire'),
    R('Copper strip on the cut', 'Fix a copper strip along the cut line.', ['copper strip'], 'fire'),
    R('Triangle shapes', 'Use triangular decor or a red / orange painting on the South-East wall.', ['red / orange painting'], 'fire'),
  ],
  NW: [
    R('Aluminium strip', 'Fix an aluminium (or silver-coloured) strip along the cut line.', ['aluminium strip'], 'air'),
    R('Wind chime and white', 'Hang a metal wind chime in the North-West and use white / light grey there.', ['metal wind chime', 'white paint'], 'air'),
  ],
  N: [
    R('Mirror on the North wall', 'Fix a mirror on the North wall facing inwards to visually extend the North.', ['wall mirror'], 'water'),
    R('Brass strip and money plant', 'Fix a brass strip along the cut and keep a money plant in the North.', ['brass strip', 'money plant'], 'water'),
    R('Blue and green in the North', 'Use light blue or green on the North wall.', ['light blue / green paint'], 'water'),
  ],
  E: [
    R('Rising Sun picture', 'Hang a picture of the rising Sun on the East wall and offer water to the Sun every morning.', ['rising Sun picture', 'copper lota'], 'air'),
    R('Copper strip and mirror', 'Fix a copper strip along the cut and a mirror on the East wall facing inwards.', ['copper strip', 'wall mirror'], 'air'),
  ],
  S: [
    R('Copper strip and red', 'Fix a copper strip along the cut and use a red / maroon accent on the South wall.', ['copper strip', 'maroon paint'], 'fire'),
    R('Hanuman picture', 'Place a Panchmukhi Hanuman picture on the South wall.', ['Panchmukhi Hanuman picture'], 'fire'),
  ],
  W: [
    R('Steel strip and heavy furniture', 'Fix a steel (iron) strip along the cut and keep heavy furniture on the West side.', ['steel strip', 'heavy furniture'], 'space'),
    R('Saturday lamp', 'Light a mustard-oil lamp in the West on Saturdays.', ['mustard-oil diya'], 'space'),
  ],
};

export const EXT_REMEDIES: Record<Dir8, Tpl[]> = {
  NE: [R('Keep it open and clean', 'A North-East extension is a blessing: keep it open, clean and low (a lawn or water feature suits it).', ['lawn'], 'water')],
  N: [R('Keep it open', 'Use the North extension as an open area or garden; do not build heavy there.', ['lawn'], 'water')],
  E: [R('Keep it open', 'Use the East extension as an open area, sit-out or garden.', ['plants'], 'air')],
  NW: [
    R('Use it for parking or a lawn', 'Keep the North-West extension for parking, a lawn or a guest sit-out; do not put a bedroom there.', [], 'air'),
    R('Aluminium strip at the line', 'Fix an aluminium strip where the extension meets the main plot.', ['aluminium strip'], 'air'),
  ],
  SW: [
    R('Separate it with a wall', 'Mark the South-West extension off with a low wall or fence so it is not part of the main plot; the main plot should end square.', ['low boundary wall'], 'earth'),
    R('Heavy and planted', 'If it stays open, plant tall heavy trees there and fix a lead strip along the line.', ['tall trees', 'lead strip'], 'earth'),
  ],
  SE: [
    R('Separate it', 'Separate the South-East extension with a fence and use it as a garden or for a generator / transformer.', ['fence'], 'fire'),
    R('Copper strip at the line', 'Fix a copper strip where the extension meets the main plot.', ['copper strip'], 'fire'),
  ],
  S: [R('Separate and plant', 'Separate the South extension with a low wall and plant tall trees in it.', ['low wall', 'tall trees'], 'fire')],
  W: [R('Separate and keep heavy', 'Separate the West extension with a low wall and keep it heavy (trees, a store), not open.', ['low wall', 'trees'], 'space')],
};

// ---------- Brahmasthan, facing, habits ----------

export const BRAHMA_REMEDIES: Tpl[] = [
  R('Keep the centre open and light', 'Keep the centre of the house open, clean and well lit — no heavy furniture, pillars or beams if you can help it.', ['bright ceiling light'], 'space', 'centre'),
  R('Brass Vastu pyramid at the centre', 'Place a brass or copper Vastu pyramid at the exact centre (on the floor or the ceiling above it).', ['brass / copper pyramid'], 'space', 'centre'),
  R('Light marble at the centre', 'Use a light-coloured marble at the centre and a rangoli or a brass bowl there on festivals.', ['white / light marble', 'brass bowl'], 'space', 'centre'),
];

export interface FacingInfo { fx: Fx; note: string; remedies: Tpl[] }
/** What each of the 16 facings means and how to strengthen the entrance on that side. */
export const FACING_REMEDIES: Record<Zone16, FacingInfo> = {
  N: { fx: 'good', note: 'North facing brings wealth and opportunities (Kuber).', remedies: [R('Kuber yantra at the door', 'Keep a Kuber yantra near the main door and a blue or green door colour.', ['Kuber yantra'], 'water', 'door')] },
  NNE: { fx: 'good', note: 'North-North-East supports health.', remedies: [R('Keep it light', 'Keep the entrance light and clean; a tulsi plant nearby is ideal.', ['tulsi plant'], 'water', 'door')] },
  NE: { fx: 'good', note: 'North-East facing is the most auspicious — keep it open and light.', remedies: [R('No heavy objects', 'Do not put heavy objects, a dustbin or a shoe rack at a North-East entrance.', [], 'water', 'door')] },
  ENE: { fx: 'good', note: 'East-North-East brings joy and freshness.', remedies: [R('Fresh flowers', 'Keep fresh flowers or green plants at the entrance.', ['flowers / plants'], 'air', 'door')] },
  E: { fx: 'good', note: 'East facing brings social standing and government support (Indra, Sun).', remedies: [R('Rising Sun / copper', 'Keep a copper Sun on the door and let morning light in.', ['copper Sun'], 'air', 'door')] },
  ESE: { fx: 'ok', note: 'East-South-East can bring overthinking and anxiety.', remedies: [R('Copper strip and green', 'Fix a copper strip under the threshold and keep two green plants at the door.', ['copper strip', 'green plants'], 'air', 'door')] },
  SE: { fx: 'ok', note: 'South-East facing is the fire zone — good for business, watch for arguments.', remedies: [R('Copper strip and Ganesh', 'Fix a copper strip and a Ganesh idol above the door; avoid blue at the entrance.', ['copper strip', 'Ganesh idol'], 'fire', 'door')] },
  SSE: { fx: 'ok', note: 'South-South-East gives confidence and power if the door pada is right.', remedies: [R('Solid door', 'Use a solid wooden door with a copper strip under the threshold.', ['solid wooden door', 'copper strip'], 'fire', 'door')] },
  S: { fx: 'bad', note: 'South facing needs care: it is Yama’s side. It works well when the door is in a good pada.', remedies: [
    R('Panchmukhi Hanuman', 'Place a Panchmukhi Hanuman picture above the main door, outside.', ['Panchmukhi Hanuman picture'], 'fire', 'door'),
    R('Heavy door, copper strip', 'Use a heavy, solid wooden door in a brown / maroon shade and a copper strip under the threshold.', ['solid wooden door', 'copper strip'], 'fire', 'door'),
  ] },
  SSW: { fx: 'bad', note: 'South-South-West is the disposal zone — an entrance here can increase expenses.', remedies: [R('Lead strip and Ganesh pair', 'Fix a lead strip under the threshold and two Ganesh idols back to back on the frame.', ['lead strip', 'two Ganesh idols'], 'earth', 'door')] },
  SW: { fx: 'bad', note: 'South-West facing is considered the hardest — it can weaken stability and relationships.', remedies: [
    R('Lead strip and heavy door', 'Fix a lead strip under the threshold and use the heaviest, most solid door of the house in a yellow / brown shade.', ['lead strip', 'heavy wooden door'], 'earth', 'door'),
    R('Brass Ganesh pair', 'Place two brass Ganesh idols back to back on the door frame and a heavy stone pot beside the door.', ['brass Ganesh idols', 'heavy stone pot'], 'earth', 'door'),
  ] },
  WSW: { fx: 'ok', note: 'West-South-West supports education and savings when the pada is right.', remedies: [R('Steel strip', 'Fix a steel strip under the threshold and keep the door white or golden.', ['steel strip'], 'space', 'door')] },
  W: { fx: 'ok', note: 'West facing brings gains from effort (Varun, Saturn).', remedies: [R('Steel strip and white', 'Fix a steel strip and keep the door white, golden or grey.', ['steel strip'], 'space', 'door')] },
  WNW: { fx: 'ok', note: 'West-North-West can bring low moods if the pada is wrong.', remedies: [R('Bright entrance', 'Keep the entrance very bright and fix a zinc strip under the threshold.', ['zinc strip', 'bright light'], 'space', 'door')] },
  NW: { fx: 'ok', note: 'North-West facing brings support and movement (Vayu, Moon).', remedies: [R('Wind chime and white', 'Hang a metal wind chime near the door and keep the door white.', ['metal wind chime'], 'air', 'door')] },
  NNW: { fx: 'ok', note: 'North-North-West supports attraction and relationships.', remedies: [R('Fresh flowers', 'Keep fresh flowers at the entrance and a clean, bright door.', ['fresh flowers'], 'water', 'door')] },
};

/** Everyday habits: slope, weight and upkeep (always shown last). */
export const HABIT_REMEDIES: Tpl[] = [
  R('Slope towards North / East', 'Floors, the plot and the roof should slope towards North, East or North-East so water drains there.', [], 'water', 'zone'),
  R('Heaviest in the South-West', 'Keep almirahs, lockers and heavy beds in the South, West and South-West; keep the North-East lightest.', [], 'earth', 'zone'),
  R('Clean North-East', 'Keep the North-East clean, open and free of shoes, dustbins and junk.', [], 'water', 'zone'),
  R('Weekly salt mopping', 'Mop the whole house with water and a handful of sea salt once a week (not on Thursday).', ['sea salt'], 'water'),
  R('Fix leaks and broken things', 'Repair leaking taps, stopped clocks and broken glass at once; they leak energy as well.', [], 'space'),
];

// ---------- results of the doctor ----------

export type Severity = 'severe' | 'major' | 'minor';
export interface Remedy {
  id: string;
  title: string;
  /** What to do. */
  what: string;
  /** Where (room / zone / door / centre), in words. */
  where: string;
  zone: Zone16 | 'centre' | null;
  materials: string[];
  element: Element;
  /** Ruling deity · planet of the zone. */
  ruler: string;
  /** 1 = do first. */
  priority: 1 | 2 | 3;
  /** Where to draw its marker on the plan (plan fractions). */
  spot: PlanPoint | null;
}

export type Rearrange =
  | { kind: 'room-move'; roomId: string; roomIndex: number; option: RoomMoveOption; zone: Zone16; with: string | null; spot: PlanPoint | null }
  | { kind: 'room-spot'; roomId: string; roomIndex: number; zone: Zone16; spot: PlanPoint }
  | { kind: 'door'; spot: PlanPoint; code: string; name: string; zone: Zone16 };

export type ProblemKind = 'room' | 'brahma' | 'door' | 'cut' | 'ext' | 'element' | 'facing' | 'habits';
export interface DoctorProblem {
  id: string;
  kind: ProblemKind;
  severity: Severity;
  /** Sort weight (bigger first). */
  w: number;
  title: string;
  reason: string;
  zone: Zone16 | 'centre' | null;
  roomId: string | null;
  spot: PlanPoint | null;
  rearrange: Rearrange[];
  remedies: Remedy[];
}

export interface ElementClash {
  roomId: string;
  label: string;
  via: 'room' | 'wall' | 'floor';
  placed: Element;
  zone: Zone16;
  zoneElement: Element;
  bridge: Element;
}
export interface ElementBalance {
  /** 0–100, null when nothing could be judged. */
  score: number | null;
  per: Record<Element, { score: number | null; items: number; clashes: number }>;
  clashes: ElementClash[];
  /** How many rooms carry each element. */
  rooms: Record<Element, number>;
}

export interface ScoreBreakdown {
  overall: number | null;
  rooms: number | null;
  door: number | null;
  shape: number | null;
  brahma: number | null;
  elements: number | null;
}

export interface DoctorReport {
  breakdown: ScoreBreakdown;
  problems: DoctorProblem[];
  elements: ElementBalance;
  facing: { zone: Zone16; info: FacingInfo; remedies: Remedy[] };
  /** Count of remedies over all problems. */
  remedyCount: number;
}

// ---------- geometry helpers ----------

/** Built box of the current floor (the whole plan for uploaded plans). */
export const floorBox = (s: Pick<VastuState, 'floorsData' | 'curFloor'>): Rect => s.floorsData?.[s.curFloor || 0]?.B || { x: 0, y: 0, w: 1, h: 1 };

/**
 * A point of the built box in compass zone `z`, on the ray from the plan centre through the zone's middle bearing,
 * `k` of the way to the box edge (plan fractions). Null without a plan size.
 */
export function zoneSpot(s: Pick<VastuState, 'W' | 'D' | 'unit' | 'rot' | 'decl' | 'floorsData' | 'curFloor'>, z: Zone16 | 'centre', k = 0.78): PlanPoint | null {
  const B = floorBox(s);
  if (z === 'centre') return { fx: B.x + B.w / 2, fy: B.y + B.h / 2 };
  const { Wm, Dm } = planSizeM(s);
  if (!Wm || !Dm) return null;
  const b = (Z16.indexOf(z) * 22.5 + (+s.decl || 0)) * D2R, c = Math.cos(s.rot * D2R), n = Math.sin(s.rot * D2R);
  const e = Math.sin(b), no = Math.cos(b);
  const dx = (c * e - n * no) / Wm, dy = (-n * e - c * no) / Dm;
  let t = Infinity;
  if (dx > 1e-9) t = Math.min(t, (B.x + B.w - 0.5) / dx); else if (dx < -1e-9) t = Math.min(t, (B.x - 0.5) / dx);
  if (dy > 1e-9) t = Math.min(t, (B.y + B.h - 0.5) / dy); else if (dy < -1e-9) t = Math.min(t, (B.y - 0.5) / dy);
  if (!Number.isFinite(t) || t <= 0) return { fx: 0.5, fy: 0.5 };
  return { fx: 0.5 + dx * t * k, fy: 0.5 + dy * t * k };
}

// ---------- finishes → element ----------

/** Element of a paint colour (#rrggbb): hue for colours, white / grey = space, near black = water. */
export function colourElement(hex: string): Element | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const v = parseInt(m[1], 16), r = (v >> 16) / 255, g = ((v >> 8) & 255) / 255, b = (v & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (l < 0.18) return 'water';
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  h = norm(h);
  if (sat < 0.15) return 'space';
  // muted reds / oranges are browns, light ones are beige / cream: earth
  if ((h < 50 || h >= 345) && sat < 0.45) return 'earth';
  if (h >= 20 && h < 50) return l > 0.7 || l < 0.4 ? 'earth' : 'fire';
  if (h >= 50 && h < 70) return 'earth';
  if (h >= 70 && h < 170) return 'air';
  if (h >= 170 && h < 260) return 'water';
  return 'fire';
}

const STONE_WORDS: [RegExp, Element][] = [
  [/black|absolute|galaxy|blue|ocean|aqua/, 'water'],
  [/red|lakha|ruby|pink|rosy|jhansi|maroon|rosso/, 'fire'],
  [/green|emerald|verde|jade/, 'air'],
  [/yellow|gold|beige|sand|jaisalmer|kota|brown|teak|cream|ivory|travertine|desert/, 'earth'],
  [/white|makrana|statuario|carrara|grey|gray|silver|onyx|ambaji|bianco/, 'space'],
];
/** Element of a stone or finish from its name (colour words, Indian stone names), or a paint's colour. */
export function finishElement(f: Finish | StoneRef | null | undefined): Element | null {
  if (!f) return null;
  if (f.kind === 'paint') return colourElement(f.color);
  const name = (f.name || '').toLowerCase();
  for (const [re, el] of STONE_WORDS) if (re.test(name)) return el;
  return null;
}

// ---------- five-element balance ----------

const REL_SCORE: Record<ElementRelation, number> = { same: 1, support: 0.75, clash: 0.15 };

/** Pancha bhoota balance: rooms (weight 1) and their wall / floor finishes (weight 0.5) against the element of their zone. */
export function elementBalance(s: Pick<VastuState, 'design'>, r: Pick<Results, 'rooms'>): ElementBalance {
  const per = Object.fromEntries(ELEMENTS.map(e => [e, { score: null, items: 0, clashes: 0 }])) as ElementBalance['per'];
  const rooms = Object.fromEntries(ELEMENTS.map(e => [e, 0])) as Record<Element, number>;
  const sums = Object.fromEntries(ELEMENTS.map(e => [e, { got: 0, max: 0 }])) as Record<Element, { got: number; max: number }>;
  const clashes: ElementClash[] = [];
  let got = 0, max = 0;
  const add = (rm: RoomResult, via: ElementClash['via'], placed: Element | null, w: number) => {
    if (!placed) return;
    const ze = ZONE_ELEMENT[rm.z], rel = elementRelation(placed, ze), sc = REL_SCORE[rel] * w;
    got += sc; max += w; sums[ze].got += sc; sums[ze].max += w; per[ze].items++;
    if (rel === 'clash') {
      per[ze].clashes++;
      clashes.push({ roomId: rm.id, label: rm.label, via, placed, zone: rm.z, zoneElement: ze, bridge: bridgeElement(placed, ze)! });
    }
  };
  const d = s.design;
  for (const rm of r.rooms) {
    if (rm.centre) continue;
    const el = ROOM_ELEMENT[rm.type] ?? null;
    if (el) rooms[el]++;
    add(rm, 'room', el, 1);
    add(rm, 'wall', finishElement(d?.wallFinish?.[rm.id]), 0.5);
    add(rm, 'floor', finishElement(d?.floorStone?.[rm.id] ?? d?.defaultStone ?? null), 0.5);
  }
  for (const e of ELEMENTS) per[e].score = sums[e].max ? Math.round(100 * sums[e].got / sums[e].max) : null;
  return { score: max ? Math.round(100 * got / max) : null, per, clashes, rooms };
}

// ---------- the doctor ----------

const SEV_PRIORITY: Record<Severity, 1 | 2 | 3> = { severe: 1, major: 2, minor: 3 };
const fill = (txt: string, v: Record<string, string>) => txt.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');

type Spotter = (z: Zone16 | 'centre') => PlanPoint | null;
interface Ctx { s: VastuState; spotOf: Spotter; door: PlanPoint | null }

function makeRemedies(ctx: Ctx, pid: string, sev: Severity, tpls: Tpl[], place: { zone: Zone16 | 'centre' | null; label: string; at: PlanPoint | null }): Remedy[] {
  const p0 = SEV_PRIORITY[sev];
  return tpls.map((tp, i) => {
    const at: At = tp.at ?? 'room';
    const zone: Zone16 | 'centre' | null = at === 'centre' ? 'centre' : at === 'door' ? null : place.zone;
    const vars = { zone: typeof zone === 'string' ? zone : '', metal: zone && zone !== 'centre' ? ZONE_METAL[zone] : '', room: place.label };
    let where = place.label;
    let spot = place.at;
    if (at === 'door') { where = 'At the main door'; spot = ctx.door; }
    else if (at === 'centre') { where = 'Centre of the house (Brahmasthan)'; spot = ctx.spotOf('centre'); }
    else if (at === 'zone' && place.zone && place.zone !== 'centre') { where = `${place.zone} zone (${ZNAME[place.zone]})`; spot = ctx.spotOf(place.zone); }
    const rz = zone ?? place.zone;
    return {
      id: `${pid}#${i}`, title: fill(tp.t, vars), what: fill(tp.w, vars), where, zone: rz,
      materials: tp.m.map(m => fill(m, vars)), element: tp.e, ruler: rz ? ZONE_RULER[rz] : ZONE_RULER.centre,
      priority: (i < 2 ? p0 : Math.min(3, p0 + 1)) as 1 | 2 | 3, spot,
    };
  });
}

/** Metal strip + element bridge for a room that sits in a zone of another element. */
function zoneTpls(type: RoomType, z: Zone16): Tpl[] {
  const out: Tpl[] = [R(`${ZONE_METAL[z]} strip at the threshold`, `Fix a ${ZONE_METAL[z]} strip under the threshold of the {room} (or along the floor at its walls); the metal of the ${z} zone holds its disturbed energy.`, [`${ZONE_METAL[z]} strip`], ZONE_ELEMENT[z])];
  const el = ROOM_ELEMENT[type];
  const br = el ? bridgeElement(el, ZONE_ELEMENT[z]) : null;
  if (el && br) {
    const bi = ELEMENT_INFO[br];
    out.push(R(`Bridge ${el} and ${ZONE_ELEMENT[z]} with ${br}`, `The room (${el}) clashes with the ${z} zone (${ZONE_ELEMENT[z]}). Add the ${br} element there: ${bi.colours.join(' / ')} colours, ${bi.shape} shapes, or ${bi.things.join(', ')}.`, [...bi.things], br));
  }
  return out;
}

/** Floor + context of a designed floor (room moves), or null for an uploaded plan. */
function designedFloor(s: VastuState): { floor: Floor; ctx: FloorCtx } | null {
  const floor = s.generated && s.floorsData ? s.floorsData[s.curFloor || 0] : null;
  if (!floor || !s.genCtx) return null;
  return { floor, ctx: { W: s.genCtx.W, D: s.genCtx.D, theta: s.genCtx.theta, decl: s.decl } };
}

function roomRearrange(s: VastuState, rm: RoomResult, dz: ReturnType<typeof designedFloor>): Rearrange[] {
  const idx = s.rooms.findIndex(x => x.id === rm.id);
  if (idx < 0) return [];
  if (dz) {
    return roomMoveOptions(dz.floor, idx, dz.ctx).slice(0, 3).map(o => {
      const rc = o.kind === 'swap' ? dz.floor.rects[o.target] : dz.floor.open[o.target];
      return {
        kind: 'room-move' as const, roomId: rm.id, roomIndex: idx, option: o, zone: o.zone,
        with: o.kind === 'swap' ? dz.floor.rects[o.target]?.name ?? null : null, spot: rc ? { fx: rc.x + rc.w / 2, fy: rc.y + rc.h / 2 } : null,
      };
    });
  }
  return idealSpots(s, idx).slice(0, 3).map(sp => ({ kind: 'room-spot' as const, roomId: rm.id, roomIndex: idx, zone: sp.zone, spot: { fx: sp.fx, fy: sp.fy } }));
}

/** Good-pada door positions on the front wall, nearest to the current door first (max 2). */
export function doorMoves(s: Pick<VastuState, 'door' | 'W' | 'D' | 'unit' | 'rot' | 'decl'>, r: Pick<Results, 'front'>): Rearrange[] {
  const cur = s.door;
  const opts = r.front.filter(sg => sg.fx === 'good').map(sg => {
    // middle of the run along the wall
    const fx = (sg.p0[0] + sg.p1[0]) / 2, fy = (sg.p0[1] + sg.p1[1]) / 2;
    const b = norm(bearingFrac(s, fx, fy) - (+s.decl || 0));
    return { move: { kind: 'door' as const, spot: { fx, fy }, code: sg.code, name: sg.name, zone: zone16(b) }, dist: cur ? Math.hypot(fx - cur.fx, fy - cur.fy) : 0 };
  });
  opts.sort((a, b) => a.dist - b.dist);
  return opts.slice(0, 2).map(o => o.move);
}

const HEAVY_CENTRE: RoomType[] = ['toilet', 'kitchen', 'staircase', 'septic', 'lift'];

/**
 * The full doctor report: score breakdown, problems (rearrangements first, then remedies), element balance and
 * the facing remedies. Null until `computeResults` has a result.
 */
export function computeDoctor(s: VastuState, r: Results | null): DoctorReport | null {
  if (!r) return null;
  const ctx: Ctx = { s, spotOf: z => zoneSpot(s, z), door: s.door };
  const dz = designedFloor(s);
  const problems: DoctorProblem[] = [];

  // rooms + Brahmasthan
  for (const rm of r.rooms) {
    if (rm.fx !== 'bad' && rm.fx !== 'ok') continue;
    const rule = ruleOf(rm.type);
    if (rm.centre) {
      const sev: Severity = HEAVY_CENTRE.includes(rm.type) ? 'severe' : 'major';
      const pid = `brahma:${rm.id}`;
      const tpls = [...(SPECIAL_REMEDIES[rm.type]?.centre ?? []), ...BRAHMA_REMEDIES, ...(ROOM_REMEDIES[rm.type] ?? []).slice(0, 2)];
      problems.push({
        id: pid, kind: 'brahma', severity: sev, w: 30 + roomWeight(rm.type), title: `${rm.label} in the Brahmasthan (centre)`,
        reason: 'The centre of the house is Brahma’s place and should stay open and light; a room here presses the whole house.',
        zone: 'centre', roomId: rm.id, spot: rm.pos, rearrange: roomRearrange(s, rm, dz),
        remedies: makeRemedies(ctx, pid, sev, tpls, { zone: 'centre', label: rm.label, at: rm.pos }),
      });
      continue;
    }
    const sev: Severity = rm.severe ? 'severe' : rm.fx === 'bad' ? 'major' : 'minor';
    const pid = `room:${rm.id}`;
    const tpls = [...(SPECIAL_REMEDIES[rm.type]?.[rm.z] ?? []), ...zoneTpls(rm.type, rm.z), ...(ROOM_REMEDIES[rm.type] ?? ROOM_REMEDIES.other)];
    problems.push({
      id: pid, kind: 'room', severity: sev, w: roomWeight(rm.type) * (rm.severe ? 1.5 : 1) * (rm.fx === 'ok' ? 0.4 : 1),
      title: rm.fx === 'ok' ? `${rm.label} in ${rm.z} — acceptable, can be better` : `${rm.label} in ${rm.z} (best: ${rule.best.join(', ')})`,
      reason: rm.reason, zone: rm.z, roomId: rm.id, spot: rm.pos, rearrange: roomRearrange(s, rm, dz),
      remedies: makeRemedies(ctx, pid, sev, tpls, { zone: rm.z, label: rm.label, at: rm.pos }),
    });
  }

  // main door
  if (r.door && r.door.pada.fx !== 'good') {
    const p = r.door.pada, side = p.code[0] as PadaSide, sev: Severity = p.fx === 'bad' ? 'major' : 'minor';
    const spec = PADA_REMEDY[p.code];
    const tpls: Tpl[] = [
      R(`${p.name} pada (${p.code}) remedy`, spec?.w ?? '', spec?.m ?? [], SIDE_ELEMENT[side], 'door'),
      R(`${SIDE_METAL[side]} strip under the threshold`, `Fix a ${SIDE_METAL[side]} strip across the full width of the threshold — the metal of the ${side} side seals a weak pada.`, [`${SIDE_METAL[side]} strip`], SIDE_ELEMENT[side], 'door'),
      ...(p.fx === 'bad' ? DOOR_GENERAL : DOOR_GENERAL.slice(2)),
    ];
    problems.push({
      id: 'door', kind: 'door', severity: sev, w: p.fx === 'bad' ? 20 : 8, title: `Main door in ${p.code} ${p.name} pada (${p.note})`,
      reason: r.door.reason, zone: r.door.z16, roomId: null, spot: s.door, rearrange: doorMoves(s, r),
      remedies: makeRemedies(ctx, 'door', sev, tpls, { zone: r.door.z16, label: 'Main door', at: s.door }),
    });
  } else if (!r.door && r.front.some(sg => sg.fx === 'good')) {
    problems.push({
      id: 'door', kind: 'door', severity: 'minor', w: 6, title: 'Main door not marked yet',
      reason: 'Mark the main door on the plan to check its pada; the good padas on the front wall are suggested below.',
      zone: null, roomId: null, spot: null, rearrange: doorMoves(s, r), remedies: [],
    });
  }

  // plot shape
  if (r.shape) {
    for (const c of r.shape.cuts) {
      const [sev0, txt] = CUT_INFO[c.d], sev: Severity = sev0 ? (c.pct >= 10 ? 'severe' : 'major') : c.pct >= 15 ? 'major' : 'minor';
      const z = DIR_ZONE[c.d], pid = `cut:${c.d}`;
      const tpls = [...CUT_REMEDIES[c.d], R(`${ZONE_METAL[z]} strip along the cut`, `Fix a ${ZONE_METAL[z]} strip along the line where the ${c.d} corner is cut.`, [`${ZONE_METAL[z]} strip`], ZONE_ELEMENT[z])];
      problems.push({
        id: pid, kind: 'cut', severity: sev, w: sev0 ? 18 : 9, title: `${c.d} corner cut (${c.pct}%)`, reason: txt, zone: z, roomId: null,
        spot: zoneSpot(s, z, 0.95), rearrange: [], remedies: makeRemedies(ctx, pid, sev, tpls, { zone: z, label: `${c.d} corner`, at: zoneSpot(s, z, 0.95) }),
      });
    }
    for (const x of r.shape.exts) {
      const [fx, txt] = EXT_INFO[x.d];
      if (fx === 'good') continue;
      const z = DIR_ZONE[x.d], pid = `ext:${x.d}`, sev: Severity = fx === 'bad' ? 'major' : 'minor';
      problems.push({
        id: pid, kind: 'ext', severity: sev, w: fx === 'bad' ? 10 : 4, title: `${x.d} side extended`, reason: txt, zone: z, roomId: null,
        spot: zoneSpot(s, z, 0.95), rearrange: [], remedies: makeRemedies(ctx, pid, sev, EXT_REMEDIES[x.d], { zone: z, label: `${x.d} extension`, at: zoneSpot(s, z, 0.95) }),
      });
    }
  }

  // element clashes of the finishes (room placement clashes are inside the room problems)
  const elements = elementBalance(s, r);
  for (const c of elements.clashes) {
    if (c.via === 'room') continue;
    const rm = r.rooms.find(x => x.id === c.roomId);
    const pid = `el:${c.roomId}:${c.via}`, bi = ELEMENT_INFO[c.bridge], zi = ELEMENT_INFO[c.zoneElement];
    const tpls: Tpl[] = [
      R(`Add ${c.bridge} to bridge them`, `The ${c.via === 'wall' ? 'wall colour' : 'floor stone'} (${c.placed}) clashes with the ${c.zone} zone (${c.zoneElement}). Add ${bi.colours.join(' / ')} accents or ${bi.things.join(', ')}.`, bi.things, c.bridge),
      R(`Choose a ${c.zoneElement} finish next time`, `When you redo the ${c.via === 'wall' ? 'walls' : 'floor'}, pick ${zi.colours.join(' / ')} shades — they match the ${c.zone} zone.`, zi.colours.map(x => `${x} ${c.via === 'wall' ? 'paint' : 'stone'}`), c.zoneElement),
    ];
    problems.push({
      id: pid, kind: 'element', severity: 'minor', w: 3, title: `${c.label}: ${c.via === 'wall' ? 'wall colour' : 'floor stone'} (${c.placed}) clashes with ${c.zone} (${c.zoneElement})`,
      reason: `In the five elements, ${c.placed} and ${c.zoneElement} work against each other.`, zone: c.zone, roomId: c.roomId, spot: rm?.pos ?? null,
      rearrange: [], remedies: makeRemedies(ctx, pid, 'minor', tpls, { zone: c.zone, label: c.label, at: rm?.pos ?? null }),
    });
  }

  // facing
  const fi = FACING_REMEDIES[r.z16];
  const facingRem = makeRemedies(ctx, 'facing', fi.fx === 'bad' ? 'major' : 'minor', fi.remedies, { zone: r.z16, label: 'Main door', at: s.door });
  if (fi.fx === 'bad') {
    problems.push({ id: 'facing', kind: 'facing', severity: 'minor', w: 5, title: `${r.z16} facing house`, reason: fi.note, zone: r.z16, roomId: null, spot: s.door, rearrange: [], remedies: facingRem });
  }

  problems.sort((a, b) => b.w - a.w);
  problems.push({
    id: 'habits', kind: 'habits', severity: 'minor', w: 0, title: 'Everyday vastu habits', reason: 'Slope, weight and upkeep — these help every house.',
    zone: null, roomId: null, spot: null, rearrange: [], remedies: makeRemedies(ctx, 'habits', 'minor', HABIT_REMEDIES, { zone: 'NE', label: 'Whole house', at: null }),
  });

  // score breakdown
  let got = 0, max = 0;
  for (const rm of r.rooms) if (rm.fx && !rm.centre) { const w = roomWeight(rm.type) * (rm.severe ? 1.5 : 1); max += w; got += roomPoints(rm.type, rm); }
  const centre = r.rooms.filter(rm => rm.centre);
  const brahma = r.rooms.length ? Math.max(0, 100 - centre.reduce((t, rm) => t + (HEAVY_CENTRE.includes(rm.type) ? 50 : 30), 0)) : null;
  let shape: number | null = null;
  if (r.shape) {
    const severeCut = r.shape.cuts.some(c => CUT_INFO[c.d][0] && c.pct >= 10), badExt = r.shape.exts.some(x => EXT_INFO[x.d][0] === 'bad');
    shape = severeCut || badExt ? 0 : r.shape.cuts.length ? 60 : 100;
  }
  const breakdown: ScoreBreakdown = {
    overall: r.score, rooms: max ? Math.round(100 * got / max) : null,
    door: r.door ? (r.door.pada.fx === 'good' ? 100 : r.door.pada.fx === 'ok' ? 60 : 0) : null,
    shape, brahma, elements: elements.score,
  };
  return {
    breakdown, problems, elements, facing: { zone: r.z16, info: fi, remedies: facingRem },
    remedyCount: problems.reduce((t, p) => t + p.remedies.length, 0),
  };
}

// ---------- Vastu Purusha Mandala (81 padas, 45 devtas) ----------

export type DevtaNature = 'auspicious' | 'neutral' | 'inauspicious';
export interface Devta {
  id: string;
  name: string;
  ring: 'brahma' | 'inner' | 'corner' | 'outer';
  /** Direction of the devta's place in the mandala. */
  dir: Dir8 | 'centre';
  nature: DevtaNature;
  meaning: string;
  /** Entrance pada code (outer devtas only). */
  pada?: string;
  /** Cells [row from North, col from West] of the 9 × 9 grid. */
  cells: [number, number][];
  /** Outline in grid units (x = from West, y = from North, 0–9). */
  poly: [number, number][];
}

const NATURE: Record<Fx, DevtaNature> = { good: 'auspicious', ok: 'neutral', bad: 'inauspicious' };
const rectPoly = (r0: number, c0: number, r1: number, c1: number): [number, number][] => [[c0, r0], [c1 + 1, r0], [c1 + 1, r1 + 1], [c0, r1 + 1]];
const cellsOf = (r0: number, c0: number, r1: number, c1: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push([r, c]);
  return out;
};

/** Outer ring cells of each side in pada order (pada 1 at the corner it starts from, clockwise). */
const OUTER_CELLS: Record<PadaSide, [number, number][]> = {
  N: [0, 1, 2, 3, 4, 5, 6, 7].map(c => [0, c] as [number, number]),
  E: [0, 1, 2, 3, 4, 5, 6, 7].map(r => [r, 8] as [number, number]),
  S: [8, 7, 6, 5, 4, 3, 2, 1].map(c => [8, c] as [number, number]),
  W: [8, 7, 6, 5, 4, 3, 2, 1].map(r => [r, 0] as [number, number]),
};

/** Corner blocks (2 × 2) split along the anti-diagonal: the outer triangle (with the outer-corner cell) and the inner one. */
function cornerPair(dir: 'NE' | 'SE' | 'SW' | 'NW', outer: [string, string], inner: [string, string], outerNature: DevtaNature, innerNature: DevtaNature): Devta[] {
  // block origin (row, col) and which way is "outward"
  const o = { NE: [1, 6], SE: [6, 6], SW: [6, 1], NW: [1, 1] }[dir] as [number, number];
  const [r0, c0] = o, x0 = c0, y0 = r0, x1 = c0 + 2, y1 = r0 + 2;
  // outer corner point of the block and its cells
  const oc = { NE: [x1, y0], SE: [x1, y1], SW: [x0, y1], NW: [x0, y0] }[dir] as [number, number];
  const ic = { NE: [x0, y1], SE: [x0, y0], SW: [x1, y0], NW: [x1, y1] }[dir] as [number, number];
  const others = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].filter(p => !(p[0] === oc[0] && p[1] === oc[1]) && !(p[0] === ic[0] && p[1] === ic[1])) as [number, number][];
  const cellAt = (p: [number, number]): [number, number] => [Math.min(p[1], y1 - 1), Math.min(p[0], x1 - 1)];
  const cOuter = cellAt([oc[0] === x1 ? x1 - 1 : x0, oc[1] === y1 ? y1 - 1 : y0]);
  const cInner = cellAt([ic[0] === x1 ? x1 - 1 : x0, ic[1] === y1 ? y1 - 1 : y0]);
  // the two off-diagonal cells: the one on the North / South edge goes outer, the other inner
  const off = cellsOf(r0, c0, r0 + 1, c0 + 1).filter(c => !(c[0] === cOuter[0] && c[1] === cOuter[1]) && !(c[0] === cInner[0] && c[1] === cInner[1]));
  const offOuter = off.find(c => c[0] === cOuter[0])!, offInner = off.find(c => c !== offOuter)!;
  return [
    { id: outer[0].toLowerCase(), name: outer[0], ring: 'corner', dir, nature: outerNature, meaning: outer[1], cells: [cOuter, offOuter], poly: [oc, others[0], others[1]] },
    { id: inner[0].toLowerCase(), name: inner[0], ring: 'corner', dir, nature: innerNature, meaning: inner[1], cells: [cInner, offInner], poly: [ic, others[0], others[1]] },
  ];
}

function buildMandala(): Devta[] {
  const out: Devta[] = [
    { id: 'brahma', name: 'Brahma', ring: 'brahma', dir: 'centre', nature: 'auspicious', meaning: 'the creator — the energy centre, keep open', cells: cellsOf(3, 3, 5, 5), poly: rectPoly(3, 3, 5, 5) },
    { id: 'aryama', name: 'Aryama', ring: 'inner', dir: 'E', nature: 'auspicious', meaning: 'patronage, social ties and marriage', cells: cellsOf(3, 6, 5, 7), poly: rectPoly(3, 6, 5, 7) },
    { id: 'vivasvan', name: 'Vivasvan', ring: 'inner', dir: 'S', nature: 'auspicious', meaning: 'radiance and discipline', cells: cellsOf(6, 3, 7, 5), poly: rectPoly(6, 3, 7, 5) },
    { id: 'mitra', name: 'Mitra', ring: 'inner', dir: 'W', nature: 'auspicious', meaning: 'friendship and partnerships', cells: cellsOf(3, 1, 5, 2), poly: rectPoly(3, 1, 5, 2) },
    { id: 'prithvidhara', name: 'Prithvidhara', ring: 'inner', dir: 'N', nature: 'auspicious', meaning: 'holder of the earth — stability of wealth', cells: cellsOf(1, 3, 2, 5), poly: rectPoly(1, 3, 2, 5) },
    ...cornerPair('NE', ['Apa', 'sacred water and purity'], ['Apavatsa', 'nourishment and health'], 'auspicious', 'auspicious'),
    ...cornerPair('SE', ['Savitra', 'creative fire and rituals'], ['Savita', 'vitality of the rising Sun'], 'auspicious', 'auspicious'),
    ...cornerPair('SW', ['Jaya', 'victory'], ['Indra', 'power and leadership'], 'auspicious', 'auspicious'),
    ...cornerPair('NW', ['Rudra', 'transformation, removal of evil'], ['Rajyakshma', 'wasting disease — keep this spot clean'], 'neutral', 'inauspicious'),
  ];
  for (const side of ['N', 'E', 'S', 'W'] as PadaSide[]) {
    PADAS[side].forEach(([name, note, fx], i) => {
      const cell = OUTER_CELLS[side][i];
      const dir = i === 0 ? ({ N: 'NW', E: 'NE', S: 'SE', W: 'SW' } as const)[side] : side;
      out.push({ id: `${side}${i + 1}`, name, ring: 'outer', dir, nature: NATURE[fx], meaning: note, pada: `${side}${i + 1}`, cells: [cell], poly: rectPoly(cell[0], cell[1], cell[0], cell[1]) });
    });
  }
  return out;
}

/** The 45 devtas of the 81-pada (Paramasayika) mandala, North up. */
export const MANDALA_DEVTAS: Devta[] = buildMandala();

/** Devta id of each cell, [row from North][col from West]. */
export const MANDALA_GRID: string[][] = (() => {
  const g = Array.from({ length: 9 }, () => Array<string>(9).fill(''));
  for (const d of MANDALA_DEVTAS) for (const [r, c] of d.cells) g[r][c] = d.id;
  return g;
})();

/** The 6 main lines of the mandala: the two diagonals (karna sutra) and the four lines bounding Brahma (grid units). */
export const MANDALA_LINES: { id: string; a: [number, number]; b: [number, number] }[] = [
  { id: 'diag-ne-sw', a: [9, 0], b: [0, 9] }, { id: 'diag-nw-se', a: [0, 0], b: [9, 9] },
  { id: 'v3', a: [3, 0], b: [3, 9] }, { id: 'v6', a: [6, 0], b: [6, 9] },
  { id: 'h3', a: [0, 3], b: [9, 3] }, { id: 'h6', a: [0, 6], b: [9, 6] },
];

/** Marma points: where the main lines cross (no pillar, toilet, heavy beam or nail here). */
export const MARMA_POINTS: { id: string; x: number; y: number; lines: string[] }[] = (() => {
  const pts = new Map<string, { id: string; x: number; y: number; lines: string[] }>();
  const L = MANDALA_LINES;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const [p1, p2, p3, p4] = [L[i].a, L[i].b, L[j].a, L[j].b];
    const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
    if (Math.abs(d) < 1e-9) continue;
    const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / d;
    const x = Math.round((p1[0] + t * (p2[0] - p1[0])) * 1e6) / 1e6, y = Math.round((p1[1] + t * (p2[1] - p1[1])) * 1e6) / 1e6;
    if (x <= 0 || x >= 9 || y <= 0 || y >= 9) continue;
    const key = `${x},${y}`, cur = pts.get(key) ?? { id: `m${pts.size + 1}`, x, y, lines: [] };
    for (const id of [L[i].id, L[j].id]) if (!cur.lines.includes(id)) cur.lines.push(id);
    pts.set(key, cur);
  }
  return [...pts.values()];
})();

export interface MandalaLayout {
  /** Plan side that the mandala's North row is drawn on (the side facing closest to North). */
  northSide: Side;
  /** Degrees the plan is turned off the true cardinal directions (−45…45). */
  offset: number;
  /** Grid point (x from West, y from North, 0–9) → plan fractions. */
  toPlan: (x: number, y: number) => PlanPoint;
}

/**
 * Lay the mandala over the built area: the 9 × 9 grid fills the built box, turned in steps of 90° so its North row
 * lies on the plan side that faces closest to (magnetic) North.
 */
export function mandalaLayout(s: Pick<VastuState, 'rot' | 'decl' | 'floorsData' | 'curFloor'>): MandalaLayout {
  const B = floorBox(s), top = norm(s.rot - (+s.decl || 0));
  const k = Math.round(norm(-top) / 90) % 4;
  const northSide = (['top', 'right', 'bottom', 'left'] as Side[])[k];
  const off = norm(top + k * 90 + 180) - 180;
  const toPlan = (x: number, y: number): PlanPoint => {
    const u = x / 9, v = y / 9;
    const [fx, fy] = k === 0 ? [u, v] : k === 1 ? [1 - v, u] : k === 2 ? [1 - u, 1 - v] : [v, 1 - u];
    return { fx: B.x + fx * B.w, fy: B.y + fy * B.h };
  };
  return { northSide, offset: off, toPlan };
}

/** All 45 devtas laid on the plan: outline, label point and cells in plan fractions. */
export function mandalaOnPlan(s: Pick<VastuState, 'rot' | 'decl' | 'floorsData' | 'curFloor'>) {
  const L = mandalaLayout(s);
  return {
    ...L,
    devtas: MANDALA_DEVTAS.map(d => {
      const cx = d.poly.reduce((t, p) => t + p[0], 0) / d.poly.length, cy = d.poly.reduce((t, p) => t + p[1], 0) / d.poly.length;
      return { ...d, outline: d.poly.map(p => L.toPlan(p[0], p[1])), label: L.toPlan(cx, cy) };
    }),
    marma: MARMA_POINTS.map(m => ({ ...m, at: L.toPlan(m.x, m.y) })),
    lines: MANDALA_LINES.map(l => ({ id: l.id, a: L.toPlan(l.a[0], l.a[1]), b: L.toPlan(l.b[0], l.b[1]) })),
  };
}
