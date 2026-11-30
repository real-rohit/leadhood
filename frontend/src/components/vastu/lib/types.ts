// Shared types for the Vastu Map logic layer (ported from the standalone vastu-map `index.html`).
// Everything here is plain data so a draft can be autosaved as JSON.

import { defaultHouse } from './builder';
import type { BoqOptions, ByeLaws, Rates } from './builder-tools';

export interface LatLng {
  lat: number;
  lng: number;
}

/** Local metres: x = east, y = north (see `proj`). */
export interface XY {
  x: number;
  y: number;
}

export type Unit = 'ft' | 'm';
export type Side = 'top' | 'right' | 'bottom' | 'left';
export type RoadSide = Side | 'unknown';
export type Fx = 'good' | 'ok' | 'bad';
export type Confidence = 'high' | 'medium' | 'low';
export type FacePref = 'road' | 'arrow';
export type Flow = 'have' | 'build';
/** `compass` = full 16-zone / 32-pada vastu compass; numbers = plain spoke rings. */
export type Chakra = 'compass' | '16' | '8' | '32' | 'off';

export type Zone16 =
  | 'N' | 'NNE' | 'NE' | 'ENE' | 'E' | 'ESE' | 'SE' | 'SSE'
  | 'S' | 'SSW' | 'SW' | 'WSW' | 'W' | 'WNW' | 'NW' | 'NNW';
export type Dir8 = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';
export type PadaSide = 'N' | 'E' | 'S' | 'W';

export type RoomType =
  | 'kitchen' | 'master_bedroom' | 'bedroom' | 'kids_bedroom' | 'guest_bedroom' | 'pooja' | 'toilet'
  | 'living' | 'dining' | 'study' | 'staircase' | 'store' | 'ug_water' | 'oh_tank' | 'septic' | 'parking'
  | 'balcony' | 'lounge' | 'utility' | 'lift' | 'servant' | 'office' | 'other';

export type HouseType = 'independent' | 'duplex' | 'row' | 'farm';
export type ExtraKey =
  | 'pooja' | 'dining' | 'study' | 'guest' | 'store' | 'utility' | 'parking' | 'lawn' | 'balcony' | 'lift' | 'servant' | 'office';

/** Fractions (0–1) of an image or of the plan. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Crop = Rect;

/** An uploaded upper-floor plan: its sheet, where the drawing sits on it, and the rooms AI boxed. */
export interface UpperFloor {
  name: 'first' | 'second' | 'third';
  imageKey: string | null;
  w: number;
  h: number;
  crop: Crop;
  rooms: Room[];
}

/** Point on the plan as fractions of the plan's width (fx, left→right) and depth (fy, top→bottom). */
export interface PlanPoint {
  fx: number;
  fy: number;
}

export interface Room extends PlanPoint {
  id: string;
  type: RoomType;
  name: string;
  /** Uploaded plans: the room's floor rectangle as read by AI (plan fractions); used to build the 3D house. */
  box?: Rect;
}

/**
 * Plan image metadata. The image bytes live in storage (`key`); `src` is only a transient data / signed URL
 * the UI may hold in memory and must not be autosaved.
 */
export interface PlanImage {
  key?: string | null;
  src?: string | null;
  w: number;
  h: number;
}

export interface MapView {
  lat: number;
  lng: number;
  z: number;
}

// ---------- detection ----------

export interface EdgeResult {
  /** Dominant wall direction, mod 90°. */
  ang: number;
  conf: number;
  /** Tile zoom actually used (steps down where Esri has no z19 photo). */
  z: number;
}

export interface GridResult {
  /** Street-grid angle, mod 90°. */
  ang: number;
  conf: number;
}

export interface RoadHit {
  seg: LatLng[];
  name?: string;
  type?: string;
  /** Bearing from the house (or pin) to the nearest point of the road. */
  bearing: number;
  /** Distance to that point, metres. */
  dist: number;
  /** Direction of the road itself, mod 180°, when known (Google grid). */
  dir?: number | null;
  pt?: LatLng;
}

export interface RawFootprint {
  g: LatLng[];
  /** minRect angle mod 90°. */
  ang: number;
  /** minRect edge direction mod 180°. */
  axis: number;
  /** metres */
  len: number;
  /** metres */
  wid: number;
  c: LatLng;
  src?: string;
  conf?: number;
}

/** Everything the detection stages found for one tap (`S.raw` in the original). */
export interface RawDetection {
  notes: string[];
  edge?: EdgeResult;
  grid?: GridResult;
  roadPts?: LatLng[];
  road?: RoadHit;
  fp?: RawFootprint;
  /** Total detection time, ms. */
  ms?: number;
}

/** Road-vs-arrow buttons ("Ghar ka front kis taraf hai?"). Bearings are true facing bearings. */
export interface FaceChoice {
  road: number;
  arrow: number;
  using: FacePref;
}

/** Placement summary (`S.auto` in the original). */
export interface AutoPlacement {
  sources: string[];
  notes: string[];
  conf: Confidence;
  /** Plan side that faces the road. */
  side: Side;
  choice?: FaceChoice;
}

// ---------- plot polygon ----------

export interface PlotCut {
  d: Dir8;
  pct: number;
}

export interface PlotShape {
  sides: number;
  sqft: number;
  /** Area-weighted centroid = the plot's real Brahmasthan. */
  centroid: LatLng;
  cuts: PlotCut[];
  exts: PlotCut[];
  regular: boolean;
}

// ---------- house builder ----------

/** Effective setbacks in feet (left / right as seen when facing the house from the road). */
export interface Setbacks {
  front: number;
  back: number;
  left: number;
  right: number;
}

/** Setbacks as stored on a house: older drafts have one `side` value for both sides (see `setbacks()`). */
export interface HouseSetbacks {
  front?: number;
  back?: number;
  left?: number;
  right?: number;
  /** Legacy: both sides. */
  side?: number;
}

export interface HouseConfig {
  type: HouseType;
  floors: number;
  beds: number;
  attached: boolean;
  extras: ExtraKey[];
  /** Setbacks in feet. */
  sb: HouseSetbacks;
}

export interface RoomSpec {
  type: RoomType;
  name: string;
  /** Attached bath wanted. */
  att?: boolean;
  /** Same cell on every floor (stairs, lift). */
  fixed?: boolean;
}

/** A laid-out room rectangle, as plan fractions. */
export interface LayoutRoom extends RoomSpec, Rect {}

export interface OpenCell extends Rect {
  centre: boolean;
}

/** One generated floor (`S.floorsData[i]`). Image data URLs are not stored; use `renderFloor` or `imageKey`. */
export interface Floor {
  name: string;
  short: string;
  /** Room rectangles (kept so the floor image can be re-rendered). */
  rects: LayoutRoom[];
  open: OpenCell[];
  /** Ground floor only. */
  door: PlanPoint | null;
  doorPada: string;
  /** Built area (plot minus setbacks), plan fractions; road = bottom. */
  B: Rect;
  /** Effective setbacks in feet. */
  sb: Setbacks;
  /** Floor image size (px) and where the plot sits inside it. */
  w: number;
  h: number;
  crop: Crop;
  /** Room markers (centre of each rect) as used by the analysis. */
  rooms: Room[];
  /** Storage key of the rendered floor image, once uploaded. */
  imageKey?: string | null;
}

/** Unrounded plot size / rotation the current house was generated with (needed to re-render edited floors). */
export interface GenContext {
  W: number;
  D: number;
  theta: number;
}

export interface GeneratedInfo {
  bhk: number;
  floors: number;
  type: HouseType;
}

// ---------- full editor state ----------

/** The standalone app's global `S` object, minus API keys / provider settings (those are server config now). */
/** A floor stone: one of the built-in textures or a product from the organization's catalog. */
export type StoneRef =
  | { kind: 'builtin'; id: string; name: string }
  | { kind: 'product'; productId: string; name: string; image?: string | null };

/** 3D finishes of a designed house (Leadhood only). */
export interface HouseDesign {
  /** Floor stone per room id; rooms without one use `defaultStone`. */
  floorStone: Record<string, StoneRef>;
  defaultStone: StoneRef | null;
  /** Placed furniture (lib/furniture.ts FurnitureItem); absent on older drafts. */
  objects?: { id: string; kind: string; storey: number; x: number; z: number; rot: number; tint?: number | null; custom?: unknown; item?: string; dims?: { w: number; d: number; h: number; wall?: boolean; lift?: number; solid?: boolean } | null; lift?: number }[];
  /** Objects made from photos, to place again (lib/furniture.ts CustomModel + its vastu kind). */
  customs?: { id: string; kind: string; model: unknown }[];
  /** Inside faces of the walls around a room, per room id (paint or stone cladding). */
  wallFinish?: Record<string, Finish>;
  /** Outside faces of the house's outer walls (the elevation). */
  outerFinish?: Finish | null;
  /** Kitchen counter tops. */
  counterFinish?: StoneRef | null;
  /**
   * Surroundings AI read from the satellite picture around the plot (lat / lng, so the plan can turn): road centre
   * lines with widths, tree spots, green areas and empty plots. `at` = the place it was read for.
   */
  surroundings?: {
    at: string;
    roads: { g: LatLng[]; width: number; kind: 'main' | 'street' | 'lane' }[];
    trees: LatLng[];
    parks: LatLng[][];
    empty: LatLng[][];
  } | null;
  /** Front design read from a photo of a house (lib/facade.ts): frames, louvers, glass, stone… */
  facade?: import('./facade').FacadeSpec | null;
  /** Outside of the house: roof, boundary wall, gate, garden, pool, balcony railings (absent = defaults). */
  exterior?: HouseExterior;
  /**
   * Doors and windows the user set per room side (lib/house3d.ts openingKey "storey:roomId:side"); a side not
   * listed gets the automatic window / door, an empty list = a plain wall.
   */
  openings?: Record<string, OpeningSpec[]>;
  /** How each room's floor is laid (pattern, tile size, grout), per room id; absent = plain stone. */
  floorLaying?: Record<string, import('./tiles').FloorLaying>;
  /**
   * The house's road as the user set it: side (as seen from the street: front = the main door's side), gap from the
   * plot edge in metres (a house set back on a lane), road width in metres. Absent = from the map.
   */
  road?: { side: 'front' | 'back' | 'left' | 'right'; gap: number; width: number } | null;
  /** False ceiling per room id (lib/engineering.ts); a room not listed gets the suggested kind. */
  ceiling?: Record<string, CeilingChoice>;
  /** Room Design per room id (lib/roomDesign.ts): each wall, skirting, floor border, bathroom, kitchen. */
  rooms?: Record<string, import('./roomDesign').RoomDesign>;
  /** Builder tab inputs the user set (rates incl. local market rates, BOQ options, bye-law limits). */
  builder?: { rates?: Partial<Rates>; opt?: Partial<BoqOptions>; laws?: Partial<ByeLaws> };
}

/**
 * False ceiling kinds: plain gypsum, with a cove (hidden LED strip) round the edge, coffered (sunk panels),
 * peripheral (a lowered band round the room and a floating centre panel), wooden slats / rafters, POP layered (two
 * stepped levels with a cove each) or a stretch-glossy membrane in a gypsum frame.
 */
export type CeilingKind = 'none' | 'plain' | 'cove' | 'coffered' | 'peripheral' | 'slats' | 'layered' | 'stretch';
export const CEILING_KINDS: CeilingKind[] = ['none', 'plain', 'cove', 'coffered', 'peripheral', 'slats', 'layered', 'stretch'];
/** A room's ceiling as designed: kind, paint colour, light plan (downlights, a centre light, LED strip colour). */
export interface CeilingChoice {
  kind: CeilingKind;
  /** Paint colour (#rrggbb); absent = white. */
  color?: string;
  /** Downlights; absent = one per 25 sq ft. */
  lights?: number;
  feature?: import('./roomDesign').CeilingFeature;
  strip?: import('./roomDesign').StripColour;
}

export type RoomSide = 'top' | 'right' | 'bottom' | 'left';
export type OpeningType = 'window' | 'ventilator' | 'door' | 'glass' | 'arch' | 'main';
/** One door / window in a room's wall: `at` = centre along the wall (0 = its start: top / left end), `w` metres. */
export interface OpeningSpec {
  type: OpeningType;
  at: number;
  w: number;
}

/** Exterior / elevation choices of the 3D house (lib/exterior.ts EXTERIOR_DEFAULT when absent). */
export interface HouseExterior {
  roof: 'flat' | 'sloped';
  /** Low wall round a flat roof. */
  parapet: boolean;
  /** Wall round the plot edge. */
  boundary: boolean;
  /** Gate in the boundary wall on the front (road) side. */
  gate: boolean;
  /** Trees and shrubs in the open ground. */
  garden: boolean;
  pool: boolean;
  balconyRail: 'glass' | 'steel' | 'none';
}

/** A wall finish: a paint colour (#rrggbb) or a stone (built-in or from the catalog). */
export type Finish = { kind: 'paint'; color: string; name: string } | StoneRef;

export interface VastuState {
  /** Uploaded or generated plan image. */
  img: PlanImage | null;
  /** Floor outline inside the image ("Plot boundary"), image fractions. */
  crop: Crop;
  /** Plan width (left–right on the paper) in `unit`; null = not entered. */
  W: number | null;
  /** Plan depth (top–bottom on the paper) in `unit`. */
  D: number | null;
  unit: Unit;
  /** Plan side the road is drawn on (from the plan / user). */
  roadSide: RoadSide;
  /** Front wall picked by the user on the map / card (uploaded plans); wins over detection. */
  frontLock: Side | null;
  /** Designed house: true bearing of the front picked on the map, used as the road bearing when re-generating. */
  frontB: number | null;
  /** Plan's north arrow: degrees clockwise from page-up; null = none. */
  arrow: number | null;
  /** Map position of the plan centre. */
  center: LatLng | null;
  /** True bearing of the plan's top side. */
  rot: number;
  /** User fine-tuned / fitted placement — `combine` keeps `center` and `rot`. */
  manual: boolean;
  /** Plan image opacity on the map. */
  opacity: number;
  /** Magnetic declination, degrees (compass bearing = true − decl). */
  decl: number;
  chakra: Chakra;
  /** Compass layers the user hid (lib/compass.ts COMPASS_LAYERS); absent = all shown. */
  compassHide?: string[];
  /** Last non-off chakra, restored by the compass toggle. */
  lastChakra?: Chakra | null;
  door: PlanPoint | null;
  rooms: Room[];
  /** Map tap = the house being analysed. */
  pin: LatLng | null;
  /** Searched address pin (approximate; the user then taps the roof). */
  searchPin: LatLng | null;
  raw: RawDetection | null;
  auto: AutoPlacement | null;
  /** Tapped plot corners. */
  plotPts: LatLng[] | null;
  shape: PlotShape | null;
  flow: Flow | null;
  house: HouseConfig;
  generated: GeneratedInfo | null;
  genCtx: GenContext | null;
  /** Notes from plot → house generation, shown before the variant's own notes. */
  baseNotes: string[];
  floorsData: Floor[] | null;
  /** Plans of the upper floors of an uploaded house (G+1, G+2…), each read by AI on its own; absent = ground only. */
  upper?: UpperFloor[];
  curFloor: number;
  variantKey: string | null;
  facePref: FacePref;
  showPlan: boolean;
  showLabels: boolean;
  showDoorGuide: boolean;
  /** Last AI read summary (texts.ts → `aiMsg`). */
  aiFloor: string;
  aiSizeNote: string;
  aiMsg: string;
  view: MapView | null;
  /** 3D finishes (floor stones); absent on older drafts. */
  design?: HouseDesign | null;
}

// ---------- results ----------

export interface PadaInfo {
  code: string;
  name: string;
  note: string;
  fx: Fx;
}

export interface DoorResult {
  /** Compass bearing (true − decl). */
  b: number;
  /** True bearing. */
  bt: number;
  z16: Zone16;
  pada: PadaInfo;
  reason: string;
}

/**
 * Room verdict. Deviation from the original: there `fx` was overwritten with the verdict effect and the
 * position had to be read from `S.rooms`; here the position is kept in `pos` and `fx` is the verdict effect.
 */
export interface RoomResult {
  id: string;
  type: RoomType;
  name: string;
  pos: PlanPoint;
  label: string;
  /** Compass bearing from the plan centre. */
  b: number;
  z: Zone16;
  fx: Fx | null;
  verdict: string;
  /** In the Brahmasthan (middle ninth of the built house). */
  centre: boolean;
  ideal: string;
  reason: string;
  severe: boolean;
  why: string;
  tip: string;
  /** "NE → plan ka upar-daayein kona" for each ideal zone. */
  spots: string[];
}

/** One pada run along the front wall (main-door guide). */
export interface FrontSegment {
  code: string;
  name: string;
  fx: Fx;
  note: string;
  t0: number;
  t1: number;
  b0: number;
  b1: number;
  p0: [number, number];
  p1: [number, number];
}

export interface Issue {
  w: number;
  severe?: boolean;
  title: string;
  reason: string;
  fix: string;
  tip: string;
}

export interface Results {
  side: Side;
  faceTrue: number;
  /** Compass facing bearing. */
  face: number;
  z16: Zone16;
  d8: Dir8;
  /** Degrees off the cardinal directions. */
  tilt: number;
  door?: DoorResult;
  rooms: RoomResult[];
  front: FrontSegment[];
  score: number | null;
  issues: Issue[];
  /** Shape used for the plot-shape score (null without plot corners). */
  shape: PlotShape | null;
}

/** A fresh editor state (the original `DEF` plus its load-time migrations: full compass by default). */
export function defaultState(): VastuState {
  return {
    img: null, crop: { x: 0, y: 0, w: 1, h: 1 }, W: null, D: null, unit: 'ft', roadSide: 'unknown', frontLock: null, frontB: null, arrow: null,
    center: null, rot: 0, manual: false, opacity: 0.65, decl: 0, chakra: 'compass', lastChakra: null,
    door: null, rooms: [], pin: null, searchPin: null, raw: null, auto: null, plotPts: null, shape: null,
    flow: null, house: defaultHouse(), generated: null, genCtx: null, baseNotes: [], floorsData: null, curFloor: 0, variantKey: null,
    facePref: 'road', showPlan: true, showLabels: false, showDoorGuide: true, aiFloor: '', aiSizeNote: '', aiMsg: '', view: null,
  };
}
