// Parity vectors for the Vastu Map logic layer (src/components/vastu/lib) against numbers recorded from the
// standalone app's original index.html logic (vastu-map commit 7f9621d; Kishangarh test house, lat 26.5824 lng 74.8436).
// EXPECTED was produced by running the original script verbatim in Node (stub DOM) on the inputs below.
// Usage: npm run test:vastu   (npx --yes tsx scripts/check-vastu-vectors.mjs)
import { createHash } from 'node:crypto';
import { FT as LIB_FT, minRect, parseLL } from '../src/components/vastu/lib/geo.ts';
import { computeResults, frontChoices, pada, roomPoints, ruleOf, planSpot, plotShape, setFront, sideFace, zone16 } from '../src/components/vastu/lib/vastu.ts';
import { combine, decodeMVT, googleRoad, roadsQuery } from '../src/components/vastu/lib/detect.ts';
import { SMALL_ROOMS, applyFloor, deleteRoom, dropDoor, dropRoom, fitPlanToPlot, houseProgram, planFromPlot, setbacks, updateRoom } from '../src/components/vastu/lib/builder.ts';
import { chakraSvg, compassHit, compassOverlay, compassSpan, compassSvg, fitZoom } from '../src/components/vastu/lib/compass.ts';
import { applyAI, applyRooms, upperFromAI, zoomCropRect, zoomToSheet } from '../src/components/vastu/lib/planRead.ts';
import { defaultState } from '../src/components/vastu/lib/types.ts';
import { applyRoomMove, autoFixFloor, idealSpots, roomMoveOptions } from '../src/components/vastu/lib/fix.ts';
import { WALL_MIN_FT, floorWalls, moveWall } from '../src/components/vastu/lib/walls.ts';
import { OPENING_TYPES, STOREY_M, canWalk, houseModel, innerDoors, openingKey, roomOpenings, slabAt, wallPieces } from '../src/components/vastu/lib/house3d.ts';
import { facadeParts } from '../src/components/vastu/lib/facade.ts';
import { daylight, sunPosition } from '../src/components/vastu/lib/sun.ts';
import { clipRoad, keepOffPlot, neighbourhood, snappedToRoads, tileBlock, toScene } from '../src/components/vastu/lib/neighbourhood.ts';
import { FURNITURE, SNAP_M, bestRotation, checkFurniture, footprint, furnishHouse, furnitureClash, furnitureObstacles, placeFurniture, wallClear } from '../src/components/vastu/lib/furniture.ts';
import { riserCount, stairPlan } from '../src/components/vastu/lib/stairs.ts';
import {
  BRAHMA_REMEDIES, CUT_REMEDIES, ELEMENTS, ELEMENT_CONTROLS, ELEMENT_FEEDS, EXT_REMEDIES, FACING_REMEDIES, MANDALA_DEVTAS, MANDALA_GRID, MARMA_POINTS,
  PADA_REMEDY, ROOM_ELEMENT, ROOM_REMEDIES, ZONE_ELEMENT, ZONE_METAL, ZONE_RULER, bridgeElement, colourElement, computeDoctor, doorMoves, elementBalance,
  elementRelation, finishElement, mandalaLayout, mandalaOnPlan, zoneSpot,
} from '../src/components/vastu/lib/remedies.ts';
import { PADAS, ROOMS, bearingFrac } from '../src/components/vastu/lib/vastu.ts';
import { BRICKS_PER_M3, CAR_SPACE_SQFT, DEFAULT_STONE_NAME, INNER_WALL_FT, OUTER_WALL_FT, RATE_DEFAULTS, actualSetbacks, areaStatement, boq, compliance, costLines, costTotal, defaultByeLaws, elevation, houseHeightFt, parkingSpaces, plotAreaSqft, section, snapPoint, snapTargets, stoneNameOf, toCsv } from '../src/components/vastu/lib/builder-tools.ts';
import { coveredArea, patternTiles, TILE_SIZES } from '../src/components/vastu/lib/tiles.ts';
import { STRUCT_DEFAULTS, beamDepth, columnBars, columnCapacityKn, columnSize, footingDepth, footingSide, slabDepthFor, structure } from '../src/components/vastu/lib/structure.ts';
import { gridBearing, gridDiff, plotBearing, plotSkew, roadBearing, squarePlot } from '../src/components/vastu/lib/plotfix.ts';
import { archDetails, porchOf } from '../src/components/vastu/lib/details.ts';
import { TILE_TOP, bandPieces, facePoint, interiorFinishes, solidRuns } from '../src/components/vastu/lib/interiors.ts';
import { facadeStyle, FACADE_STYLES } from '../src/components/vastu/lib/facade-styles.ts';
import { dxfDocument, dxfFileName, dxfText, floorDxf } from '../src/components/vastu/lib/dxf.ts';
import { CEILING_SUGGEST, COIL_M, ENG_RATE_DEFAULTS, FURNITURE_RATES, LPCD, PAYMENT_PCT, ceilingPlan, ceilingQty, electrical, engineering, engineeringCostLines, furnitureSchedule, plumbing, projectPlan, roomElecPoints } from '../src/components/vastu/lib/engineering.ts';
import { REAL_MODELS, REAL_SETS, partPosition, partScale } from '../src/components/vastu/lib/furnitureModels.ts';
import { CATALOG_CATEGORIES, FURNITURE_CATALOG, catalogItem } from '../src/components/vastu/lib/furnitureCatalog.ts';
import { FINISH_TOP, KITCHEN, fitBath, fitKitchen, houseDesignQty, storeyDesignQty } from '../src/components/vastu/lib/roomDesign.ts';
import { BOUNDARY_T, EXTERIOR_DEFAULT, balconyRails, boundaryPieces, builtBox, exteriorOf, plotFrontSide, gateSpot, hipRoof, poolSpot, roofBox, treeSpots } from '../src/components/vastu/lib/exterior.ts';
import { HANG_TOP, dimsOf, duplicateItem, facingTo, itemLabel, liftItem, liftable, moveItem, placeItem, replacements, suits, swapItem, turnItem } from '../src/components/vastu/lib/studio.ts';

// ---------- inputs (identical to the ones used to record EXPECTED) ----------
// Shared inputs for parity cases (used by casegen against the original and by the check script against lib).
const BASE = { lat: 26.5824, lng: 74.8436 };
const FT = 0.3048;
const D2R = Math.PI / 180;
function projOf(o) { const k = Math.cos(o.lat * D2R); return { fwd: p => ({ x: (p.lng - o.lng) * 111320 * k, y: (p.lat - o.lat) * 110574 }), inv: p => ({ lat: o.lat + p.y / 110574, lng: o.lng + p.x / (111320 * k) }) }; }
/** Plot-frame feet (x right, y up) → lat/lng, with the plot's "up" turned to bearing `rot`. */
function plotLL(ptsFt, rot = 0, base = BASE) {
  const P = projOf(base), c = Math.cos(rot * D2R), s = Math.sin(rot * D2R);
  return ptsFt.map(([x, y]) => P.inv({ x: (x * c + y * s) * FT, y: (-x * s + y * c) * FT }));
}
function rectXY(lenFt, widFt, axis) { // local metres, long side along bearing `axis`
  const ux = Math.sin(axis * D2R), uy = Math.cos(axis * D2R), L = lenFt * FT / 2, W = widFt * FT / 2;
  return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => ({ x: a * L * ux - b * W * uy, y: a * L * uy + b * W * ux }));
}
const L_SHAPE = [[0, 0], [40, 0], [40, 30], [20, 30], [20, 60], [0, 60]];
const P5_SW = [[0, 25], [10, 5], [30, 0], [50, 45], [15, 60]];
const RECT_40x60 = [[0, 0], [40, 0], [40, 60], [0, 60]];
const RECT_25x80 = [[0, 0], [25, 0], [25, 80], [0, 80]];
const HOUSE = { type: 'independent', floors: 2, beds: 3, attached: true, extras: ['pooja', 'dining', 'store', 'parking'], sb: { front: 10, back: 5, side: 3 } };
// Recorded raw detections (Kishangarh test house).
const RAW_ROAD = { notes: [], edge: { ang: 57.6, conf: 0.31, z: 19 }, grid: { ang: 56, conf: 0.9 },
  road: { dir: 146, bearing: 56.4, dist: 8.2, name: 'Google', type: 'google', seg: [BASE, BASE] } };
const RAW_TINY = { ...RAW_ROAD, fp: { g: [], ang: 8.9, axis: 98.9, len: 17 * FT, wid: 16 * FT, c: { lat: 26.58241, lng: 74.84362 }, src: 'Open Buildings', conf: 0.72 } };
const RAW_FP = { ...RAW_ROAD, fp: { g: [], ang: 55.2, axis: 145.2, len: 18.4, wid: 12.1, c: { lat: 26.58242, lng: 74.84361 }, src: 'Open Buildings', conf: 0.81 } };
const ROOMS_A = [
  { id: 'r1', type: 'kitchen', name: 'Kitchen', fx: 0.8, fy: 0.15 }, { id: 'r2', type: 'master_bedroom', name: 'Master', fx: 0.2, fy: 0.15 },
  { id: 'r3', type: 'toilet', name: 'Bath', fx: 0.85, fy: 0.85 }, { id: 'r4', type: 'pooja', name: 'Pooja', fx: 0.5, fy: 0.5 },
  { id: 'r5', type: 'living', name: 'Living', fx: 0.3, fy: 0.8 }, { id: 'r6', type: 'staircase', name: 'Stairs', fx: 0.1, fy: 0.5 },
  { id: 'r7', type: 'other', name: 'Lobby', fx: 0.6, fy: 0.6 }, { id: 'r8', type: 'balcony', name: 'Balcony', fx: 0.5, fy: 0.45 }];
const AI_JSON = { floor_name: 'GROUND FLOOR', plot_width: 30.5, plot_depth: 60, unit: 'ft', floor_area_sqft: 0, plot_box: [100, 150, 900, 600],
  north_arrow_found: true, north_arrow_angle: -45, road_side: 'bottom', main_door_found: true, main_door: [880, 400],
  rooms: [{ name: 'KITCHEN', type: 'kitchen', center: [200, 500] }, { name: 'BED', type: 'master_bedroom', center: [200, 200] }, { name: 'X', type: 'nonsense', center: [500, 300] }, { name: 'OUT', type: 'toilet', center: [990, 990] }, { name: 'BAD', type: 'toilet', center: [1] }] };
const AI_JSON_AREA = { plot_width: 0, plot_depth: 0, unit: 'ft', floor_area_sqft: 2550, plot_box: [0, 0, 1000, 500], north_arrow_found: false, road_side: 'unknown', main_door_found: false, rooms: [] };
/** Synthetic Google nearestRoads answer: road r1 runs along 146° passing 8 m NE of the pin, road r2 along 56° 30 m to the SE. */
function fakeNearestRoads(base, points) {
  const P = projOf(base), u1 = [Math.sin(146 * D2R), Math.cos(146 * D2R)], u2 = [Math.sin(56 * D2R), Math.cos(56 * D2R)];
  const o1 = { x: 8 * u2[0], y: 8 * u2[1] }, o2 = { x: 30 * u1[0], y: 30 * u1[1] };
  const snap = (p, o, u) => { const t = (p.x - o.x) * u[0] + (p.y - o.y) * u[1]; const q = { x: o.x + t * u[0], y: o.y + t * u[1] }; return { q, d: Math.hypot(p.x - q.x, p.y - q.y) }; };
  return { snappedPoints: points.map((ll, i) => {
    const p = P.fwd(ll), a = snap(p, o1, u1), b = snap(p, o2, u2), w = a.d <= b.d ? ['r1', a] : ['r2', b], L = P.inv(w[1].q);
    return { originalIndex: i, placeId: w[0], location: { latitude: L.lat, longitude: L.lng } };
  }) };
}
function summarizeResults(r, fpr) {
  return { face: r.face, faceTrue: r.faceTrue, side: r.side, z16: r.z16, d8: r.d8, tilt: r.tilt, score: r.score,
    door: r.door ? [r.door.b, r.door.bt, r.door.z16, r.door.pada.code, r.door.reason] : null,
    rooms: r.rooms.map(x => [x.id, x.b, x.z, x.fx, x.verdict, x.severe]),
    texts: fpr(r.rooms.map(x => [x.label, x.reason, x.spots, x.why, x.tip, x.ideal])),
    front: fpr(r.front.map(f => [f.code, f.name, f.fx, f.note, f.t0, f.t1, f.b0, f.b1, f.p0, f.p1])), frontCodes: r.front.map(f => f.code).join(' '),
    issues: r.issues.map(i => [i.w, i.title, !!i.severe]), issueTexts: fpr(r.issues.map(i => [i.reason, i.fix, i.tip])) };
}
function summarizeVariants(vs, fpr) {
  return vs.map(v => ({ key: v.key, score: v.score, grid: v.grid, notes: v.notes, floors: v.floors.map(f => ({ name: f.name, short: f.short, door: f.door, doorPada: f.doorPada,
    types: f.rects.map(r => r.type).join(','), layout: fpr([f.rects.map(r => [r.type, r.name, r.x, r.y, r.w, r.h, !!r.att, !!r.fixed]), f.open, f.B, f.sb, f.crop, f.w, f.h]),
    markers: fpr(f.rooms.map(m => [m.type, m.name, m.fx, m.fy])) })) }));
}
/** Tiny hand-encoded vector tile: a polygon with a hole + props of every value type, and a point (ignored). */
function sampleMVT() {
  const out = [];
  const vi = n => { do { let b = n & 0x7f; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n); };
  const bytes = fn => { const save = out.splice(0); fn(); const body = out.splice(0); out.push(...save); return body; };
  const ld = (field, body) => { vi(field << 3 | 2); vi(body.length); out.push(...body); };
  const zz = v => (v << 1) ^ (v >> 31);
  const geom = rings => { const g = []; let cx = 0, cy = 0; for (const r of rings) { g.push(9, zz(r[0][0] - cx), zz(r[0][1] - cy)); cx = r[0][0]; cy = r[0][1];
    g.push(2 | (r.length - 1) << 3); for (const [x, y] of r.slice(1)) { g.push(zz(x - cx), zz(y - cy)); cx = x; cy = y; } g.push(15); } return g; };
  const packed = (field, arr) => ld(field, bytes(() => arr.forEach(vi)));
  const enc = new TextEncoder();
  const layer = bytes(() => {
    ld(1, [...enc.encode('buildings')]);
    ld(2, bytes(() => { vi(1 << 3); vi(7); packed(2, [0, 0, 1, 1, 2, 2, 3, 3]); vi(3 << 3); vi(3);
      packed(4, geom([[[100, 100], [400, 100], [400, 300], [100, 300]], [[200, 150], [300, 150], [300, 250]]])); }));
    ld(2, bytes(() => { vi(3 << 3); vi(1); packed(4, [9, zz(50), zz(60)]); }));
    for (const k of ['bf_source', 'confidence', 'level', 'ok']) ld(3, [...enc.encode(k)]);
    ld(4, bytes(() => ld(1, [...enc.encode('google')])));
    ld(4, bytes(() => { vi(3 << 3 | 1); const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, 0.83, true); out.push(...b); }));
    ld(4, bytes(() => { vi(6 << 3); vi(zz(-5)); }));
    ld(4, bytes(() => { vi(7 << 3); vi(1); }));
    vi(5 << 3); vi(4096); vi(15 << 3); vi(2);
  });
  ld(3, layer);
  return new Uint8Array(out);
}
const HOUSE4 = { type: 'duplex', floors: 2, beds: 4, attached: true, extras: ['pooja', 'dining', 'parking', 'lawn', 'study'], sb: { front: 30, back: 4, left: 6, right: 20 } };
/** Label the original hover tip showed in bold, built from a lib `compassHit`. */
const hitHead = h => h == null ? null : h.ring === 'pada' ? `${h.code} · ${h.deity}` : h.ring === 'zone' ? `${h.zone} · ${h.name}` : `${h.b}°`;
const TIP_POINTS = [[0, -50], [0, -149], [0, -170], [0, -230], [0, -260], [0, -290], [120, 40], [-200, -200], [10, -400]];
const summarizeEdit = (f, toast) => ({ rects: f.rects.map(r => [r.type, r.name, r.x, r.y, r.w, r.h]), open: f.open.map(o => [o.x, o.y, o.w, o.h, !!o.centre]), door: f.door, toast: toast ?? null,
  rooms: f.rooms.map(m => [m.type, m.name, m.fx, m.fy]) });

// ---------- recorded from the original index.html ----------
const EXPECTED = {
  minRect: {"area":222.96729599999998,"axis":56,"len":12.191999999999998,"wid":18.288,"c":{"x":0,"y":0},"ang":56},
  pada: ["N5","N1","E5","N5","S5","W5","N4","N4","N5"],
  zone16: ["N","N","NNE","NE","SE","SW","N","N"],
  shapeL: {"sides":6,"sqft":1800,"centroid":{"lat":26.582400448017218,"lng":74.84369199127187},"cuts":[{"d":"NE","pct":50},{"d":"E","pct":100},{"d":"SE","pct":50}],"exts":[],"regular":false},
  shapeP5: {"sides":5,"sqft":1825,"centroid":{"lat":26.58248269575126,"lng":74.8436716493578},"cuts":[],"exts":[{"d":"SW","pct":35}],"regular":false},
  shapeP5d: {"sides":5,"sqft":1825,"centroid":{"lat":26.58248269575126,"lng":74.8436716493578},"cuts":[],"exts":[{"d":"S","pct":35}],"regular":false},
  planSpot: ["neeche","upar","neeche-daayein kona","baayein"],
  combineRoad: {"center":{"lat":26.5824,"lng":74.8436},"rot":236,"auto":{"sources":["road direction (Google)","nearest road (Google)","satellite edges agree"],"notes":["Plan's north arrow differs from the satellite by 11° (hand-drawn arrows are often approximate)."],"conf":"high","side":"bottom"}},
  combineTiny: {"center":{"lat":26.5824,"lng":74.8436},"rot":236,"auto":{"sources":["road direction (Google)","nearest road (Google)","satellite edges agree"],"notes":["Mila hua building outline (17×16 ft, 8.9°) road aur satellite se mel nahi khata — use nahi kiya. Galat ghar ho to sahi chhat par tap karo.","Plan's north arrow differs from the satellite by 11° (hand-drawn arrows are often approximate)."],"conf":"high","side":"bottom"}},
  combineFp: {"center":{"lat":26.58242,"lng":74.84361},"rot":235.2,"auto":{"sources":["building outline (Open Buildings 81%)","nearest road (Google)","satellite edges agree"],"notes":["Plan's north arrow differs from the satellite by 79.8° (hand-drawn arrows are often approximate).","Building outline (Open Buildings) ≈ 60.4 × 39.7 ft; plan 60 × 40 ft."],"choice":{"road":55.19999999999999,"arrow":145.20000000000005,"using":"road"},"conf":"high","side":"bottom"}},
  combineFpArrow: {"center":{"lat":26.58242,"lng":74.84361},"rot":325.2,"auto":{"sources":["building outline (Open Buildings 81%)","north arrow on plan","satellite edges agree"],"notes":["Plan's north arrow differs from the satellite by 10.2° (hand-drawn arrows are often approximate).","Building outline (Open Buildings) ≈ 60.4 × 39.7 ft; plan 60 × 40 ft."],"choice":{"road":55.19999999999999,"arrow":145.20000000000005,"using":"arrow"},"conf":"high","side":"bottom"}},
  combineNoRoad: {"center":{"lat":26.5824,"lng":74.8436},"rot":20,"auto":{"sources":["satellite wall edges"],"notes":["x","No road and no north arrow found — the front side could be off by 90°/180°. Set \"Road is on plan's\" side.","Road side not given on plan — assumed the plan's bottom side faces the road. Change it above if wrong."],"conf":"low","side":"bottom"}},
  combineFar: {"center":{"lat":26.58242,"lng":74.84361},"rot":235.2,"auto":{"sources":["building outline (Open Buildings 81%)","north arrow on plan","satellite edges agree"],"notes":["Plan's north arrow differs from the satellite by 10.2° (hand-drawn arrows are often approximate).","Road side not given on plan — assumed the plan's bottom side faces the road. Change it above if wrong.","Building outline (Open Buildings) ≈ 60.4 × 39.7 ft; plan 60 × 40 ft."],"conf":"medium","side":"bottom"}},
  combineSide: {"center":{"lat":26.58242,"lng":74.84361},"rot":325.2,"auto":{"sources":["building outline (Open Buildings 81%)","nearest road (Google)","satellite edges agree"],"notes":["Road side not given on plan — assumed the plan's right side faces the road. Change it above if wrong.","Building outline (Open Buildings) ≈ 60.4 × 39.7 ft; plan 60 × 40 ft."],"conf":"medium","side":"right"}},
  resultsA: {"face":56,"faceTrue":56,"side":"bottom","z16":"NE","d8":"NE","tilt":34,"score":12,"door":[56,56,"NE","E1","E1 Shikhi: fire risk, losses."],"rooms":[["r1",265.74488129694225,"W","bad","Not recommended",false],["r2",206.25511870305786,"SSW","ok","Acceptable",false],["r3",22.30993247402023,"NNE","bad","Serious dosh",true],["r4",0,"N","bad","Brahmasthan (centre) — keep open",true],["r5",79.9624889745782,"E","good","Ideal",false],["r6",146,"SE","bad","Not recommended",false],["r7",22.30993247402023,"NNE","bad","Brahmasthan (centre) — keep open",true],["r8",236,"SW","bad","Not recommended",false]],"texts":"ca41c95c0cd942f7","front":"c372a4fea5eed455","frontCodes":"N6 N7 N8 E1 E2 E3 E4","issues":[[20,"Main door E1 Shikhi mein hai",false],[15,"Bath NNE mein",true],[15,"Pooja plan ke beech (Brahmasthan) mein",true],[12,"Kitchen W mein",false],[7,"Stairs SE mein",false],[6,"Lobby plan ke beech (Brahmasthan) mein",true],[4,"Balcony SW mein",false]],"issueTexts":"23ba7048f77212a9"},
  resultsB: {"face":180.89999999999998,"faceTrue":182.39999999999998,"side":"right","z16":"S","d8":"S","tilt":0.8999999999999773,"score":12,"door":[149.9362434679265,151.4362434679265,"SSE","S2","S2 Pusha: dependency."],"rooms":[["r1",120.64488129694223,"ESE","ok","Acceptable",false],["r2",61.15511870305778,"ENE","bad","Not recommended",false],["r3",237.2099324740202,"WSW","bad","Not recommended",false],["r4",178.5,"S","bad","Serious dosh",true],["r5",294.8624889745781,"WNW","bad","Not recommended",false],["r6",0.8999999999999773,"N","bad","Serious dosh",true],["r7",237.2099324740202,"WSW",null,"",false],["r8",90.89999999999998,"E","good","Ideal",false]],"texts":"150ea8a1632c00a8","front":"58e63d26a74db1de","frontCodes":"E8 S1 S2 S3 S4 S5 S6 S7 S8 W1 W2","issues":[[20,"Main door S2 Pusha mein hai",false],[15,"Pooja S mein",true],[12,"Master ENE mein",false],[10.5,"Stairs N mein",true],[10,"Bath WSW mein",false],[10,"Plot S taraf badha hua",false],[4,"Living WNW mein",false]],"issueTexts":"7853d9db281b3664"},
  resultsC: {"face":56,"faceTrue":56,"side":"bottom","z16":"NE","d8":"NE","tilt":34,"score":13,"door":null,"rooms":[["r1",265.74488129694225,"W","bad","Not recommended",false],["r2",206.25511870305775,"SSW","ok","Acceptable",false],["r3",22.30993247402023,"NNE","bad","Serious dosh",true],["r4",0,"N","bad","Brahmasthan (centre) — keep open",true],["r5",79.9624889745782,"E","good","Ideal",false],["r6",146,"SE","bad","Not recommended",false],["r7",22.30993247402023,"NNE","bad","Brahmasthan (centre) — keep open",true],["r8",236,"SW","bad","Not recommended",false]],"texts":"ca41c95c0cd942f7","front":"c372a4fea5eed455","frontCodes":"N6 N7 N8 E1 E2 E3 E4","issues":[[18,"Plot ka NE kona kata hua (50%)",true],[15,"Bath NNE mein",true],[15,"Pooja plan ke beech (Brahmasthan) mein",true],[12,"Kitchen W mein",false],[9,"Plot ka E kona kata hua (100%)",false],[9,"Plot ka SE kona kata hua (50%)",false],[7,"Stairs SE mein",false],[6,"Lobby plan ke beech (Brahmasthan) mein",true],[4,"Balcony SW mein",false]],"issueTexts":"6747073d37e447ae"},
  genRect: {"W":40,"D":60,"rot":236,"center":{"lat":26.58240053762066,"lng":74.84371038952624},"notes":[],"variants":[{"key":"vastu","score":76,"grid":"3×3","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"doorPada":"E4 Mahendra (good)","types":"toilet,store,master_bedroom,toilet,staircase,kitchen,living,pooja,dining,parking","layout":"9d119dac562473a7","markers":"7c5611e3573b3d64"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"toilet,master_bedroom,toilet,staircase,kids_bedroom,toilet,lounge","layout":"b15e085621d58794","markers":"81cc33a6233050e8"}]},{"key":"big","score":79,"grid":"2×3","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"doorPada":"E4 Mahendra (good)","types":"master_bedroom,toilet,staircase,store,kitchen,living,pooja,toilet,dining,parking","layout":"b859684d7c6a4866","markers":"f3100d0793fb7e06"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"master_bedroom,toilet,staircase,toilet,kids_bedroom,toilet,lounge","layout":"3378ff404ae11dcd","markers":"d11ee842e27a66c2"}]},{"key":"front","score":76,"grid":"3×3","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"doorPada":"E4 Mahendra (good)","types":"toilet,store,master_bedroom,toilet,staircase,kitchen,living,pooja,dining,parking","layout":"eaccc50cb5d8d482","markers":"3f9bcf9f69027904"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"toilet,master_bedroom,toilet,staircase,kids_bedroom,toilet,lounge","layout":"b15e085621d58794","markers":"81cc33a6233050e8"}]},{"key":"alt","score":92,"grid":"3×4","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"doorPada":"E4 Mahendra (good)","types":"master_bedroom,staircase,store,toilet,kitchen,living,pooja,dining,parking","layout":"e70e0542e1e8421a","markers":"19561b29b2fb5db3"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"toilet,master_bedroom,staircase,kids_bedroom,lounge","layout":"2d539ae3e906e2f3","markers":"3bf72b7841a4d338"}]}]},
  genL: {"W":40,"D":30,"rot":56,"center":{"lat":26.58237741618198,"lng":74.84367231556872},"notes":["Plot tedha hai (6 kone) — ghar plot ke andar sabse bade rectangle (30 × 40 ft) mein banaya, baaki jagah khuli hai."],"variants":[{"key":"vastu","score":69,"grid":"3×2","notes":["Setback 4 ft kam kiya taaki ghar mein kamron ki kam se kam 2 line aa sakein.","Ground: jagah kam hai — Store nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4010000000899222,"fy":0.8000000002473252},"doorPada":"W4 Pushpdant (good)","types":"living,pooja,toilet,dining,kitchen,master_bedroom,staircase","layout":"34e0516abb26736f","markers":"edd423a627d12e65"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,toilet,kids_bedroom,master_bedroom,staircase","layout":"af557d009a68b0c7","markers":"ef892577643cfcf4"}]},{"key":"big","score":46,"grid":"2×2","notes":["Setback 4 ft kam kiya taaki ghar mein kamron ki kam se kam 2 line aa sakein.","Ground: jagah kam hai — Dining nahi aa paya.","Floor 1: jagah kam hai — Family lounge nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4010000000899222,"fy":0.8000000002473252},"doorPada":"W4 Pushpdant (good)","types":"living,pooja,kitchen,toilet,staircase,store,master_bedroom,toilet","layout":"68a3364e56bb7953","markers":"5dc07d2904888c2c"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"kids_bedroom,toilet,toilet,staircase,master_bedroom,toilet","layout":"876745cd347a9631","markers":"367f298d19b05802"}]},{"key":"front","score":69,"grid":"3×2","notes":["Setback 4 ft kam kiya taaki ghar mein kamron ki kam se kam 2 line aa sakein.","Ground: jagah kam hai — Store nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4010000000899222,"fy":0.8000000002473252},"doorPada":"W4 Pushpdant (good)","types":"living,pooja,toilet,dining,kitchen,master_bedroom,staircase","layout":"34e0516abb26736f","markers":"edd423a627d12e65"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,toilet,kids_bedroom,master_bedroom,staircase","layout":"b0b302cd0ac515f2","markers":"e2514cfe81c048e9"}]},{"key":"alt","score":69,"grid":"3×2","notes":["Setback 4 ft kam kiya taaki ghar mein kamron ki kam se kam 2 line aa sakein.","Ground: jagah kam hai — Store nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4010000000899222,"fy":0.8000000002473252},"doorPada":"W4 Pushpdant (good)","types":"living,pooja,toilet,kitchen,dining,master_bedroom,staircase","layout":"8166760233b51e36","markers":"6771100e4f4a4aa0"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,toilet,kids_bedroom,master_bedroom,staircase","layout":"b0b302cd0ac515f2","markers":"e2514cfe81c048e9"}]}]},
  genNarrow: {"W":25,"D":80,"rot":326,"center":{"lat":26.582289321621296,"lng":74.84363675492494},"notes":[],"variants":[{"key":"vastu","score":81,"grid":"2×5","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.18599992028399123,"fy":0.8750000727865085},"doorPada":"S3 Vitatha (good)","types":"living,store,dining,staircase,pooja,master_bedroom,toilet,kitchen,parking","layout":"8648769bd8434bbb","markers":"7a53635d9a962959"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,kids_bedroom,staircase,master_bedroom,toilet","layout":"221ca68e3ca060d8","markers":"2320ddc562beb73b"}]},{"key":"big","score":68,"grid":"2×4","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.18599992028399123,"fy":0.8750000727865085},"doorPada":"S3 Vitatha (good)","types":"store,living,dining,pooja,master_bedroom,toilet,toilet,staircase,kitchen,parking","layout":"469f4a3cea861b5e","markers":"a11b53b2934d1dc0"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,kids_bedroom,toilet,master_bedroom,toilet,toilet,staircase","layout":"004d22709d837253","markers":"fcceee121bf0019d"}]},{"key":"front","score":81,"grid":"2×5","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.18599992028399123,"fy":0.8750000727865085},"doorPada":"S3 Vitatha (good)","types":"store,living,master_bedroom,pooja,staircase,toilet,dining,kitchen,parking","layout":"ba2f69e9bcb90637","markers":"407a2d9d0454f948"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,kids_bedroom,master_bedroom,staircase,toilet","layout":"0da4ff39f3a67c1a","markers":"184835f7e10ac6db"}]},{"key":"alt","score":81,"grid":"2×5","notes":[],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.18599992028399123,"fy":0.8750000727865085},"doorPada":"S3 Vitatha (good)","types":"living,store,staircase,pooja,master_bedroom,toilet,dining,kitchen,parking","layout":"8cff88154e392e4b","markers":"02846cc03d4075ed"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"lounge,kids_bedroom,staircase,master_bedroom,toilet","layout":"221ca68e3ca060d8","markers":"2320ddc562beb73b"}]}]},
  program: ["ff72e1c3d326eb4f","8daeb05f3470efc4","42dc9504bb210def"],
  ai1: {"crop":{"x":0.15,"y":0.1,"w":0.45,"h":0.8},"W":30.5,"D":60,"unit":"ft","arrow":315,"roadSide":"bottom","door":{"fx":0.5555555555555556,"fy":0.975},"rooms":[["kitchen","KITCHEN",0.7777777777777777,0.125],["master_bedroom","BED",0.11111111111111115,0.125],["other","X",0.3333333333333333,0.5]],"aiMsg":"✅ GROUND FLOOR: 30.5 × 60 ft · road: bottom · north arrow: 315° · door: found · 3 rooms"},
  ai2: {"crop":{"x":0,"y":0,"w":0.5,"h":1},"W":42.7,"D":59.7,"unit":"ft","arrow":null,"roadSide":"unknown","door":null,"rooms":[],"aiMsg":"✅ 42.7 × 59.7 ft (area 2550 sq ft se andaza — check karo) · road: unknown · north arrow: none · door: not found · 0 rooms"},
  compass1: "da44b7849d9d7a0d",
  compass2: "a208fe3209274bfa",
  compass3: "6bb082bded69352f",
  googleRoad: {"grid":{"ang":56.00000000000318,"conf":0.9999999999999999},"roadPts":"d09a614a909dc634","seg":[{"lat":26.5824,"lng":74.8436},{"lat":26.582440457460415,"lng":74.84366662109784}],"pt":{"lat":26.582440457460415,"lng":74.84366662109784},"name":"Google","type":"google","bearing":55.999999997642135,"dist":7.999999999742733,"dir":145.99999999996726,"nPts":81},
  mvt: [{"rings":[[[100,100],[400,100],[400,300],[100,300]],[[200,150],[300,150],[300,250]]],"extent":4096,"props":{}}],
  fitRoad: {"center":{"lat":26.58240053762066,"lng":74.84371038952624},"rot":236,"W":40,"D":60,"auto":{"side":"bottom","sources":["4 corners tapped","nearest road (Google)"],"notes":[],"conf":"high"}},
  fitArrow: {"center":{"lat":26.58240053762066,"lng":74.84371038952624},"rot":236,"W":40,"D":60,"auto":{"side":"bottom","sources":["4 corners tapped"],"notes":["Plan's north arrow differs from the tapped plot by 11°.","Tapped plot is 40 × 60 ft; plan says 30 × 50. Plan stretched to the tapped corners."],"conf":"high"}},
  fitNone: {"center":{"lat":26.58246638811652,"lng":74.84368188084781},"rot":213.2,"W":38.1,"D":52.5,"auto":{"side":"bottom","sources":["5 corners tapped"],"notes":["Road side unknown — set \"Road is on plan's\" if the facing looks wrong."],"conf":"medium"}},
  resultsD: {"face":146,"faceTrue":146,"side":"left","z16":"SE","d8":"SE","tilt":34,"score":12,"door":[56,56,"NE","E1","E1 Shikhi: fire risk, losses."],"rooms":[["r1",265.74488129694225,"W","bad","Not recommended",false],["r2",206.25511870305786,"SSW","ok","Acceptable",false],["r3",22.30993247402023,"NNE","bad","Serious dosh",true],["r4",0,"N","bad","Brahmasthan (centre) — keep open",true],["r5",79.9624889745782,"E","good","Ideal",false],["r6",146,"SE","bad","Not recommended",false],["r7",22.30993247402023,"NNE","bad","Brahmasthan (centre) — keep open",true],["r8",236,"SW","bad","Not recommended",false]],"texts":"ca41c95c0cd942f7","front":"e6af8fddc6f74ef2","frontCodes":"E4 E5 E6 E7 E8 S1 S2 S3 S4 S5 S6","issues":[[20,"Main door E1 Shikhi mein hai",false],[15,"Bath NNE mein",true],[15,"Pooja plan ke beech (Brahmasthan) mein",true],[12,"Kitchen W mein",false],[7,"Stairs SE mein",false],[6,"Lobby plan ke beech (Brahmasthan) mein",true],[4,"Balcony SW mein",false]],"issueTexts":"23ba7048f77212a9"},
  sideFace: [90.89999999999998,180.89999999999998,270.9,0.8999999999999773],
  setbacks: [{"front":10,"back":5,"left":3,"right":3},{"front":7,"back":0,"left":2,"right":9},{"front":0,"back":0,"left":0,"right":0},{"front":12,"back":0,"left":0,"right":0}],
  genH4: {"W":40,"D":60,"rot":56,"center":{"lat":26.58240053762066,"lng":74.84371038952624},"notes":[],"variants":[{"key":"vastu","score":39,"grid":"2×3","notes":["Floor 1: jagah kam hai — Family lounge nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4020000002165482,"fy":0.65},"doorPada":"W4 Pushpdant (good)","types":"pooja,toilet,dining,master_bedroom,living,staircase,kitchen,parking,balcony","layout":"9a16b4c868694d5f","markers":"c4e8762a88c48bc3"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"kids_bedroom,toilet,study,bedroom,staircase,master_bedroom","layout":"09d8d85773d40ced","markers":"2a03f9f63ee0cda8"}]},{"key":"big","score":37,"grid":"2×2","notes":["Ground: jagah kam hai — Dining nahi aa paya.","Floor 1: jagah kam hai — Family lounge, Study nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4020000002165482,"fy":0.65},"doorPada":"W4 Pushpdant (good)","types":"living,pooja,master_bedroom,toilet,staircase,toilet,kitchen,parking,balcony","layout":"04ca27286ac3e84c","markers":"57118ae37cb3c814"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"master_bedroom,toilet,kids_bedroom,toilet,staircase,toilet,bedroom,toilet","layout":"4fc74b0dedf8c94c","markers":"18551928aaffd7c8"}]},{"key":"front","score":41,"grid":"2×3","notes":["Floor 1: jagah kam hai — Family lounge nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4020000002165482,"fy":0.65},"doorPada":"W4 Pushpdant (good)","types":"pooja,toilet,master_bedroom,living,dining,staircase,kitchen,parking,balcony","layout":"1957684b8a1c8082","markers":"ce34289480bc022f"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"toilet,study,bedroom,kids_bedroom,staircase,master_bedroom","layout":"49653acf975c3682","markers":"6c67ee1ba9082d6b"}]},{"key":"alt","score":40,"grid":"2×3","notes":["Floor 1: jagah kam hai — Family lounge nahi aa paya."],"floors":[{"name":"Ground floor","short":"G","door":{"fx":0.4020000002165482,"fy":0.65},"doorPada":"W4 Pushpdant (good)","types":"pooja,toilet,dining,living,staircase,kitchen,master_bedroom,parking,balcony","layout":"9326d80c4177c87f","markers":"d12950e5cbcabb0d"},{"name":"First floor","short":"F1","door":null,"doorPada":"","types":"bedroom,toilet,study,staircase,kids_bedroom,master_bedroom","layout":"27efee22c68b65ae","markers":"4879ca428e976051"}]}]},
  overlay: "3ec01d9d35f7448d",
  overlaySmall: "fab053723491d3e3",
  ring16: "8652fb08e7def7c4",
  ring32: "20af7ac91730a58f",
  ring8: "4318988e44916fea",
  tipsK: ["358°","N · North","N · North",null,null,null,"E6 · SATYA",null,null],
  tips1: ["358°","358°","N4 · BHALLATA","N · North","N · North","358°","106.4°","NW · North-West",null],
  editSwap: {"rects":[["toilet","Bath",0.075000000108274,0.08333333336360774,0.2833333332611507,0.12499999998486282],["store","Store",0.075000000108274,0.20833333334847054,0.2833333332611507,0.12499999998486282],["master_bedroom","Bedroom 1 (elders)",0.3583333333694247,0.15833333335452543,0.2833333332611507,0.17499999997880794],["toilet","Common toilet",0.3583333333694247,0.08333333336360774,0.2833333332611507,0.07499999999091769],["staircase","Staircase",0.6416666666305754,0.08333333336360774,0.2833333332611507,0.24999999996972563],["kitchen","Kitchen",0.075000000108274,0.33333333333333337,0.2833333332611507,0.24999999996972563],["living","Living / Drawing",0.075000000108274,0.583333333303059,0.2833333332611507,0.24999999996972563],["pooja","Pooja",0.3583333333694247,0.583333333303059,0.2833333332611507,0.24999999996972563],["dining","Dining",0.6416666666305754,0.583333333303059,0.2833333332611507,0.24999999996972563],["parking","Parking",0,0.8333333332727846,0.5,0.16666666672721542]],"open":[[0.3583333333694247,0.33333333333333337,0.2833333332611507,0.24999999996972563,true],[0.6416666666305754,0.33333333333333337,0.2833333332611507,0.24999999996972563,false]],"door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"toast":"Common toilet ↔ Bath — jagah badal di","rooms":[["toilet","Bath",0.21666666673884932,0.14583333335603915],["store","Store",0.21666666673884932,0.2708333333409019],["master_bedroom","Bedroom 1 (elders)",0.5,0.2458333333439294],["toilet","Common toilet",0.5,0.12083333335906658],["staircase","Staircase",0.7833333332611507,0.20833333334847054],["kitchen","Kitchen",0.21666666673884932,0.4583333333181962],["living","Living / Drawing",0.21666666673884932,0.7083333332879218],["pooja","Pooja",0.5,0.7083333332879218],["dining","Dining",0.7833333332611507,0.7083333332879218],["parking","Parking",0.25,0.9166666666363923]]},
  editCentre: {"rects":[["toilet","Common toilet",0.075000000108274,0.08333333336360774,0.2833333332611507,0.12499999998486282],["store","Store",0.075000000108274,0.20833333334847054,0.2833333332611507,0.12499999998486282],["master_bedroom","Bedroom 1 (elders)",0.3583333333694247,0.15833333335452543,0.2833333332611507,0.17499999997880794],["toilet","Bath",0.3583333333694247,0.08333333336360774,0.2833333332611507,0.07499999999091769],["staircase","Staircase",0.6416666666305754,0.08333333336360774,0.2833333332611507,0.24999999996972563],["kitchen","Kitchen",0.075000000108274,0.33333333333333337,0.2833333332611507,0.24999999996972563],["living","Living / Drawing",0.075000000108274,0.583333333303059,0.2833333332611507,0.24999999996972563],["pooja","Pooja",0.3583333333694247,0.583333333303059,0.2833333332611507,0.24999999996972563],["dining","Dining",0.6416666666305754,0.583333333303059,0.2833333332611507,0.24999999996972563],["parking","Parking",0,0.8333333332727846,0.5,0.16666666672721542]],"open":[[0.3583333333694247,0.33333333333333337,0.2833333332611507,0.24999999996972563,true],[0.6416666666305754,0.33333333333333337,0.2833333332611507,0.24999999996972563,false]],"door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"toast":"Brahmasthan (beech ki jagah) khuli rakho — wahan room nahi.","rooms":[["toilet","Common toilet",0.21666666673884932,0.14583333335603915],["store","Store",0.21666666673884932,0.2708333333409019],["master_bedroom","Bedroom 1 (elders)",0.5,0.2458333333439294],["toilet","Bath",0.5,0.12083333335906658],["staircase","Staircase",0.7833333332611507,0.20833333334847054],["kitchen","Kitchen",0.21666666673884932,0.4583333333181962],["living","Living / Drawing",0.21666666673884932,0.7083333332879218],["pooja","Pooja",0.5,0.7083333332879218],["dining","Dining",0.7833333332611507,0.7083333332879218],["parking","Parking",0.25,0.9166666666363923]]},
  editOpen: {"rects":[["toilet","Common toilet",0.075000000108274,0.08333333336360774,0.2833333332611507,0.12499999998486282],["store","Store",0.075000000108274,0.20833333334847054,0.2833333332611507,0.12499999998486282],["master_bedroom","Bedroom 1 (elders)",0.6416666666305754,0.33333333333333337,0.2833333332611507,0.24999999996972563],["toilet","Bath",0.3583333333694247,0.08333333336360774,0.2833333332611507,0.07499999999091769],["staircase","Staircase",0.6416666666305754,0.08333333336360774,0.2833333332611507,0.24999999996972563],["kitchen","Kitchen",0.075000000108274,0.33333333333333337,0.2833333332611507,0.24999999996972563],["living","Living / Drawing",0.075000000108274,0.583333333303059,0.2833333332611507,0.24999999996972563],["pooja","Pooja",0.3583333333694247,0.583333333303059,0.2833333332611507,0.24999999996972563],["dining","Dining",0.6416666666305754,0.583333333303059,0.2833333332611507,0.24999999996972563],["parking","Parking",0,0.8333333332727846,0.5,0.16666666672721542]],"open":[[0.3583333333694247,0.33333333333333337,0.2833333332611507,0.24999999996972563,true],[0.3583333333694247,0.15833333335452543,0.2833333332611507,0.17499999997880794,false]],"door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"toast":"Bedroom 1 (elders) khali jagah par shift","rooms":[["toilet","Common toilet",0.21666666673884932,0.14583333335603915],["store","Store",0.21666666673884932,0.2708333333409019],["master_bedroom","Bedroom 1 (elders)",0.7833333332611507,0.4583333333181962],["toilet","Bath",0.5,0.12083333335906658],["staircase","Staircase",0.7833333332611507,0.20833333334847054],["kitchen","Kitchen",0.21666666673884932,0.4583333333181962],["living","Living / Drawing",0.21666666673884932,0.7083333332879218],["pooja","Pooja",0.5,0.7083333332879218],["dining","Dining",0.7833333332611507,0.7083333332879218],["parking","Parking",0.25,0.9166666666363923]]},
  editNowhere: {"rects":[["toilet","Common toilet",0.075000000108274,0.08333333336360774,0.2833333332611507,0.12499999998486282],["store","Store",0.075000000108274,0.20833333334847054,0.2833333332611507,0.12499999998486282],["master_bedroom","Bedroom 1 (elders)",0.3583333333694247,0.15833333335452543,0.2833333332611507,0.17499999997880794],["toilet","Bath",0.3583333333694247,0.08333333336360774,0.2833333332611507,0.07499999999091769],["staircase","Staircase",0.6416666666305754,0.08333333336360774,0.2833333332611507,0.24999999996972563],["kitchen","Kitchen",0.075000000108274,0.33333333333333337,0.2833333332611507,0.24999999996972563],["living","Living / Drawing",0.075000000108274,0.583333333303059,0.2833333332611507,0.24999999996972563],["pooja","Pooja",0.3583333333694247,0.583333333303059,0.2833333332611507,0.24999999996972563],["dining","Dining",0.6416666666305754,0.583333333303059,0.2833333332611507,0.24999999996972563],["parking","Parking",0,0.8333333332727846,0.5,0.16666666672721542]],"open":[[0.3583333333694247,0.33333333333333337,0.2833333332611507,0.24999999996972563,true],[0.6416666666305754,0.33333333333333337,0.2833333332611507,0.24999999996972563,false]],"door":{"fx":0.27900000010827414,"fy":0.8333333332727846},"toast":null,"rooms":[["toilet","Common toilet",0.21666666673884932,0.14583333335603915],["store","Store",0.21666666673884932,0.2708333333409019],["master_bedroom","Bedroom 1 (elders)",0.5,0.2458333333439294],["toilet","Bath",0.5,0.12083333335906658],["staircase","Staircase",0.7833333332611507,0.20833333334847054],["kitchen","Kitchen",0.21666666673884932,0.4583333333181962],["living","Living / Drawing",0.21666666673884932,0.7083333332879218],["pooja","Pooja",0.5,0.7083333332879218],["dining","Dining",0.7833333332611507,0.7083333332879218],["parking","Parking",0.25,0.9166666666363923]]},
  editDoor: {"rects":[["toilet","Common toilet",0.075000000108274,0.08333333336360774,0.2833333332611507,0.12499999998486282],["store","Store",0.075000000108274,0.20833333334847054,0.2833333332611507,0.12499999998486282],["master_bedroom","Bedroom 1 (elders)",0.3583333333694247,0.15833333335452543,0.2833333332611507,0.17499999997880794],["toilet","Bath",0.3583333333694247,0.08333333336360774,0.2833333332611507,0.07499999999091769],["staircase","Staircase",0.6416666666305754,0.08333333336360774,0.2833333332611507,0.24999999996972563],["kitchen","Kitchen",0.075000000108274,0.33333333333333337,0.2833333332611507,0.24999999996972563],["living","Living / Drawing",0.075000000108274,0.583333333303059,0.2833333332611507,0.24999999996972563],["pooja","Pooja",0.3583333333694247,0.583333333303059,0.2833333332611507,0.24999999996972563],["dining","Dining",0.6416666666305754,0.583333333303059,0.2833333332611507,0.24999999996972563],["parking","Parking",0,0.8333333332727846,0.5,0.16666666672721542]],"open":[[0.3583333333694247,0.33333333333333337,0.2833333332611507,0.24999999996972563,true],[0.6416666666305754,0.33333333333333337,0.2833333332611507,0.24999999996972563,false]],"door":{"fx":0.894999999891726,"fy":0.8333333332727846},"toast":null,"rooms":[["toilet","Common toilet",0.21666666673884932,0.14583333335603915],["store","Store",0.21666666673884932,0.2708333333409019],["master_bedroom","Bedroom 1 (elders)",0.5,0.2458333333439294],["toilet","Bath",0.5,0.12083333335906658],["staircase","Staircase",0.7833333332611507,0.20833333334847054],["kitchen","Kitchen",0.21666666673884932,0.4583333333181962],["living","Living / Drawing",0.21666666673884932,0.7083333332879218],["pooja","Pooja",0.5,0.7083333332879218],["dining","Dining",0.7833333332611507,0.7083333332879218],["parking","Parking",0.25,0.9166666666363923]]},
};

// ---------- harness ----------
const fpr = v => createHash('sha1').update(JSON.stringify(v, (k, x) => typeof x === 'number' ? Math.round(x * 1e6) / 1e6 : x)).digest('hex').slice(0, 16);
const clone = x => JSON.parse(JSON.stringify(x));
let passed = 0, failed = 0;
function diff(got, want, path, out) {
  if (typeof want === 'number' || typeof got === 'number') {
    const ok = typeof got === 'number' && typeof want === 'number' && (Number.isNaN(want) ? Number.isNaN(got) : Math.abs(got - want) <= 1e-6 * Math.max(1, Math.abs(want)));
    if (!ok) out.push(`${path}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  } else if (Array.isArray(want)) {
    if (!Array.isArray(got) || got.length !== want.length) out.push(`${path}: got ${JSON.stringify(got)?.slice(0, 160)}, want ${JSON.stringify(want).slice(0, 160)}`);
    else want.forEach((w, i) => diff(got[i], w, `${path}[${i}]`, out));
  } else if (want && typeof want === 'object') {
    if (!got || typeof got !== 'object') { out.push(`${path}: got ${JSON.stringify(got)}, want object`); return; }
    for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) if (want[k] !== undefined || got[k] !== undefined) diff(got[k], want[k], `${path}.${k}`, out);
  } else if ((got ?? null) !== (want ?? null)) out.push(`${path}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
function check(name, got, want) {
  const out = [];
  diff(got, want, name, out);
  if (out.length) { failed++; console.log(`FAIL ${name}\n  ${out.slice(0, 6).join('\n  ')}${out.length > 6 ? `\n  … ${out.length - 6} more` : ''}`); } else passed++;
}
function ok(name, cond, detail = '') {
  if (cond) passed++; else { failed++; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); }
}
const E = EXPECTED;

// ---------- geometry ----------
ok('FT', LIB_FT === FT);
const mr = minRect(rectXY(60, 40, 146));
check('minRect 40×60 ft rotated', mr, E.minRect);
// Exact rectangle = tie between the two edge directions; the original keeps the 56° edge (len = 40 ft side).
ok('minRect long side 60 ft along 146°', Math.abs(Math.max(mr.len, mr.wid) / FT - 60) < 1e-6 && Math.abs(((mr.wid > mr.len ? mr.axis + 90 : mr.axis) % 180) - 146) < 1e-6);
check('pada codes', [0, 315, 90, 5.6, 180, 270, 359.9, -10, NaN].map(b => pada(b).code), E.pada);
ok('pada(0)=N5 pada(315)=N1 pada(90)=E5', pada(0).code === 'N5' && pada(315).code === 'N1' && pada(90).code === 'E5');
check('zone16', [0, 11.24, 11.25, 56, 144.8, 236, 348.75, 359].map(zone16), E.zone16);
check('planSpot rot 236', ['NE', 'SW', 'N', 'SE'].map(z => planSpot(z, 236, 0)), E.planSpot);
const shL = plotShape(plotLL(L_SHAPE, 56), 0), shP5 = plotShape(plotLL(P5_SW), 0);
check('plotShape L-shape', shL, E.shapeL);
ok('L-shape: 6 corners with a cut', shL.sides === 6 && shL.cuts.length > 0);
check('plotShape 5-corner', shP5, E.shapeP5);
ok('5-corner: SW extension', shP5.sides === 5 && shP5.exts.some(x => x.d === 'SW'));
check('plotShape 5-corner decl 2°', plotShape(plotLL(P5_SW), 2), E.shapeP5d);
const pll = parseLL('26°34\'56.47"N 74°50\'37.03"E'), pll2 = parseLL('https://maps.google.com/@26.5824,74.8436,19z');
ok('parseLL', Math.abs(pll.lat - 26.582353) < 1e-5 && Math.abs(pll.lng - 74.843619) < 1e-5 && pll2.lat === 26.5824 && pll2.lng === 74.8436 && parseLL('Kishangarh') === null);

// ---------- combine ----------
const st = extra => ({ ...defaultState(), pin: BASE, manual: false, roadSide: 'bottom', arrow: 135, W: 40, D: 60, unit: 'ft', facePref: 'road', ...extra });
const comb = s => combine(s.raw, s);
const cRoad = comb(st({ raw: clone(RAW_ROAD) }));
check('combine road+arrow+bottom', cRoad, E.combineRoad);
ok('combine → facing ≈ 56° NE', Math.abs((cRoad.rot + 180) % 360 - 56) < 0.05 && zone16(cRoad.rot + 180) === 'NE');
const cTiny = comb(st({ raw: clone(RAW_TINY) }));
check('combine tiny outline', cTiny, E.combineTiny);
ok('tiny 17×16 ft outline rejected', !cTiny.auto.sources.some(x => x.startsWith('building outline')) && cTiny.auto.notes[0].includes('17×16 ft'));
check('combine outline + arrow conflict (choice)', comb(st({ raw: clone(RAW_FP), arrow: 45 })), E.combineFp);
check('combine choice using arrow', comb(st({ raw: clone(RAW_FP), arrow: 45, facePref: 'arrow' })), E.combineFpArrow);
check('combine no road no arrow', comb(st({ raw: { notes: ['x'], edge: { ang: 20, conf: 0.2 } }, arrow: null, roadSide: 'unknown' })), E.combineNoRoad);
check('combine far road, side unknown', comb(st({ raw: { ...clone(RAW_FP), road: { ...RAW_ROAD.road, dist: 60 } }, roadSide: 'unknown' })), E.combineFar);
check('combine chooseSide by aspect', comb(st({ raw: clone(RAW_FP), arrow: null, roadSide: 'unknown' })), E.combineSide);
const cMan = combine(clone(RAW_ROAD), st({ manual: true, center: { lat: 1, lng: 2 }, rot: 12.3 }));
ok('combine keeps manual centre / rot', cMan.rot === 12.3 && cMan.center.lat === 1 && cMan.auto.side === 'bottom');

// ---------- results / score ----------
const rs = { ...defaultState(), img: { w: 1000, h: 1500 }, center: BASE, W: 40, D: 60, unit: 'ft', rot: 236, roadSide: 'bottom', auto: null, decl: 0, door: { fx: 0.5, fy: 1 }, rooms: clone(ROOMS_A) };
const resA = computeResults(clone(rs));
check('computeResults A', summarizeResults(resA, fpr), E.resultsA);
ok('computeResults A score', resA.score === E.resultsA.score, `score ${resA.score}`);
const pl = plotLL(P5_SW, 0);
check('computeResults B (decl, right side, plot shape, built box)', summarizeResults(computeResults({ ...clone(rs), decl: 1.5, rot: 92.4, auto: { side: 'right' }, door: { fx: 1, fy: 0.3 },
  plotPts: pl, shape: plotShape(pl, 1.5), floorsData: [{ B: { x: 0.1, y: 0.1, w: 0.8, h: 0.6 } }], curFloor: 0 }), fpr), E.resultsB);
const pL = plotLL(L_SHAPE, 56);
check('computeResults C (metres, L cut, no door)', summarizeResults(computeResults({ ...clone(rs), unit: 'm', W: 12, D: 18, door: null, plotPts: pL, shape: plotShape(pL, 0) }), fpr), E.resultsC);
ok('computeResults null without plan', computeResults(defaultState()) === null);

// ---------- house builder ----------
// Rules: no room under 9 ft on its short side except SMALL_ROOMS (bath, pooja, store, utility, lift); Living always
// placed. VentaIQ's builder fixes the cases where the original broke them (setbacks give way for a second row,
// must-have rooms evict small ones, bath strips only when the bedroom keeps 9 ft), so any break now fails.
// The builder snapshots below (genRect / genL / genNarrow / genH4) are VentaIQ's own since that fix, not the
// original's; re-record them with VASTU_RECORD=1 after a deliberate builder change.
const KNOWN = new Set([]);
const seen = new Set();
const gen = (tag, pts, roadB, decl, want, house = HOUSE) => {
  const g = planFromPlot({ ...defaultState(), house: clone(house), decl, plotPts: pts }, roadB, '');
  const got = { W: g.patch.W, D: g.patch.D, rot: g.patch.rot, center: g.patch.center, notes: g.patch.baseNotes, variants: summarizeVariants(g.variants, fpr) };
  if (process.env.VASTU_RECORD) console.log(`RECORD ${tag} ${JSON.stringify(got)}`);
  check(`planFromPlot ${tag}`, got, want);
  const W = g.patch.W, D = g.patch.D;
  for (const v of g.variants) {
    const probs = [];
    if (!v.floors[0].rects.some(r => r.type === 'living')) probs.push('no-living');
    for (const f of v.floors) for (const r of f.rects) if (Math.min(r.w * W, r.h * D) < 9 - 0.05 && !SMALL_ROOMS.includes(r.type)) probs.push(`short:${f.short}:${r.name}`);
    for (const p of probs) { const k = `${tag}/${v.key}/${p}`; seen.add(k); ok(`builder rule ${k}`, KNOWN.has(k), 'new room-size / living violation'); }
    // Every room can be walked to through the inside doors (from the stair / passages / living).
    for (const f of v.floors) {
      const lost = unreachable(f, W * LIB_FT, D * LIB_FT);
      ok(`doors: every room reachable ${tag}/${v.key}/${f.short}`, !lost.length, lost.join(', '));
    }
  }
};
/** Rooms of a floor that no chain of inside doors / open passages links to the stair, passages or living. */
function unreachable(f, W, D) {
  const cells = [...f.rects, ...f.open.map(o => ({ ...o, type: 'open', name: 'open' }))], n = cells.length, E = 1e-4;
  const adj = cells.map(() => new Set());
  const touch = (a, b) => {
    const ov = (p1, p2, q1, q2) => Math.min(p2, q2) - Math.max(p1, q1);
    if (Math.abs(a.y + a.h - b.y) < E || Math.abs(b.y + b.h - a.y) < E) return ov(a.x, a.x + a.w, b.x, b.x + b.w) > E;
    if (Math.abs(a.x + a.w - b.x) < E || Math.abs(b.x + b.w - a.x) < E) return ov(a.y, a.y + a.h, b.y, b.y + b.h) > E;
    return false;
  };
  for (let i = f.rects.length; i < n; i++) for (let j = f.rects.length; j < n; j++) if (i !== j && touch(cells[i], cells[j])) adj[i].add(j);
  const doors = innerDoors(f, () => true, W, D);
  for (const [key, at] of doors) {
    const [i, si] = key.split(':').map(Number), r = cells[i];
    const px = si === 0 || si === 2 ? r.x + at / W : si === 1 ? r.x + r.w + 0.001 : r.x - 0.001;
    const py = si === 1 || si === 3 ? r.y + at / D : si === 2 ? r.y + r.h + 0.001 : r.y - 0.001;
    const j = cells.findIndex((c, k) => k !== i && px >= c.x - E && px <= c.x + c.w + E && py >= c.y - E && py <= c.y + c.h + E);
    if (j >= 0) { adj[i].add(j); adj[j].add(i); }
  }
  const start = cells.map((c, i) => (['open', 'living', 'staircase', 'lounge'].includes(c.type) ? i : -1)).filter(i => i >= 0);
  const seenC = new Set(start), q = [...start];
  while (q.length) for (const j of adj[q.shift()]) if (!seenC.has(j)) { seenC.add(j); q.push(j); }
  return f.rects.map((r, i) => (seenC.has(i) || ['parking', 'balcony', 'ug_water', 'oh_tank', 'septic'].includes(r.type) ? null : r.name)).filter(Boolean);
}
gen('rect', plotLL(RECT_40x60, 56), 56, 0, E.genRect);
gen('L', plotLL(L_SHAPE, 56), 236, 0, E.genL);
gen('narrow', plotLL(RECT_25x80, 146), 146, 1, E.genNarrow);
gen('h4', plotLL(RECT_40x60, 56), 236, 0, E.genH4, HOUSE4);
for (const k of KNOWN) if (!seen.has(k)) console.log(`note: known builder deviation "${k}" no longer happens — update KNOWN`);
check('houseProgram', [{ ...HOUSE }, { ...HOUSE, floors: 1, beds: 4, attached: false, extras: ['study', 'lift', 'guest'] }, { ...HOUSE, floors: 3, beds: 6, extras: ['study', 'balcony', 'lift'] }].map(h => fpr(houseProgram(h))), E.program);

// ---------- plan fitted onto tapped corners ----------
const fit = (extra, roadB, src) => { const s = { ...defaultState(), decl: 0, unit: 'ft', W: 40, D: 60, roadSide: 'unknown', arrow: null, plotPts: plotLL(RECT_40x60, 56), ...extra };
  const p = fitPlanToPlot(s, roadB, src); return { center: p.center, rot: p.rot, W: p.W, D: p.D, auto: p.auto }; };
check('fitPlanToPlot road', fit({}, 56, 'nearest road (Google)'), E.fitRoad);
check('fitPlanToPlot arrow + side', fit({ arrow: 135, roadSide: 'bottom', W: 30, D: 50 }, null, ''), E.fitArrow);
check('fitPlanToPlot 5-corner, nothing known', fit({ plotPts: plotLL(P5_SW, 10) }, null, ''), E.fitNone);

// ---------- plan reading ----------
const ai = (j, s) => { const m = { ...s, ...applyAI(clone(j), s, 1000) }; return { crop: m.crop, W: m.W, D: m.D, unit: m.unit, arrow: m.arrow, roadSide: m.roadSide, door: m.door, rooms: m.rooms.map(r => [r.type, r.name, r.fx, r.fy]), aiMsg: m.aiMsg }; };
check('applyAI sizes + rooms', ai(AI_JSON, { ...defaultState(), img: { w: 2000, h: 1400 } }), E.ai1);
check('applyAI size from floor area', ai(AI_JSON_AREA, { ...defaultState(), img: { w: 2000, h: 1400 }, unit: 'm' }), E.ai2);
const zc = zoomCropRect({ x: 0.15, y: 0.1, w: 0.45, h: 0.8 });
ok('zoomCropRect', zoomCropRect({ x: 0, y: 0, w: 1, h: 1 }) === null && Math.abs(zc.x - 0.1365) < 1e-9 && Math.abs(zc.y - 0.076) < 1e-9 && Math.abs(zc.w - 0.477) < 1e-9 && Math.abs(zc.h - 0.848) < 1e-9);
const zs = zoomToSheet(zc, { road_side: 'top', main_door_found: true, main_door: [500, 500], rooms: [{ name: 'a', type: 'kitchen', center: [0, 1000] }, { name: 'b', type: 'pooja', center: [3] }] });
ok('zoomToSheet', zs.rooms.length === 1 && Math.abs(zs.main_door[0] - 500) < 1e-9 && Math.abs(zs.main_door[1] - 375) < 1e-9 && Math.abs(zs.rooms[0].center[1] - 613.5) < 1e-9);

// ---------- compass ----------
check('compassSvg solid', fpr(compassSvg(380, 380, 150, { face: 56, door: 60.4, solid: true, decl: 0 })), E.compass1);
check('compassSvg decl 1.5', fpr(compassSvg(200, 210, 90, { face: 144.8, decl: 1.5 })), E.compass2);
check('compassSvg bare', fpr(compassSvg(200, 210, 90, { decl: 1.5 })), E.compass3);
const G0 = { cx: 0, cy: 0, r0: 100 }, hit = (x, y, d = 0) => compassHit(x, y, G0, d);
ok('compassHit rings', hit(0, -50).ring === 'inside' && hit(0, -150).code === 'N5' && hit(0, -150).deity === 'SOMA' && hit(0, -210).zone === 'N'
  && hit(0, -210).ideal.includes('Living / Drawing') && hit(0, -250).ring === 'degree' && hit(0, -300) === null && hit(0, -150, 10).code === 'N4' && hit(150, 0).code === 'E5');

// ---------- detection parsers ----------
// The app sends roadsQuery(points) to GET /vastu/roads; the fake proxy parses it back like the original Google URL did.
const gr = await googleRoad(BASE, async points => fakeNearestRoads(BASE, roadsQuery(points).split('|').map(t => { const [a, b] = t.split(',').map(Number); return { lat: a, lng: b }; })));
check('googleRoad grid + road direction', { ...gr, roadPts: fpr(gr.roadPts), nPts: gr.roadPts.length }, E.googleRoad);
const mvt = decodeMVT(sampleMVT());
check('decodeMVT geometry (same as original)', mvt.map(f => ({ rings: f.rings, extent: f.extent })), E.mvt.map(f => ({ rings: f.rings, extent: f.extent })));
// The original decoder lost properties (block ends read `pos` before the length varint); the port reads them.
check('decodeMVT properties (fixed)', mvt.map(f => f.props), [{ bf_source: 'google', confidence: 0.83, level: -5, ok: true }]);

// ---------- front lock (vastu-map 516ac12) ----------
const resD = computeResults({ ...clone(rs), frontLock: 'left', auto: { side: 'bottom' } });
check('computeResults D (front lock wins)', summarizeResults(resD, fpr), E.resultsD);
ok('front lock side', resD.side === 'left');
check('sideFace', ['top', 'right', 'bottom', 'left'].map(sd => sideFace({ rot: 92.4, decl: 1.5 }, sd)), E.sideFace);
ok('frontChoices sorted', frontChoices({ rot: 92.4, decl: 1.5 }).map(c => c.side).join() === 'left,top,right,bottom');
const sfGen = setFront({ generated: { bhk: 3, floors: 2, type: 'independent' }, plotPts: plotLL(RECT_40x60), rot: 236, decl: 0 }, 'left');
const sfUp = setFront({ generated: null, plotPts: null, rot: 236, decl: 0 }, 'left');
ok('setFront designed → regenerate with frontB', sfGen.regenerate && sfGen.patch.frontB === 146 && sfGen.patch.frontLock === null && sfGen.toast === 'Front ab SE (146°) — naksha dobara bana');
ok('setFront uploaded → frontLock', !sfUp.regenerate && sfUp.patch.frontLock === 'left' && sfUp.toast === 'Front ab SE (146°)');
check('setbacks (legacy side, partial, strings)', [{ sb: { front: 10, back: 5, side: 3 } }, { sb: { front: 7, side: 2, right: 9 } }, { sb: {} }, { sb: { front: '12', left: 'x' } }].map(setbacks), E.setbacks);

// ---------- compass scaled with the plan ----------
check('compassOverlay (decl 1.5)', fpr(compassOverlay(300, 280, 160, 240, { decl: 1.5 }).svg), E.overlay);
check('compassOverlay tiny plan', fpr(compassOverlay(50, 60, 3, 2, { decl: 0 }).svg), E.overlaySmall);
check('chakraSvg 16', fpr(chakraSvg(300, 280, 160, 240, 16, 1.5)), E.ring16);
check('chakraSvg 32', fpr(chakraSvg(300, 280, 160, 240, 32, 0)), E.ring32);
check('chakraSvg 8', fpr(chakraSvg(300, 280, 160, 240, 8, 0)), E.ring8);
check('compassHit scaled (k 0.6)', TIP_POINTS.map(([x, y]) => hitHead(compassHit(x, y, { cx: 0, cy: 0, r0: 90, k: 0.6 }, 2))), E.tipsK);
check('compassHit unscaled', TIP_POINTS.map(([x, y]) => hitHead(compassHit(x, y, { cx: 0, cy: 0, r0: 150, k: 1 }, 2))), E.tips1);
const z1 = fitZoom(20, { x: 800, y: 600 }, 2.5, 12.19, 18.29, 'compass'), z2 = fitZoom(20, { x: 800, y: 600 }, 2.5, 12.19, 18.29, 'off');
ok('fitZoom quarter steps in 16..23, compass needs more room', z1 % 0.25 === 0 && z1 >= 16 && z1 <= 23 && z1 < z2 && fitZoom(10, { x: 9000, y: 9000 }, 0.001, 1, 1, 'compass') === 23);

// ---------- editing a designed floor ----------
const editState = () => {
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 56) }, 56, '');
  const floorsData = clone(g.variants[0].floors);
  return { ...defaultState(), ...g.patch, floorsData, ...applyFloor({ floorsData }, 0) };
};
const edit = fn => { const s = editState(), f = s.floorsData[0], r = fn(s, f); return summarizeEdit(r.patch.floorsData[0], r.toast); };
const at = (s, i, c) => { s.rooms = s.rooms.map((m, k) => (k === i ? { ...m, fx: c.x + c.w / 2, fy: c.y + c.h / 2 } : m)); return s.rooms[i].id; };
check('dropRoom on a room = swap', edit((s, f) => dropRoom(s, at(s, 0, f.rects[3]), 1)), E.editSwap);
check('dropRoom on Brahmasthan = refused', edit((s, f) => dropRoom(s, at(s, 1, f.open.find(x => x.centre)), 1)), E.editCentre);
check('dropRoom on open cell = move', edit((s, f) => dropRoom(s, at(s, 2, f.open.find(x => !x.centre)), 1)), E.editOpen);
check('dropRoom elsewhere = snap back', edit(s => dropRoom(s, at(s, 2, { x: 0.5, y: 1.02, w: 0, h: 0 }), 1)), E.editNowhere);
check('dropDoor slides along the front wall', edit(s => ({ patch: dropDoor({ ...s, door: { ...s.door, fx: 0.99 } }, 1) })), E.editDoor);
{
  const s = editState(), id = s.rooms[1].id, n = s.floorsData[0].open.length;
  const p1 = updateRoom(s, id, { type: 'study' }, 1), p2 = updateRoom(s, id, { name: '  Dadi ka kamra ' }, 1), p3 = deleteRoom(s, id, 1);
  ok('updateRoom type renames a default name', s.rooms[1].name === 'Store' && p1.floorsData[0].rects[1].type === 'study' && p1.rooms[1].name === 'Study' && p1.rooms[1].type === 'study');
  ok('updateRoom name', p2.rooms[1].name === 'Dadi ka kamra' && p2.floorsData[0].rects[1].type === s.rooms[1].type);
  ok('deleteRoom frees the cell', p3.rooms.length === s.rooms.length - 1 && p3.floorsData[0].open.length === n + 1);
  const up = { ...defaultState(), rooms: [{ id: 'a', type: 'bedroom', name: 'Bedroom', fx: 0.2, fy: 0.2 }] };
  ok('updateRoom / deleteRoom on an uploaded plan', updateRoom(up, 'a', { type: 'pooja' }).rooms[0].name === 'Pooja / Mandir' && deleteRoom(up, 'a').rooms.length === 0);
}

// ---------- moving rooms to recommended spots (VentaIQ only, no original to compare) ----------
// 40×60 ft north-facing 3 BHK (road on the north side), 'vastu' ground floor with kitchen↔living and pooja↔store
// swapped. Gains and verdicts are re-checked with computeResults on the moved floor; FIX holds the recorded result.
const FIX = {
  steps: "Living / Drawing:SE>N Pooja:NW>NE",
  spots: "[[{\"zone\":\"SE\",\"fx\":0.67,\"fy\":0.58}],[{\"zone\":\"N\",\"fx\":0.55,\"fy\":0.33},{\"zone\":\"NE\",\"fx\":0.67,\"fy\":0.42},{\"zone\":\"E\",\"fx\":0.88,\"fy\":0.55}],[]]",
  after: "88 Kitchen:SE:good Common toilet:S:ok Bedroom 1 (elders):SW:good Bath:SSW:good Dining:E:good Staircase:W:good Pooja:NE:good Living / Drawing:N:good Store:NW:ok Parking:NNE:bad" };
const north = planFromPlot({ ...defaultState(), plotPts: plotLL(RECT_40x60, 0) }, 0, '');
const nctx = { ...north.patch.genCtx, decl: 0 }, G = north.variants.find(v => v.key === 'vastu').floors[0];
const ix = name => G.rects.findIndex(r => r.name === name);
const broken = applyRoomMove(applyRoomMove(G, ix('Kitchen'), { kind: 'swap', target: ix('Living / Drawing') }), ix('Pooja'), { kind: 'swap', target: ix('Store') });
const floorRes = f => computeResults({ ...defaultState(), ...north.patch, W: nctx.W, D: nctx.D, rot: nctx.theta, img: { w: 1, h: 1 }, floorsData: [f], curFloor: 0, rooms: f.rooms, door: null });
const pts = f => floorRes(f).rooms.reduce((t, r) => t + roomPoints(r.type, r), 0);
ok('north 3 BHK: facing N, broken floor has bad rooms', zone16(north.patch.rot + 180) === 'N' && floorRes(broken).rooms.filter(r => r.fx === 'bad').length >= 3);
{
  let bad = [];
  broken.rects.forEach((r, i) => {
    const opts = roomMoveOptions(broken, i, nctx), rule = ruleOf(r.type), anyGood = opts.some(o => o.fx === 'good');
    opts.forEach((o, k) => {
      if (k && opts[k - 1].gain < o.gain) bad.push(`${r.name}: not sorted`);
      if (o.kind === 'move' && broken.open[o.target].centre) bad.push(`${r.name}: targets Brahmasthan`);
      if (!(anyGood ? rule.best : rule.ok).includes(o.zone)) bad.push(`${r.name}: zone ${o.zone} not ${anyGood ? 'best' : 'ok'}`);
      const after = applyRoomMove(broken, i, o), res = floorRes(after), mine = res.rooms[o.kind === 'swap' ? o.target : i];
      if (mine.type !== r.type || mine.fx !== o.fx || mine.z !== o.zone) bad.push(`${r.name}: verdict ${mine.fx}/${mine.z} vs option ${o.fx}/${o.zone}`);
      if (o.kind === 'swap' && (res.rooms[i].fx ?? undefined) !== o.otherFx) bad.push(`${r.name}: other verdict`);
      if (Math.abs(pts(after) - pts(broken) - o.gain) > 1e-6) bad.push(`${r.name}: gain ${o.gain} vs ${pts(after) - pts(broken)}`);
    });
  });
  ok('roomMoveOptions match computeResults (zones, verdicts, gains, order, no Brahmasthan)', !bad.length, bad.slice(0, 4).join('; '));
  ok('roomMoveOptions: stairs / parking never move', roomMoveOptions(broken, ix('Staircase'), nctx).length === 0 && roomMoveOptions(broken, broken.rects.findIndex(r => r.type === 'parking'), nctx).length === 0);
  const k = ix('Living / Drawing'), mv = applyRoomMove(broken, k, { kind: 'swap', target: ix('Kitchen') });
  ok('applyRoomMove is a pure copy (sizes stay, ids stay)', broken.rects[k].type === 'kitchen' && mv.rects[k].type === 'living' && mv.rects[k].w === broken.rects[k].w
    && mv.rooms[k].id === broken.rooms[k].id && mv.imageKey === null);
  const fixd = autoFixFloor(broken, nctx);
  ok('autoFixFloor improves and stops at no positive gain', fixd.steps.length > 0 && pts(fixd.floor) > pts(broken)
    && fixd.floor.rects.every((_, i) => !roomMoveOptions(fixd.floor, i, nctx).some(o => o.gain > 0)));
  ok('autoFixFloor maxSteps', autoFixFloor(broken, nctx, 1).steps.length === 1);
  check('autoFixFloor steps (recorded)', fixd.steps.map(s => `${s.room}:${s.from}>${s.to}`).join(' '), FIX.steps);
  check('autoFixFloor result (recorded)', `${floorRes(fixd.floor).score} ` + floorRes(fixd.floor).rooms.map(r => `${r.name}:${r.z}:${r.fx}`).join(' '), FIX.after);
}
{
  const up = { ...defaultState(), img: { w: 1, h: 1 }, center: BASE, W: 40, D: 60, unit: 'ft', rot: 0,
    rooms: [{ id: 'k', type: 'kitchen', name: 'Kitchen', fx: 0.2, fy: 0.2 }, { id: 'l', type: 'living', name: 'Living', fx: 0.8, fy: 0.8 }, { id: 'o', type: 'other', name: 'Hall', fx: 0.5, fy: 0.9 }] };
  const sp = [0, 1, 2].map(i => idealSpots(up, i)), bad = [];
  sp.forEach((list, i) => list.forEach(p => {
    const r = computeResults({ ...up, rooms: up.rooms.map((m, k) => (k === i ? { ...m, fx: p.fx, fy: p.fy } : m)) }).rooms[i];
    if (r.z !== p.zone || r.fx !== 'good' || p.fx < 0.02 || p.fx > 0.98 || p.fy < 0.02 || p.fy > 0.98) bad.push(`${up.rooms[i].name}@${p.zone}`);
  }));
  ok('idealSpots land in a best zone outside the Brahmasthan', !bad.length && sp[0].length === 1 && sp[1].length === 3 && sp[2].length === 0, bad.join(' '));
  check('idealSpots (recorded)', JSON.stringify(sp), FIX.spots);
}


// ---------- walls (VentaIQ only) ----------
{
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 56) }, 56, '');
  const W = g.patch.genCtx.W, D = g.patch.genCtx.D, f = g.variants[0].floors[0];
  const area = fl => [...fl.rects, ...fl.open].reduce((s, r) => s + r.w * r.h, 0);
  const walls = floorWalls(f);
  ok('walls found on a 3×3 floor', walls.length >= 4, `got ${walls.length}`);
  ok('walls are interior', walls.every(w => w.pos > (w.orient === 'v' ? f.B.x : f.B.y) + 1e-6 && w.pos < (w.orient === 'v' ? f.B.x + f.B.w : f.B.y + f.B.h) - 1e-6));
  const v = walls.find(w => w.orient === 'v');
  const moved = moveWall(f, v, v.pos + 2 / W, W, D);
  ok('wall move keeps the floor area', Math.abs(area(moved.floor) - area(f)) < 1e-9);
  ok('wall move grows the spaces before it', v.before.every(m => (m.kind === 'rect' ? moved.floor.rects : moved.floor.open)[m.i].w > (m.kind === 'rect' ? f.rects : f.open)[m.i].w));
  ok('wall move re-centres room markers', moved.floor.rooms.every((rm, i) => Math.abs(rm.fx - (moved.floor.rects[i].x + moved.floor.rects[i].w / 2)) < 1e-9) && moved.floor.rooms.every((rm, i) => rm.id === f.rooms[i].id));
  const far = moveWall(f, v, v.pos + 1, W, D);
  const minFt = Math.min(...v.after.map(m => (m.kind === 'rect' ? far.floor.rects : far.floor.open)[m.i].w * W));
  ok('wall move stops at the minimum size', minFt >= Math.min(WALL_MIN_FT.small, WALL_MIN_FT.open) - 1e-6 && far.pos < v.pos + 1, `min ${minFt.toFixed(2)} ft`);
  ok('wall move clears the image key', moved.floor.imageKey === null);
}


// ---------- 3D house (VentaIQ only) ----------
{
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 56) }, 56, '');
  const st = { ...defaultState(), ...g.patch, floorsData: g.variants[0].floors };
  const m = houseModel(st);
  ok('3D: one storey per floor', m && m.storeys.length === HOUSE.floors);
  ok('3D: storeys stacked 10 ft apart', m && Math.abs(m.storeys[1].y - 3.048) < 1e-9);
  const ground = m.storeys[0], mains = ground.walls.flatMap(w => w.openings).filter(o => o.kind === 'main');
  ok('3D: one main door on the ground floor', mains.length === 1 && m.storeys[1].walls.flatMap(w => w.openings).every(o => o.kind !== 'main'));
  ok('3D: walls get windows and room doors', ground.walls.some(w => w.openings.some(o => o.kind === 'window')) && ground.walls.some(w => w.openings.some(o => o.kind === 'door')));
  const w = ground.walls.find(x => x.openings.some(o => o.kind === 'door'));
  const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), solid = wallPieces(w).filter(p => p[2] === 0).reduce((t, p) => t + p[1] - p[0], 0);
  const gaps = w.openings.filter(x => x.bottom === 0).reduce((t, x) => t + x.width, 0);
  ok('3D: doors leave gaps in the wall', Math.abs(L - solid - gaps) < 1e-6, `solid ${solid.toFixed(2)} + gaps ${gaps.toFixed(2)} of ${L.toFixed(2)}`);
  ok('3D: every doorway clear of other walls', ground.walls.every(wl => wl.openings.filter(x => x.bottom === 0).every(x => {
    const ux2 = (wl.x2 - wl.x1) / Math.hypot(wl.x2 - wl.x1, wl.z2 - wl.z1), uz2 = (wl.z2 - wl.z1) / Math.hypot(wl.x2 - wl.x1, wl.z2 - wl.z1);
    return canWalk(ground, wl.x1 + ux2 * x.at, wl.z1 + uz2 * x.at);
  })));
  const o = w.openings.find(x => x.kind === 'door'), ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L;
  const dx = w.x1 + ux * o.at, dz = w.z1 + uz * o.at, sx = w.x1 + ux * Math.min(0.3, L / 4), sz = w.z1 + uz * Math.min(0.3, L / 4);
  ok('3D: you can walk through a door', canWalk(ground, dx, dz));
  ok('3D: you cannot walk through a solid wall', !canWalk(ground, sx, sz));
  const bed = ground.slabs.find(x => x.type === 'master_bedroom');
  ok('3D: room under a point', slabAt(ground, bed.x, bed.z)?.roomId === bed.roomId);
  ok('3D: north angle follows the plan rotation', m.northDeg === -st.rot);
  ok('3D: no model for uploaded plans', houseModel({ ...defaultState() }) === null);
}


// ---------- furniture (VentaIQ only) ----------
{
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const st = { ...defaultState(), ...g.patch, floorsData: g.variants[0].floors };
  const m = houseModel(st), ground = m.storeys[0];
  const S = { rot: st.rot, decl: 0 };
  // facing rules: bed front N/E (head S/W), stove front W (cook faces E), locker front N
  const faceOf = r => ['N', 'E', 'S', 'W'][Math.round(((r + st.rot) % 360 + 360) % 360 / 90) % 4];
  ok('furniture: bed faces north / east (head south / west)', ['N', 'E'].includes(faceOf(bestRotation('bed', S))));
  ok('furniture: stove front west (cook faces east)', faceOf(bestRotation('stove', S)) === 'W');
  ok('furniture: locker opens north', faceOf(bestRotation('safe', S)) === 'N');
  const bedroom = ground.slabs.find(x => x.type === 'master_bedroom');
  const tv = placeFurniture('tv', m, 0, bedroom.x + 0.2, bedroom.z + 0.2, S);
  const walls = [bedroom.x - bedroom.w / 2, bedroom.x + bedroom.w / 2].map(v => Math.abs(tv.x - v)).concat([bedroom.z - bedroom.d / 2, bedroom.z + bedroom.d / 2].map(v => Math.abs(tv.z - v)));
  ok('furniture: wall items snap to a wall', Math.min(...walls) < 0.2, `gap ${Math.min(...walls).toFixed(2)}`);
  const bed = placeFurniture('bed', m, 0, bedroom.x, bedroom.z, S, undefined, undefined, 'always'), f = footprint(bed);
  ok('furniture: stays inside its room', Math.abs(bed.x - bedroom.x) + f.hx <= bedroom.w / 2 + 1e-6 && Math.abs(bed.z - bedroom.z) + f.hz <= bedroom.d / 2 + 1e-6);
  ok('furniture: placed outside any room → null', placeFurniture('bed', m, 0, m.W, m.D, S) === null);
  const all = furnishHouse(m, S);
  ok('furniture: furnish puts a bed in every bedroom', ground.slabs.concat(m.storeys[1].slabs).filter(x => /bedroom/.test(x.type)).length === all.filter(x => x.kind === 'bed').length);
  ok('furniture: furnish puts a mandir in the pooja room', all.some(x => x.kind === 'mandir'));
  ok('furniture: the stove sits at the end of the kitchen counter', (() => { const c = all.find(x => x.kind === 'counter'), h = all.find(x => x.kind === 'stove'); return c && h && h.rot === c.rot && Math.hypot(h.x - c.x, h.z - c.z) > 0.5; })());
  ok('furniture: furnish is vastu-correct for beds', all.filter(x => x.kind === 'bed').every(x => checkFurniture(x, m, S).fx !== 'bad'));
  ok('furniture: furnish skips rooms already furnished', furnishHouse(m, S, all).length === 0);
  const turned = checkFurniture({ ...all.find(x => x.kind === 'bed'), rot: (bestRotation('bed', S) + 180) % 360 }, m, S);
  ok('furniture: a bed with its head to the north is flagged', turned.fx !== 'good');
  const ob = furnitureObstacles(all, 0)[0];
  ok('furniture: blocks walking', ob && !canWalk(ground, ob.x, ob.z, 0.25, [ob]) && canWalk(ground, ob.x, ob.z, 0.25, []) === canWalk(ground, ob.x, ob.z));
  const sofa1 = placeFurniture('sofa', m, 0, bedroom.x, bedroom.z, S, 0, 's1', 'never'), sofa2 = { ...sofa1, id: 's2', x: sofa1.x + 0.3 };
  ok('furniture: two sofas on top of each other clash', furnitureClash(sofa2, [sofa1, sofa2]) && !furnitureClash(sofa1, [sofa1]));
  const gap0 = wallClear(m, 0, bedroom, 0), backEdge = bedroom.z - bedroom.d / 2, f0 = footprint({ kind: 'wardrobe', rot: 180 });
  const farW = placeFurniture('wardrobe', m, 0, bedroom.x, backEdge + f0.hz + gap0 + SNAP_M + 0.3, S, 180);
  const nearW = placeFurniture('wardrobe', m, 0, bedroom.x, backEdge + f0.hz + gap0 + SNAP_M - 0.1, S, 180);
  ok('furniture: placed by hand it snaps to the wall only when close', Math.abs(nearW.z - (backEdge + f0.hz + gap0)) < 1e-6 && Math.abs(farW.z - (backEdge + f0.hz + gap0)) > 0.2);
  ok('furniture: clears an outer wall by its half thickness', [0, 1, 2, 3].map(i => wallClear(m, 0, bedroom, i)).some(g => g > 0.12) && [0, 1, 2, 3].every(i => wallClear(m, 0, bedroom, i) >= 0.02));
  ok('furniture: every kind has a size', Object.values(FURNITURE).every(d => d.w > 0 && d.d > 0 && d.h > 0));
}

// ---------- interior studio: library items in the 3D house (VentaIQ only) ----------
{
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const st = { ...defaultState(), ...g.patch, floorsData: g.variants[0].floors };
  const m = houseModel(st), ground = m.storeys[0], S = { rot: st.rot, decl: 0 };
  const room = ground.slabs.find(x => x.type === 'living') ?? ground.slabs.find(x => x.type === 'master_bedroom');
  const sofa = catalogItem('nv-arnold') ?? FURNITURE_CATALOG.find(c => c.model && c.kind === 'sofa');
  const it = placeItem(sofa, m, 0, room.x, room.z, S, 0, 'a');
  ok('studio: a library item keeps its catalog id and size', it.item === sofa.id && it.kind === sofa.kind && Math.abs(footprint(it).hx * 2 - sofa.size.w) < 1e-6);
  ok('studio: a library item stays inside its room', Math.abs(it.x - room.x) + footprint(it).hx <= room.w / 2 + 1e-6 && Math.abs(it.z - room.z) + footprint(it).hz <= room.d / 2 + 1e-6);
  ok('studio: its vastu check runs by kind', ['good', 'ok', 'bad'].includes(checkFurniture(it, m, S).fx));
  const wallC = FURNITURE_CATALOG.find(c => c.wall), onWall = placeItem(wallC, m, 0, room.x + 0.1, room.z + 0.1, S);
  const gaps = [room.x - room.w / 2, room.x + room.w / 2].map(v => Math.abs(onWall.x - v)).concat([room.z - room.d / 2, room.z + room.d / 2].map(v => Math.abs(onWall.z - v)));
  ok('studio: wall items snap to a wall and do not block walking', Math.min(...gaps) < 0.3 && furnitureObstacles([onWall], 0).length === 0);
  const rugC = FURNITURE_CATALOG.find(c => c.size.h < 0.05);
  ok('studio: a rug never clashes', !rugC || !furnitureClash({ ...placeItem(rugC, m, 0, it.x, it.z, S, 0, 'r') }, [it, placeItem(rugC, m, 0, it.x, it.z, S, 0, 'r')]));
  const hangC = FURNITURE_CATALOG.find(c => /chandelier/i.test(c.name));
  ok('studio: a chandelier hangs under the ceiling', !hangC || (Math.abs(dimsOf(hangC).lift + hangC.size.h - HANG_TOP) < 0.01 && dimsOf(hangC).solid === false));
  const copy = duplicateItem(it, m, S, [it], 'a2');
  ok('studio: duplicate goes next to it, clear of it', copy && copy.id === 'a2' && copy.item === it.item && !furnitureClash(copy, [it, copy]));
  const moved = moveItem(it, m, room.x + 0.4, room.z, S);
  ok('studio: move keeps the turn and the item', moved.rot === it.rot && moved.item === it.item && moved.id === it.id);
  ok('studio: turn by 90 swaps the footprint', (() => { const t = turnItem(it, m, 90, S); return t.rot === 90 && Math.abs(footprint(t).hx - footprint(it).hz) < 1e-6; })());
  ok('studio: facing a point snaps to 15°', facingTo({ x: 0, z: 0 }, 1, 0) === 90 && facingTo({ x: 0, z: 0 }, 0, -1) === 0 && facingTo({ x: 0, z: 0 }, 1, -1.1) === 45);
  ok('studio: lift is kept between floor and ceiling', liftItem(onWall, -9).lift === 0 && liftItem(onWall, 9).lift > 1.5 && liftable(onWall));
  ok('studio: a raised lamp no longer blocks the floor', (() => { const lamp = FURNITURE_CATALOG.find(c => /lamp/i.test(c.name)); if (!lamp) return true; const l = placeItem(lamp, m, 0, room.x, room.z, S); return liftable(l) && furnitureObstacles([liftItem(l, 0.6)], 0).length === 0; })());
  const other = replacements(sofa);
  ok('studio: replace offers the same category only', other.length > 0 && other.every(c => c.category === sofa.category && c.id !== sofa.id));
  const swapped = swapItem(it, other[0], m, S);
  ok('studio: replace keeps the place and id', swapped.id === it.id && swapped.item === other[0].id && swapped.kind === other[0].kind);
  ok('studio: suits its rooms', suits(sofa, 'living') && !suits(sofa, 'toilet') && suits(catalogItem('builtin-wc'), 'toilet') && !suits(catalogItem('builtin-wc'), 'living'));
  ok('studio: label from the catalog', itemLabel(it) === sofa.name && itemLabel({ kind: 'bed' }) === FURNITURE.bed.label);
  ok('studio: every catalog item has a size', FURNITURE_CATALOG.every(c => c.size.w > 0 && c.size.d > 0 && c.size.h > 0 && FURNITURE[c.kind]));
  ok('studio: old objects (no item) keep their kind size', footprint({ kind: 'bed', rot: 0 }).hx === FURNITURE.bed.w / 2);
}

// ---------- stairs + exterior (VentaIQ only) ----------
{
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 56) }, 56, '');
  const st = { ...defaultState(), ...g.patch, floorsData: g.variants[0].floors };
  const m = houseModel(st), stairs = m.storeys[0].slabs.find(x => x.type === 'staircase');
  const within = (p, sl) => p.boxes.every(b => {
    const hw = b.rot ? Math.max(b.w, b.d) / 2 : b.w / 2, hd = b.rot ? Math.max(b.w, b.d) / 2 : b.d / 2;
    return Math.abs(b.x - sl.x) + (b.rot ? 0 : hw) <= sl.w / 2 + 1e-6 && Math.abs(b.z - sl.z) + (b.rot ? 0 : hd) <= sl.d / 2 + 1e-6;
  });
  ok('stairs: 16–18 risers for a 10 ft storey', riserCount(3.048) >= 16 && riserCount(3.048) <= 18);
  const big = { x: 1, z: 2, w: 3.4, d: 4.6 }, p = stairPlan(big, true, 3.048);
  const treads = p.boxes.filter(b => b.part === 'tread'), top = Math.max(...treads.map(b => b.y + b.h / 2));
  ok('stairs: a roomy stair room gets a dog-leg', p.kind === 'dogleg', p.kind);
  ok('stairs: riser ≈ 0.17 m and tread 0.25–0.28 m', Math.abs(p.riser - 0.17) < 0.01 && p.tread >= 0.25 - 1e-9 && p.tread <= 0.28 + 1e-9, `${p.riser.toFixed(3)} / ${p.tread.toFixed(3)}`);
  ok('stairs: flights run along the longer side', p.along === 'z' && stairPlan({ ...big, w: 4.6, d: 3.4 }, true).along === 'x');
  ok('stairs: one tread per riser but the last (that one is the upper floor), plus the landing', treads.length === p.risers - 1);
  ok('stairs: the top tread is one riser below the upper floor', Math.abs(top - (3.048 - p.riser)) < 1e-6);
  ok('stairs: the landing is half way up', treads.some(b => Math.abs(b.y + b.h / 2 - Math.ceil(p.risers / 2) * p.riser) < 1e-6 && Math.abs(b.d - (big.d - 0.24)) > 0.5));
  ok('stairs: everything stays inside the room', within(p, big));
  ok('stairs: railings with posts and sloped handrails', p.boxes.some(b => b.part === 'post') && p.boxes.filter(b => b.part === 'rail' && b.rot).length === 2);
  const narrow = { x: 0, z: 0, w: 1.3, d: 5.6 }, q = stairPlan(narrow, true);
  ok('stairs: a narrow room gets one straight flight', q.kind === 'straight' && within(q, narrow) && q.boxes.filter(b => b.part === 'tread').length === q.risers - 1);
  ok('stairs: top storey gets a parapet, no steps', stairPlan(big, false).kind === 'parapet' && stairPlan(big, false).boxes.every(b => b.part === 'parapet'));
  ok('stairs: the designed house stair fits its room', !!stairs && within(stairPlan(stairs, true), stairs));

  ok('exterior: defaults when nothing is saved', JSON.stringify(exteriorOf(null)) === JSON.stringify(EXTERIOR_DEFAULT) && EXTERIOR_DEFAULT.roof === 'flat' && EXTERIOR_DEFAULT.parapet && EXTERIOR_DEFAULT.boundary && EXTERIOR_DEFAULT.gate && EXTERIOR_DEFAULT.garden && !EXTERIOR_DEFAULT.pool && EXTERIOR_DEFAULT.balconyRail === 'glass');
  ok('exterior: saved choices win over defaults', exteriorOf({ floorStone: {}, defaultStone: null, exterior: { ...EXTERIOR_DEFAULT, pool: true, roof: 'sloped' } }).pool === true);
  const side = plotFrontSide(m), gate = gateSpot(m);
  ok('exterior: gate on the side the main door faces', side === (m.door.nz > 0 ? 'bottom' : m.door.nz < 0 ? 'top' : m.door.nx > 0 ? 'right' : 'left') && gate.side === side);
  ok('exterior: gate on the plot edge and inside it', (gate.alongX ? Math.abs(Math.abs(gate.z) - m.D / 2) : Math.abs(Math.abs(gate.x) - m.W / 2)) < 1e-9 && Math.abs(gate.alongX ? gate.x : gate.z) + gate.width / 2 <= (gate.alongX ? m.W : m.D) / 2);
  const walls = boundaryPieces(m, gate), noGate = boundaryPieces(m, null);
  const len = ws => ws.reduce((t, b) => t + Math.max(b.w, b.d), 0);
  ok('exterior: boundary wall is split round the gate', walls.length === 5 && noGate.length === 4 && Math.abs(len(noGate) - len(walls) - gate.width) < 1e-6);
  ok('exterior: boundary wall stays on the plot', walls.every(b => Math.abs(b.x) + b.w / 2 <= m.W / 2 + 1e-9 && Math.abs(b.z) + b.d / 2 <= m.D / 2 + 1e-9));
  const pk = m.storeys[0].slabs.find(x => x.type === 'parking');
  ok('exterior: gate opens onto the parking', !pk || Math.abs((gate.alongX ? gate.x : gate.z) - (gate.alongX ? pk.x : pk.z)) < gate.width / 2);
  const B = builtBox(m), trees = treeSpots(m);
  const inBox = (b, x, z, r = 0) => Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r;
  ok('exterior: same plot, same garden', JSON.stringify(trees) === JSON.stringify(treeSpots(m)));
  ok('exterior: trees stay off the house and the parking', trees.length > 0 && trees.every(t => !inBox(B, t.x, t.z, 0.5) && (!pk || !inBox(pk, t.x, t.z, 0.5))), `${trees.length} trees`);
  ok('exterior: trees stay on the plot inside the boundary', trees.every(t => Math.abs(t.x) < m.W / 2 - BOUNDARY_T && Math.abs(t.z) < m.D / 2 - BOUNDARY_T));
  ok('exterior: trees keep off the walk to the main door', trees.every(t => {
    const d = m.door; if (!d) return true;
    return Math.abs(d.nz) > 0 ? !(Math.abs(t.x - d.x) < 0.8 && (t.z - d.z) * d.nz > 0) : !(Math.abs(t.z - d.z) < 0.8 && (t.x - d.x) * d.nx > 0);
  }));
  ok('exterior: trees not on top of each other', trees.every((a, i) => trees.every((b, j) => i === j || Math.hypot(a.x - b.x, a.z - b.z) >= 2.4 - 1e-9)));
  // A plot with room behind the house: the pool goes behind it, never in front.
  const box = (x, z, w, d) => ({ x, z, w, d });
  const toy = { W: 14, D: 24, northDeg: 0, door: { x: 0, z: 4, nx: 0, nz: 1 }, storeys: [
    { index: 0, name: 'G', y: 0, box: box(0, 0, 10, 8), walls: [], slabs: [
      { ...box(-2.5, 0, 5, 8), roomId: 'a', name: 'Living', type: 'living', outside: false },
      { ...box(2.5, 0, 5, 8), roomId: 'b', name: 'Kitchen', type: 'kitchen', outside: false },
      { ...box(-3, 7, 4, 5), roomId: 'p', name: 'Parking', type: 'parking', outside: true },
      { ...box(3, 7, 4, 5), roomId: 'l', name: 'Lawn', type: 'balcony', outside: true }] },
    { index: 1, name: 'F1', y: 3.048, box: box(0, 0, 10, 8), walls: [], slabs: [
      { ...box(-2.5, 0, 5, 8), roomId: 'c', name: 'Bedroom', type: 'bedroom', outside: false },
      { ...box(3.5, 2.5, 3, 3), roomId: 'd', name: 'Balcony', type: 'balcony', outside: false }] }] };
  const pool = poolSpot(toy);
  ok('exterior: pool behind the house', !!pool && pool.z + pool.d / 2 < -4 && pool.w >= 3 && pool.d >= 2, JSON.stringify(pool));
  ok('exterior: pool keeps off the boundary wall', !!pool && Math.abs(pool.x) + pool.w / 2 <= 7 - BOUNDARY_T - 0.6 + 1e-9 && pool.z - pool.d / 2 >= -12 + BOUNDARY_T + 0.6 - 1e-9);
  ok('exterior: no pool when there is no open ground', poolSpot({ ...toy, W: 10.6, D: 9 }) === null);
  ok('exterior: trees keep off the pool', treeSpots(toy, pool).every(t => !inBox(pool, t.x, t.z, 0.3)));
  const rails = balconyRails(toy);
  ok('exterior: a balcony gets railings on its open sides only', rails.length === 2 && rails.every(r => r.storey === 1 && Math.abs(r.y - (3.048 + 0.15)) < 1e-9));
  ok('exterior: no railing round a lawn', balconyRails({ ...toy, storeys: [toy.storeys[0]] }).length === 0);
  const toyFloors = { ...toy };
  ok('exterior: roof sits on the top storey walls', roofBox(toyFloors).y > 3.048 + 2.8 && roofBox(toyFloors).w === 10);
  const roof = hipRoof(8, 5, 1.2), P = i => roof.positions.slice(i * 3, i * 3 + 3);
  const normals = []; for (let i = 0; i < roof.indices.length; i += 3) {
    const [a, b, c] = [P(roof.indices[i]), P(roof.indices[i + 1]), P(roof.indices[i + 2])];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    normals.push({ n: [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], c: [(a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3] });
  }
  const outward = r => { const ns = []; for (let i = 0; i < r.indices.length; i += 3) {
    const Q = k => r.positions.slice(k * 3, k * 3 + 3), [a, b, c] = [Q(r.indices[i]), Q(r.indices[i + 1]), Q(r.indices[i + 2])];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], cx = (a[0] + b[0] + c[0]) / 3, cz = (a[2] + b[2] + c[2]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
    ns.push(cy < 1e-9 && a[1] === 0 && b[1] === 0 && c[1] === 0 ? n[1] < 0 : n[1] >= 0 && n[0] * cx + n[2] * cz >= -1e-9);
  } return ns.every(Boolean); };
  ok('exterior: hip roof faces point outwards (ridge along x)', normals.length === 8 && outward(roof));
  ok('exterior: hip roof faces point outwards (ridge along z)', outward(hipRoof(5, 8, 1.2)) && Math.max(...hipRoof(5, 8, 1.2).positions.filter((_, i) => i % 3 === 2)) === 4);
  ok('exterior: a square roof is a pyramid', (() => { const r = hipRoof(6, 6, 1); return r.positions[12] === r.positions[15] && r.positions[14] === r.positions[17]; })());
}

// ---------- uploaded plan → 3D (AI room boxes) ----------
{
  // AI answer: 3 rooms whose shared edges are a little off (as AI reads them), main door on the left wall.
  const ai = { road_side: 'left', main_door_found: true, main_door: [500, 100], rooms: [
    { name: 'Living', type: 'living', center: [300, 300], box: [100, 100, 500, 498] },
    { name: 'Kitchen', type: 'kitchen', center: [300, 700], box: [102, 503, 500, 900] },
    { name: 'Bedroom', type: 'master_bedroom', center: [700, 500], box: [497, 100, 900, 900] },
    { name: 'Dress', type: 'other', center: [800, 800], box: [750, 750, 850, 850] },
    { name: 'Bad box', type: 'toilet', center: [300, 300], box: [900, 900, 950, 950] },
  ] };
  const base = { ...defaultState(), crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, W: 30, D: 40, unit: 'ft' };
  const p = applyRooms(ai, false, base, 1);
  ok('upload 3D: room boxes come through in plan fractions', Math.abs(p.rooms[0].box.x) < 1e-9 && Math.abs(p.rooms[0].box.w - 0.4975) < 1e-6);
  ok('upload 3D: a box far from its room centre is dropped', p.rooms.find(r => r.name === 'Bad box') && !p.rooms.find(r => r.name === 'Bad box').box);
  const st = { ...base, ...p };
  const m = houseModel(st), g = m && m.storeys[0];
  ok('upload 3D: model is built from the boxes', !!m && m.storeys.length === 1);
  ok('upload 3D: a box inside a bigger room is left out', !!g && !g.slabs.some(x => x.name === 'Dress'));
  ok('upload 3D: near edges snap into one shared wall', !!g && g.slabs.filter(x => x.name === 'Living' || x.name === 'Kitchen').every(x => Math.abs((x.z + x.d / 2) - (g.slabs.find(y => y.name === 'Bedroom').z - g.slabs.find(y => y.name === 'Bedroom').d / 2)) < 1e-6));
  ok('upload 3D: plot size from the plan in feet', !!m && Math.abs(m.W - 30 * 0.3048) < 1e-6 && Math.abs(m.D - 40 * 0.3048) < 1e-6);
  const main = g && g.walls.flatMap(w => w.openings.filter(o => o.kind === 'main').map(() => w));
  ok('upload 3D: main door on the left wall', !!main && main.length === 1 && Math.abs(main[0].x1 - main[0].x2) < 1e-6 && main[0].x1 < 0);
  ok('upload 3D: walk starts outside the door (way out = left)', !!m && m.door.nx === -1 && m.door.nz === 0);
  ok('upload 3D: rooms keep their ids (floor stones per room)', !!g && g.slabs.every(x => x.roomId && p.rooms.some(r => r.id === x.roomId)));
  ok('upload 3D: no model without plan size', houseModel({ ...st, W: null }) === null);
  // G+1: the first floor's plan read on its own stacks on the ground floor.
  const firstAi = { floor_name: 'FIRST FLOOR', plot_box: [100, 100, 900, 900], rooms: [
    { name: 'Bed 2', type: 'bedroom', center: [300, 500], box: [100, 100, 500, 900] },
    { name: 'Lounge', type: 'living', center: [700, 500], box: [500, 100, 900, 900] },
  ] };
  const up = upperFromAI(firstAi, 'first', { key: 'k1', w: 1000, h: 1000 }, st, 7);
  ok('upload G+1: upper floor rooms keep boxes and get their own ids', up.rooms.length === 2 && up.rooms.every(r => r.box && r.id.startsWith('F-')) && !up.rooms.some(r => st.rooms.some(g2 => g2.id === r.id)), JSON.stringify(up.rooms.map(r => r.id)));
  ok('upload G+1: its crop is its own drawing', Math.abs(up.crop.x - 0.1) < 1e-9 && Math.abs(up.crop.w - 0.8) < 1e-9);
  const m2 = houseModel({ ...st, upper: [up] });
  ok('upload G+1: two storeys in 3D, first one up a storey', !!m2 && m2.storeys.length === 2 && m2.storeys[1].name === 'First' && m2.storeys[1].y > 0 && m2.storeys[1].slabs.some(x => x.name === 'Lounge'));
  const m3 = houseModel({ ...st, upper: [{ ...up, name: 'second' }, up] });
  ok('upload G+2: floors stack in order whatever order they were added', !!m3 && m3.storeys.map(x => x.name).join() === 'Ground,First,Second');
  ok('upload G+1: a floor AI could not box is left out', houseModel({ ...st, upper: [{ ...up, rooms: [] }] }).storeys.length === 1);
  ok('upload 3D: no model from dots only', houseModel({ ...st, rooms: st.rooms.map(({ box, ...r }) => r) }) === null);
  const z = zoomToSheet({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, { rooms: [{ name: 'A', type: 'other', center: [500, 500], box: [0, 0, 1000, 1000] }] });
  ok('upload 3D: zoomed boxes map back to the sheet', JSON.stringify(z.rooms[0].box) === JSON.stringify([500, 500, 1000, 1000]));
}

// ---------- AI size sanity + compass layers ----------
{
  const s0 = { ...defaultState(), img: { key: 'x', w: 1698, h: 2400 } };
  // plot box 0.911 × 0.439 of a 1698 × 2400 sheet = 1.47 : 1; AI wrote 60 × 4.
  const p = applyAI({ plot_width: 60, plot_depth: 4, unit: 'ft', plot_box: [170, 45, 609, 956], rooms: [] }, s0, 1);
  ok('AI size: a misread depth is taken from the outline shape', p.W === 60 && Math.abs(p.D - 40.8) < 0.2 && /check karo/.test(p.aiSizeNote));
  const q = applyAI({ plot_width: 40, plot_depth: 60, unit: 'ft', plot_box: [68, 93, 906, 855], rooms: [] }, { ...defaultState(), img: { key: 'x', w: 1600, h: 2160 } }, 1);
  ok('AI size: sizes that fit the shape are kept', q.W === 40 && q.D === 60 && q.aiSizeNote === '');
  const all = compassSvg(0, 0, 150, { decl: 0 }), noPadas = compassSvg(0, 0, 150, { decl: 0, hide: ['padas'] });
  ok('compass: hiding the pada ring makes the compass smaller', compassSpan(['padas']) === compassSpan() - 62 && noPadas.length < all.length);
  ok('compass: a hidden ring answers no hover, the ring that moved in does', compassHit(150 + 10, 0, { cx: 0, cy: 0, r0: 150, k: 1 }, 0, ['padas'])?.ring === 'pada' && compassHit(150 + 20, 0, { cx: 0, cy: 0, r0: 150, k: 1 }, 0, ['padas', 'codes'])?.ring === 'zone');
  ok('compass: nothing shown = nothing to hover', compassHit(160, 0, { cx: 0, cy: 0, r0: 150, k: 1 }, 0, ['padas', 'codes', 'zones', 'dirs', 'degrees']) === null);
}

// ---------- facade from a photo ----------
{
  // a two-storey box house, door on the +z side
  const box = { x: 0, z: 0, w: 10, d: 14 };
  const st = (i) => ({ index: i, name: `F${i}`, y: i * STOREY_M, slabs: [], walls: [], box });
  const m = { W: 12, D: 20, storeys: [st(0), st(1)], northDeg: 0, door: { x: 0, z: 7, nx: 0, nz: 1 } };
  const spec = {
    floors: 2, roof: 'flat', parapet: true, plaster: '#ffffff', accent: '#333333', wood: '#7a4a2a',
    cladding: { stone: 'granite_dark', where: 'ground_front' }, frames: [{ floor: 1, depth: 1.5, width: 0.8 }],
    balconies: [{ floor: 1, depth: 1.5, railing: 'glass' }], louvers: [{ side: 'left', from: 0, to: 1, width: 2 }],
    overhangs: [{ floor: 1, depth: 1, soffit: 'wood' }], towers: [{ side: 'right', from: 0, to: 1, width: 1, color: '#555555' }],
    stonePanels: [{ floor: 1, side: 'center', width: 2, stone: 'sandstone' }], planters: true, lights: true, glazing: 'large',
    gate: 'louver', boundary: 'louver', paving: 'stone', externalStair: false, description: 'test',
  };
  const parts = facadeParts(m, spec);
  const front = 7;
  ok('facade: every part sits on or in front of the front wall', parts.every(p => p.z + p.d / 2 >= front - 0.05));
  ok('facade: a projecting frame sticks out by its depth', parts.some(p => p.m === 'plaster' && Math.abs(p.z + p.d / 2 - (front + 1.5)) < 1e-6));
  ok('facade: louvers on the left of the street view (-x when the front faces +z)', parts.filter(p => p.m === 'accent' && p.h > 3).every(p => p.x < 0));
  ok('facade: the tower stands on the right (+x)', parts.some(p => p.m === 'tower' && p.x > 0));
  ok('facade: wood soffit under the overhang', parts.some(p => p.m === 'wood'));
  ok('facade: glass railing on the balcony', parts.some(p => p.m === 'glass' && p.h === 1.0));
  ok('facade: front yard paving reaches the plot edge', parts.some(p => p.m === 'paving' && Math.abs(p.z + p.d / 2 - 10) < 1e-6));
  ok('facade: floors the house lacks are skipped', facadeParts({ ...m, storeys: [st(0)] }, spec).every(p => p.y < STOREY_M + 1));
  const side = facadeParts({ ...m, door: { x: 5, z: 0, nx: 1, nz: 0 } }, spec);
  ok('facade: a front facing +x builds on the +x side', side.filter(p => p.m !== 'paving').every(p => p.x + p.w / 2 >= 5 - 0.05));
}

// ---------- sun + neighbourhood ----------
{
  const noon = sunPosition(26, 80, 12);
  ok('sun: equinox noon at 26° N is due south, about 64° high', Math.abs(noon.azimuth - 180) < 1 && Math.abs(noon.altitude - 64) < 1.5);
  const morning = sunPosition(26, 80, 7);
  ok('sun: 7 am rises in the east', morning.azimuth > 70 && morning.azimuth < 110 && morning.altitude > 0);
  ok('sun: 10 pm is night', sunPosition(26, 80, 22).altitude < 0 && daylight(sunPosition(26, 80, 22).altitude) === 0);
  const c = { lat: 26.58, lng: 74.85 }, to = toScene(c, 0);
  const north = to({ lat: 26.5801, lng: 74.85 });
  ok('neighbourhood: with the plan top facing north, north is -z', north.y < -10 && Math.abs(north.x) < 1e-6);
  const east = toScene(c, 90)({ lat: 26.58, lng: 74.8501 });
  ok('neighbourhood: plan top facing east puts east at -z', east.y < -9 && Math.abs(east.x) < 1e-3);
  const sq = (e, n, m) => { const P = (x, y) => ({ lat: c.lat + y / 110574, lng: c.lng + x / (111320 * Math.cos(c.lat * Math.PI / 180)) }); return [P(e - m, n - m), P(e + m, n - m), P(e + m, n + m), P(e - m, n + m)]; };
  const hood = neighbourhood(c, 0, [sq(0, 0, 6), sq(30, 0, 5), sq(500, 0, 5)], [{ g: [c, { lat: c.lat, lng: c.lng + 0.001 }], name: 'Main road', type: 'residential' }], { W: 12, D: 18 }, null);
  ok('neighbourhood: own house left out, near neighbour kept, far one dropped', hood.buildings.length === 1 && hood.buildings[0].h >= 4);
  ok('neighbourhood: roads come with a width', hood.roads.length === 1 && hood.roads[0].width === 5.5);
  // A neighbour footprint that a road runs over is left out (a house never stands on a road).
  const onRoadHood = neighbourhood(c, 0, [sq(40, 40, 5), sq(40, 60, 5)], [{ g: [{ lat: c.lat + 40 / 110574, lng: c.lng - 0.0005 }, { lat: c.lat + 40 / 110574, lng: c.lng + 0.001 }], name: 'Road', type: 'residential' }], { W: 12, D: 18 }, null);
  ok('neighbourhood: buildings on a road are dropped', onRoadHood.buildings.length === 1, String(onRoadHood.buildings.length));
  const tb = tileBlock(c, 160, 18);
  ok('neighbourhood: satellite block covers the plot', tb.nw.lat > c.lat && tb.se.lat < c.lat && tb.nw.lng < c.lng && tb.se.lng > c.lng);
}

// ---------- vastu doctor: remedies, element balance, mandala (VentaIQ only) ----------
{
  const Z16S = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'], D8S = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  // knowledge tables are complete
  ok('doctor: every room type has remedies and an element entry', Object.keys(ROOMS).every(t => ROOM_REMEDIES[t]?.length > 0 && t in ROOM_ELEMENT));
  const codes = ['N', 'E', 'S', 'W'].flatMap(sd => PADAS[sd].map((_, i) => `${sd}${i + 1}`));
  ok('doctor: all 32 padas have a remedy text', codes.length === 32 && codes.every(c => PADA_REMEDY[c]?.w?.length > 20));
  ok('doctor: bad padas name materials', codes.filter(c => PADAS[c[0]][+c.slice(1) - 1][2] === 'bad').every(c => PADA_REMEDY[c].m.length >= 1));
  ok('doctor: cut / extension remedies for all 8 directions', D8S.every(d => CUT_REMEDIES[d]?.length >= 2 && EXT_REMEDIES[d]?.length >= 1));
  ok('doctor: facing, element, ruler and metal for all 16 zones', Z16S.every(z => FACING_REMEDIES[z]?.remedies.length && ZONE_ELEMENT[z] && ZONE_RULER[z] && ZONE_METAL[z]) && BRAHMA_REMEDIES.length >= 3);
  // five elements
  ok('doctor: element cycles are permutations', new Set(Object.values(ELEMENT_FEEDS)).size === 5 && new Set(Object.values(ELEMENT_CONTROLS)).size === 5);
  ok('doctor: relation symmetric, every pair same / support / clash',
    ELEMENTS.every(a => ELEMENTS.every(b => elementRelation(a, b) === elementRelation(b, a) && (a === b) === (elementRelation(a, b) === 'same'))));
  ok('doctor: bridge is fed by the controller and feeds the controlled',
    ELEMENTS.every(a => ELEMENTS.every(b => { const m = bridgeElement(a, b); if (elementRelation(a, b) !== 'clash') return m === null; const [c, d] = ELEMENT_CONTROLS[a] === b ? [a, b] : [b, a]; return ELEMENT_FEEDS[c] === m && ELEMENT_FEEDS[m] === d; })));
  ok('doctor: water–fire bridge is air (green)', bridgeElement('water', 'fire') === 'air' && bridgeElement('fire', 'water') === 'air');
  check('doctor: colourElement', ['#ff0000', '#2e7d32', '#1565c0', '#f5f5f5', '#111111', '#e8d9b5', '#ffd600', '#8d6e63', 'nope'].map(colourElement),
    ['fire', 'air', 'water', 'space', 'water', 'earth', 'earth', 'earth', null]);
  check('doctor: finishElement', [{ kind: 'builtin', id: 'x', name: 'Absolute Black Granite' }, { kind: 'product', productId: 'p', name: 'Lakha Red' }, { kind: 'builtin', id: 'y', name: 'Makrana White' },
    { kind: 'builtin', id: 'z', name: 'Jaisalmer Yellow' }, { kind: 'paint', color: '#4caf50', name: 'Green' }, { kind: 'builtin', id: 'q', name: 'Plain' }, null].map(finishElement),
    ['water', 'fire', 'space', 'earth', 'air', null, null]);

  // zone spots land in their zone, inside the built box
  const zs = { ...defaultState(), W: 40, D: 60, unit: 'ft', rot: 236, decl: 1.5, floorsData: [{ B: { x: 0.1, y: 0.1, w: 0.8, h: 0.7 } }], curFloor: 0 };
  const zbad = Z16S.filter(z => { const p = zoneSpot(zs, z); return !p || zone16(bearingFrac(zs, p.fx, p.fy) - zs.decl) !== z || p.fx < 0.1 || p.fx > 0.9 || p.fy < 0.1 || p.fy > 0.8; });
  ok('doctor: zoneSpot is in its zone and in the built box', !zbad.length, zbad.join(','));
  ok('doctor: zoneSpot centre = built box centre', (c => Math.abs(c.fx - 0.5) < 1e-9 && Math.abs(c.fy - 0.45) < 1e-9)(zoneSpot(zs, 'centre')));

  // mandala
  const cnt = {};
  for (const row of MANDALA_GRID) for (const id of row) cnt[id] = (cnt[id] || 0) + 1;
  ok('mandala: 45 devtas, 81 cells all assigned', MANDALA_DEVTAS.length === 45 && MANDALA_GRID.flat().every(Boolean) && Object.values(cnt).reduce((a, b) => a + b, 0) === 81 && Object.keys(cnt).length === 45);
  ok('mandala: Brahma 9, inner 6 each, corner 2 each, outer 1 each',
    MANDALA_DEVTAS.every(d => cnt[d.id] === ({ brahma: 9, inner: 6, corner: 2, outer: 1 })[d.ring] && d.cells.length === cnt[d.id]));
  ok('mandala: outer ring follows the entrance padas (N1 Roga NW corner, E1 Shikhi NE, S1 Anil SE, W1 Pitra SW)',
    MANDALA_GRID[0][0] === 'N1' && MANDALA_GRID[0][7] === 'N8' && MANDALA_GRID[0][8] === 'E1' && MANDALA_GRID[8][8] === 'S1' && MANDALA_GRID[8][0] === 'W1' && MANDALA_GRID[1][0] === 'W8'
    && MANDALA_DEVTAS.find(d => d.id === 'E1').name === 'Shikhi');
  ok('mandala: Apa in the NE outer corner of the inner ring, Brahma in the middle', MANDALA_GRID[1][7] === 'apa' && MANDALA_GRID[2][6] === 'apavatsa' && MANDALA_GRID[4][4] === 'brahma' && MANDALA_GRID[4][7] === 'aryama');
  ok('mandala: 5 marma points (Brahma corners + centre)', MARMA_POINTS.length === 5 && MARMA_POINTS.some(m => m.x === 4.5 && m.y === 4.5 && m.lines.length === 2) && MARMA_POINTS.filter(m => m.lines.length === 3).length === 4);
  const B0 = { floorsData: [{ B: { x: 0.1, y: 0.2, w: 0.8, h: 0.6 } }], curFloor: 0 };
  const lay = (rot, decl = 0) => mandalaLayout({ ...B0, rot, decl });
  check('mandala: north side by rotation', [0, 40, 90, 180, 270, 316].map(r => lay(r).northSide), ['top', 'top', 'left', 'bottom', 'right', 'top']);
  const l90 = lay(90), nw90 = l90.toPlan(0, 0), ne90 = l90.toPlan(9, 0);
  ok('mandala: rot 90 → North row on the left, NE corner at the top-left', nw90.fx === 0.1 && Math.abs(nw90.fy - 0.8) < 1e-9 && ne90.fx === 0.1 && Math.abs(ne90.fy - 0.2) < 1e-9);
  ok('mandala: offset', Math.abs(lay(40).offset - 40) < 1e-9 && Math.abs(lay(316).offset + 44) < 1e-9 && Math.abs(lay(10, 12).offset + 2) < 1e-9);
  {
    // the NE corner of the mandala sits towards the North-East for any rotation
    const badRot = [0, 33, 90, 135, 200, 260, 300].filter(rot => {
      const st = { ...defaultState(), W: 40, D: 40, unit: 'ft', rot, decl: 0, floorsData: [{ B: { x: 0, y: 0, w: 1, h: 1 } }], curFloor: 0 };
      const p = mandalaLayout(st).toPlan(8.5, 0.5), b = bearingFrac(st, p.fx, p.fy);
      return Math.min(Math.abs(b - 45), 360 - Math.abs(b - 45)) > 46;
    });
    ok('mandala: NE corner lands towards the North-East', !badRot.length, badRot.join(','));
  }
  const mp = mandalaOnPlan({ ...B0, rot: 0, decl: 0 });
  ok('mandalaOnPlan: outlines, labels, marma and lines', mp.devtas.length === 45 && mp.devtas.every(d => d.outline.length >= 3) && mp.marma.length === 5 && mp.lines.length === 6
    && Math.abs(mp.devtas.find(d => d.id === 'brahma').label.fx - 0.5) < 1e-9 && Math.abs(mp.devtas.find(d => d.id === 'brahma').label.fy - 0.5) < 1e-9);

  // the doctor on test house A (uploaded plan: rooms as points)
  const docS = clone(rs), docR = computeResults(clone(rs)), doc = computeDoctor(docS, docR);
  ok('doctor: null without results', computeDoctor(defaultState(), null) === null);
  ok('doctor A: sorted by weight, habits last', doc.problems.length > 3 && doc.problems.slice(0, -1).every((p, i, a) => !i || a[i - 1].w >= p.w) && doc.problems.at(-1).kind === 'habits');
  const badRooms = docR.rooms.filter(r => r.fx === 'bad' && !r.centre).map(r => r.id), centreRooms = docR.rooms.filter(r => r.centre && r.fx === 'bad').map(r => r.id);
  ok('doctor A: one problem per bad room, Brahmasthan rooms as brahma', badRooms.every(id => doc.problems.some(p => p.kind === 'room' && p.roomId === id))
    && centreRooms.every(id => doc.problems.some(p => p.kind === 'brahma' && p.roomId === id)) && centreRooms.length > 0);
  ok('doctor A: every room / brahma problem has remedies with materials, element, ruler and a spot',
    doc.problems.filter(p => p.kind === 'room' || p.kind === 'brahma').every(p => p.remedies.length >= 3 && p.remedies.every(m => m.what && m.element && m.ruler && m.spot && [1, 2, 3].includes(m.priority))));
  ok('doctor A: uploaded plan → rearrange = ideal spots in a best zone', doc.problems.filter(p => p.kind === 'room').every(p => p.rearrange.every(x => x.kind === 'room-spot'
    && ruleOf(docR.rooms.find(r => r.id === p.roomId).type).best.includes(x.zone) && zone16(bearingFrac(docS, x.spot.fx, x.spot.fy) - docS.decl) === x.zone)));
  ok('doctor A: severe placements get priority 1 first', doc.problems.filter(p => p.severity === 'severe').every(p => p.remedies[0].priority === 1));
  ok('doctor A: remedy count', doc.remedyCount === doc.problems.reduce((t, p) => t + p.remedies.length, 0) && doc.remedyCount > 20);
  ok('doctor A: breakdown in 0–100', Object.values(doc.breakdown).every(v => v === null || (v >= 0 && v <= 100)) && doc.breakdown.overall === docR.score);
  // door: move it into a bad pada and the doctor offers good padas on the front wall
  {
    const st2 = { ...clone(rs) };
    const badSeg = computeResults(st2).front.find(sg => sg.fx === 'bad');
    st2.door = { fx: (badSeg.p0[0] + badSeg.p1[0]) / 2, fy: (badSeg.p0[1] + badSeg.p1[1]) / 2 };
    const r2 = computeResults(st2), d2 = computeDoctor(st2, r2), dp = d2.problems.find(p => p.kind === 'door');
    ok('doctor: bad door pada → door problem with pada remedy', r2.door.pada.fx === 'bad' && dp && dp.remedies[0].what === PADA_REMEDY[r2.door.pada.code].w && dp.remedies.every(m => m.spot));
    ok('doctor: door moves go to good padas', dp.rearrange.length > 0 && dp.rearrange.every(x => x.kind === 'door' && pada(bearingFrac(st2, x.spot.fx, x.spot.fy) - st2.decl).fx === 'good'));
    ok('doorMoves: nearest first', (() => { const m = doorMoves(st2, r2); const dd = x => Math.hypot(x.spot.fx - st2.door.fx, x.spot.fy - st2.door.fy); return m.length < 2 || dd(m[0]) <= dd(m[1]); })());
  }
  // plot shape problems
  {
    const s3 = { ...clone(rs), unit: 'm', W: 12, D: 18, door: null, plotPts: pL, shape: plotShape(pL, 0) }, r3 = computeResults(s3), d3 = computeDoctor(s3, r3);
    ok('doctor: every cut gets a cut problem with remedies', r3.shape.cuts.length > 0 && r3.shape.cuts.every(c => d3.problems.some(p => p.id === `cut:${c.d}` && p.remedies.length >= 3)));
    ok('doctor: no door → suggestions on the front wall', d3.problems.some(p => p.id === 'door' && p.rearrange.length > 0) || !r3.front.some(sg => sg.fx === 'good'));
  }
  // element balance with finishes
  {
    const rr = { rooms: [
      { id: 'k', type: 'kitchen', label: 'Kitchen', z: 'NE', centre: false }, { id: 'm', type: 'master_bedroom', label: 'Master', z: 'SW', centre: false },
      { id: 'p', type: 'pooja', label: 'Pooja', z: 'NE', centre: false }, { id: 't', type: 'toilet', label: 'Bath', z: 'N', centre: false }] };
    const eb = elementBalance({ design: { floorStone: { m: { kind: 'builtin', id: 'g', name: 'Absolute Black' } }, defaultStone: null, wallFinish: { p: { kind: 'paint', color: '#1565c0', name: 'Blue' } } } }, rr);
    ok('elementBalance: kitchen in NE and black floor in SW clash; blue pooja wall fits', eb.clashes.length === 2 && eb.clashes.some(c => c.roomId === 'k' && c.via === 'room' && c.bridge === 'air')
      && eb.clashes.some(c => c.roomId === 'm' && c.via === 'floor' && c.bridge === 'space') && eb.per.water.items === 3 && eb.rooms.fire === 1 && eb.score > 0 && eb.score < 100);
    ok('elementBalance: nothing to judge → null', elementBalance({}, { rooms: [] }).score === null);
  }
  // designed floor: room moves wired to roomMoveOptions
  {
    const ds = { ...defaultState(), ...north.patch, img: { w: 1, h: 1 }, floorsData: [broken], curFloor: 0, rooms: broken.rooms, door: null };
    const dr = computeResults(ds), dd = computeDoctor(ds, dr);
    const moves = dd.problems.flatMap(p => p.rearrange.filter(x => x.kind === 'room-move'));
    ok('doctor designed: room moves come from roomMoveOptions', moves.length > 0 && moves.every(x => JSON.stringify(roomMoveOptions(broken, x.roomIndex, nctx).slice(0, 3)).includes(JSON.stringify(x.option))));
  }
}

// ---------- builder tools (area, compliance, BOQ, drawings, DXF) ----------
{
  // A hand-made one-storey 20 × 30 ft house on a 30 × 50 ft plot, door on the road side (plan bottom).
  const f = (x) => x * FT;
  const box = { x: 0, z: f(5), w: f(20), d: f(30) }; // built area: x -10..10 ft, z -10..20 ft (plot z -25..25)
  const wall = (x1, z1, x2, z2, outer, openings = []) => ({ x1: f(x1), z1: f(z1), x2: f(x2), z2: f(z2), thick: outer ? 0.23 : 0.12, outer, openings });
  const door = { at: f(5), width: 0.9, bottom: 0, top: 2.1, kind: 'door' }, win = { at: f(5), width: 1.2, bottom: 0.9, top: 2.1, kind: 'window' };
  const main = { at: f(5), width: 1.2, bottom: 0, top: 2.3, kind: 'main' };
  const g = {
    index: 0, name: 'Ground', y: 0, box,
    slabs: [
      { x: 0, z: f(-2.5), w: f(20), d: f(15), roomId: 'a', name: 'Living', type: 'living', outside: false },
      { x: 0, z: f(12.5), w: f(20), d: f(15), roomId: 'b', name: 'Bed', type: 'bedroom', outside: false },
      { x: 0, z: f(-17.5), w: f(10), d: f(18), roomId: null, name: 'Parking', type: 'parking', outside: true },
    ],
    walls: [
      wall(-10, -10, 10, -10, true, [win]), wall(-10, 20, 10, 20, true, [main]), wall(-10, -10, -10, 20, true), wall(10, -10, 10, 20, true),
      wall(-10, 5, 10, 5, false, [door]),
    ],
  };
  const m = { W: f(30), D: f(50), storeys: [g], northDeg: 0, door: { x: f(-5), z: f(20), nx: 0, nz: 1 } };
  const st = { ...defaultState(), W: 30, D: 50, unit: 'ft', house: { ...defaultState().house, sb: { front: 5, back: 5, left: 5, right: 5 } }, design: { floorStone: { a: { kind: 'builtin', id: 'x', name: 'Makrana' } }, defaultStone: null, exterior: { ...EXTERIOR_DEFAULT } } };
  const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
  ok('builder: plot area from width × depth', plotAreaSqft(st).sqft === 1500 && plotAreaSqft({ ...st, shape: { sqft: 1400 } }).sqft === 1400);
  ok('builder: plot area of a metre plan', near(plotAreaSqft({ ...st, W: 10, D: 10, unit: 'm' }).sqft, 100 / (FT * FT), 1e-6));
  const a = areaStatement(m, st);
  ok('builder: built-up = outline', near(a.totalBuiltUp, 600, 1e-6) && near(a.footprintSqft, 600, 1e-6));
  const liv = a.storeys[0].rooms[0];
  // Living: left / right / front on the outline (9" → 4.5" each), back on an inner wall (4.5" → 2.25").
  ok('builder: carpet takes half of each bounding wall', near(liv.carpetW, 20 - OUTER_WALL_FT, 1e-6) && near(liv.carpetD, 15 - OUTER_WALL_FT / 2 - INNER_WALL_FT / 2, 1e-6), `${liv.carpetW} ${liv.carpetD}`);
  ok('builder: parking is outside (no carpet)', a.storeys[0].rooms[2].outside && a.storeys[0].rooms[2].carpetSqft === 0);
  ok('builder: coverage and FAR', near(a.coveragePct, 40, 1e-6) && near(a.far, 0.4, 1e-6) && near(a.openSqft, 900, 1e-6));
  ok('builder: parking spaces = parking area / one car space', a.parkingSpaces === Math.floor(180 / CAR_SPACE_SQFT) && parkingSpaces(m) === 1);
  ok('builder: height = storeys × 10 ft + parapet', near(a.heightFt, 10 + 0.9 / FT, 1e-6) && near(houseHeightFt(m, { ...EXTERIOR_DEFAULT, parapet: false }), 10, 1e-9));
  ok('builder: sloped roof adds its rise', houseHeightFt(m, { ...EXTERIOR_DEFAULT, roof: 'sloped' }) > 10);
  const sb = actualSetbacks(m);
  ok('builder: actual setbacks (front = road side)', near(sb.front, 5, 1e-6) && near(sb.back, 15, 1e-6) && near(sb.left, 5, 1e-6) && near(sb.right, 5, 1e-6), JSON.stringify(sb));
  const sbTop = actualSetbacks({ ...m, door: { x: 0, z: f(-10), nx: 0, nz: -1 } });
  ok('builder: setbacks turn with the front', near(sbTop.front, 15, 1e-6) && near(sbTop.back, 5, 1e-6));
  const law = defaultByeLaws(st);
  ok('builder: default bye-laws (60 %, FAR 1.75, house setbacks)', law.coverage === 60 && law.far === 1.75 && law.setbacks.front === 5);
  const ch = compliance(a, sb, law), by = k => ch.find(c => c.key === k);
  ok('builder: compliance passes within limits', ch.every(c => c.pass), JSON.stringify(ch.filter(c => !c.pass)));
  const ch2 = compliance(a, sb, { ...law, coverage: 30, setbacks: { ...law.setbacks, back: 20 }, parking: 2 });
  ok('builder: compliance fails over coverage / short setback / few cars', !ch2.find(c => c.key === 'coverage').pass && !ch2.find(c => c.key === 'back').pass && !ch2.find(c => c.key === 'parking').pass && by('far').kind === 'max');
  const q = boq(m, a, st.design, { steelKgPerSqft: 4, wastagePct: 5 });
  const H = 9.5 * FT;
  const holes = 1.2 * 1.2 + 1.2 * 2.3, inner = 0.9 * 2.1;
  const wallM3 = (2 * f(20) + 2 * f(30)) * H * 0.23 - holes * 0.23 + f(20) * H * 0.12 - inner * 0.12;
  ok('builder: wall volume net of openings', near(q.wallM3, wallM3, 1e-9), `${q.wallM3} vs ${wallM3}`);
  ok('builder: bricks ≈ 500 per m³ incl. parapet', q.bricks === Math.ceil((q.wallM3 + q.parapetM3) * BRICKS_PER_M3) && q.parapetM3 > 0);
  ok('builder: slab concrete per storey', q.slabs.length === 1 && near(q.slabs[0].m3, f(20) * f(30) * 0.15, 1e-9));
  ok('builder: steel = built-up × kg per sq ft', near(q.steelKg, 2400, 1e-6));
  const mk = q.flooring.find(x => x.stone === 'Makrana'), dflt = q.flooring.find(x => x.stone === DEFAULT_STONE_NAME);
  ok('builder: flooring grouped by stone, wastage added', mk && dflt && near(mk.sqft, liv.carpetSqft, 1e-9) && mk.orderSqft === Math.ceil(liv.carpetSqft * 1.05) && q.flooring.length === 2);
  ok('builder: stone name falls back to the default', stoneNameOf(null, 'a') === DEFAULT_STONE_NAME && stoneNameOf(st.design, 'a') === 'Makrana');
  ok('builder: door / window schedule', q.openings.length === 3 && q.openings.every(o => o.count === 1) && q.openings.some(o => o.kind === 'main'));
  const per = (r) => 2 * (r.carpetW + r.carpetD);
  ok('builder: skirting = room perimeters minus doors', near(q.skirtingRft, per(liv) + per(a.storeys[0].rooms[1]) - 2 * (0.9 / FT) - 1.2 / FT, 1e-6), `${q.skirtingRft}`);
  ok('builder: plaster both faces (outer walls: one inside, one outside)', q.plasterExtSqft > 0 && q.plasterIntSqft > q.plasterExtSqft);
  const lines = costLines(q, a, RATE_DEFAULTS), tot = costTotal(lines, a);
  ok('builder: cost total = sum of lines; per sq ft on built-up', near(tot.total, lines.reduce((s, l) => s + l.amount, 0), 1e-6) && near(tot.perSqft, tot.total / 600, 1e-9));
  ok('builder: one cost line per stone', lines.filter(l => l.key === 'stone').length === 2 && lines.find(l => l.stone === 'Makrana').rate === RATE_DEFAULTS.stoneDefault);
  ok('builder: stone rate by name', costLines(q, a, { ...RATE_DEFAULTS, stone: { Makrana: 250 } }).find(l => l.stone === 'Makrana').rate === 250);
  ok('builder: CSV quoting', toCsv([['a', 'b,c'], ['say "hi"', 1.234]]) === '﻿a,"b,c"\r\n"say ""hi""",1.23\r\n');
  ok('builder: ruler snaps to a near corner only', snapPoint({ x: 0.2, y: 0.1 }, [{ x: 0, y: 0 }], 0.5).x === 0 && snapPoint({ x: 2, y: 2 }, [{ x: 0, y: 0 }], 0.5).x === 2);
  ok('builder: snap targets include the built-area corners (feet)', snapTargets(m, g).some(p => near(p.x, 5, 1e-6) && near(p.y, 15, 1e-6)));
  const el = elevation(m, EXTERIOR_DEFAULT);
  ok('builder: elevation spans the house width', near(el.u0, -10, 1e-6) && near(el.u1, 10, 1e-6));
  ok('builder: elevation shows only the front wall openings', el.rects.filter(r => r.kind === 'door').length === 1 && el.rects.filter(r => r.kind === 'window').length === 0);
  ok('builder: elevation parapet and levels', el.rects.some(r => r.kind === 'parapet') && el.levels.length === 3 && near(el.top, 10 + 0.9 / FT, 1e-6));
  const sec = section(m, EXTERIOR_DEFAULT);
  ok('builder: section front to back', near(sec.u0, -20, 1e-6) && near(sec.u1, 10, 1e-6), `${sec.u0} ${sec.u1}`);
  ok('builder: section cuts the cross walls (door gap leaves a lintel)', sec.rects.filter(r => r.kind === 'cut').length >= 3 && sec.labels.map(l => l.text).join() === 'Living,Bed', sec.labels.map(l => l.text).join());
  const sl = elevation(m, { ...EXTERIOR_DEFAULT, roof: 'sloped' });
  ok('builder: sloped roof drawn as a hip outline', sl.polys.length === 1 && sl.polys[0].pts.length === 4);
  const dxf = floorDxf(m, 0, { plot: 'PLOT', title: 'Test' });
  const pairs = dxf.trim().split('\n');
  ok('dxf: even group / value lines, starts with SECTION, ends with EOF', pairs.length % 2 === 0 && pairs[1] === 'SECTION' && pairs[pairs.length - 1] === 'EOF');
  ok('dxf: R12 header, feet', /\n\$ACADVER\n {2}1\nAC1009\n/.test(dxf) && /\$INSUNITS\n 70\n2\n/.test(dxf));
  ok('dxf: layers table', ['WALLS', 'OPENINGS', 'TEXT', 'DIMENSIONS'].every(n => dxf.includes(`LAYER\n  2\n${n}\n`)));
  const wallLines = (dxf.match(/LINE\n {2}8\nWALLS\n/g) || []).length;
  // 2 plain outer walls: 2 faces each; 3 walls with an opening: 2 runs × 2 faces + 2 jambs.
  ok('dxf: wall faces broken at openings', wallLines === 2 * 2 + 3 * 6, `${wallLines}`);
  ok('dxf: room names and sizes as TEXT', dxf.includes('\nLIVING\n') && dxf.includes(`\n20' x 15'\n`));
  ok('dxf: non-ASCII text escaped', dxfText('Rasoi रसोई') === 'Rasoi \\U+0930\\U+0938\\U+094B\\U+0908');
  ok('dxf: empty document is valid', dxfDocument([], []).endsWith('  0\nEOF\n'));
  ok('dxf: file name', dxfFileName('Sharma ji / Plot 7', 1) === 'Sharma-ji-Plot-7-floor-1.dxf' && dxfFileName('  ', 0) === 'plan-floor-0.dxf');
  // A generated house end to end.
  const gp = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const gs = { ...defaultState(), ...gp.patch, floorsData: gp.variants[0].floors };
  const gm = houseModel(gs), ga = areaStatement(gm, gs);
  ok('builder: generated house — carpet < built-up < plot × floors', ga.totalCarpet > 0 && ga.totalCarpet < ga.totalBuiltUp && ga.totalBuiltUp < ga.plotSqft * HOUSE.floors);
  const gsb = actualSetbacks(gm);
  ok('builder: generated house keeps its setbacks', gsb.front >= HOUSE.sb.front - 0.5 && gsb.back >= HOUSE.sb.back - 0.5, JSON.stringify(gsb));
  const gq = boq(gm, ga, gs.design);
  ok('builder: generated house BOQ is positive', gq.bricks > 1000 && gq.concreteM3 > 0 && gq.flooring.length >= 1 && gq.openings.some(o => o.kind === 'main'));
  {
    // Herringbone in one room: its stone's order grows by that room's 10 % cutting wastage.
    const sl0 = gm.storeys[0].slabs.find(x => x.roomId && !x.outside && x.type !== 'open');
    const withHb = { ...gs.design, floorStone: {}, defaultStone: null, floorLaying: { [sl0.roomId]: { pattern: 'herringbone', tile: [0.15, 0.9], groutMm: 2, groutTone: 'light' } } };
    const q0 = boq(gm, ga, { floorStone: {}, defaultStone: null }), q1 = boq(gm, ga, withHb);
    const stone0 = q0.flooring.find(f => f.stone), stone1 = q1.flooring.find(f => f.stone === stone0.stone);
    ok('builder: herringbone adds its cutting wastage to the stone order', stone1.orderSqft > stone0.orderSqft && stone1.sqft === stone0.sqft, `${stone0.orderSqft} → ${stone1.orderSqft}`);
  }
  // ---------- structure (columns, beams, footings; IS 456 thumb rules) ----------
  {
    // Columns clear of every door / window opening, on every storey.
    const clearOfOpenings = (mm, s) => mm.storeys.every(st => st.walls.every(w => {
      const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L;
      return s.columns.every(c => {
        const dx = c.x - w.x1, dz = c.z - w.z1, t = dx * ux + dz * uz, off = Math.abs(dx * uz - dz * ux);
        return off > 0.2 || t < -0.2 || t > L + 0.2 || w.openings.every(o => Math.abs(t - o.at) >= o.width / 2 - 1e-6);
      });
    }));
    const s = structure(m), kinds = k => s.columns.filter(c => c.kind === k).length;
    ok('structure: 4 corner + 2 tee columns on the 20 × 30 ft house', kinds('corner') === 4 && kinds('tee') === 2, JSON.stringify(s.columns.map(c => c.kind)));
    // 15 ft halves of the long walls (4.57 m) and the 20 ft cross walls (6.1 m) each get one intermediate column.
    ok('structure: intermediate columns keep spans ≤ 4.5 m', kinds('mid') === 7 && s.beams.every(b => b.span <= STRUCT_DEFAULTS.maxSpanM + 1e-6), `${kinds('mid')} ${Math.max(...s.beams.map(b => b.span))}`);
    ok('structure: no column in a door or window', clearOfOpenings(m, s));
    const mDoor = { ...m, storeys: [{ ...g, walls: g.walls.map((w, i) => (i === 1 ? { ...w, openings: [{ ...main, at: f(10) }] } : w)) }] };
    const sDoor = structure(mDoor), front = sDoor.columns.filter(c => near(c.z, f(20), 1e-6) && c.kind === 'mid');
    ok('structure: a column due in the main door moves to its edge', clearOfOpenings(mDoor, sDoor) && front.length === 1 && near(Math.abs(front[0].x), 0.6 + 0.15, 1e-6), JSON.stringify(front.map(c => c.x)));
    ok('structure: grid names unique (letters across, numbers down)', new Set(s.columns.map(c => c.name)).size === s.columns.length && s.grid.x.map(x => x.label).join('') === 'ABC' && s.grid.z.length === 5);
    ok('structure: one storey → C1 230×300, 6-12, ties 8 @ 175', s.columnTypes.length === 1 && s.columnTypes[0].b === 230 && s.columnTypes[0].d === 300 && s.columnTypes[0].bars.n === 6 && s.columnTypes[0].ties.spacing === 175 && s.columns.every(c => c.type === 'C1' && c.top === 0));
    const area = g.box.w * g.box.d;
    ok('structure: tributary areas add up to the floor', near(s.columns.reduce((t, c) => t + c.tribM2, 0), area, 1e-6) && near(s.columns.reduce((t, c) => t + c.loadKn, 0), area * 12, 1e-6));
    ok('structure: footings ≥ 1.2 m in 150 mm steps, typed F1…', s.footingTypes.every((ft, i) => ft.type === `F${i + 1}` && ft.L >= 1.2 && near(ft.L / 0.15, Math.round(ft.L / 0.15), 1e-9)) && s.columns.every(c => c.footing));
    ok('structure: footing size from load / SBC', footingSide(300, 150) === 1.5 && footingSide(50, 150) === 1.2 && near(footingSide(1000, 150), 2.85, 1e-9) && footingDepth(1.5) === 300 && footingDepth(2.4) === 525);
    const soft = structure(m, { sbcKnM2: 60 });
    ok('structure: softer soil, bigger footings', soft.totals.footingsM3 > s.totals.footingsM3 && structure(m, { sbcKnM2: undefined }).opt.sbcKnM2 === 150);
    ok('structure: beam depth = span / 12 in 75 mm steps, ≥ 300', beamDepth(3) === 300 && beamDepth(4.5) === 375 && beamDepth(5.2) === 450);
    ok('structure: plinth beams 230 × 300 under the ground walls', s.beams.filter(b => b.level < 0).every(b => b.b === 230 && b.D === 300) && s.beams.filter(b => b.level < 0).length === s.beams.filter(b => b.level === 0).length && s.beamTypes.some(b => b.type === 'PB1') && s.beamTypes.some(b => b.type === 'B1'));
    ok('structure: column size by storeys', columnSize(2).d === 300 && columnSize(3).d === 380 && columnSize(4).b === 300 && columnBars(230, 380).n === 8 && columnBars(300, 450).n === 6 && columnBars(300, 450).dia === 16);
    ok('structure: 230×300 6-12 carries ≈ 750 kN factored', near(columnCapacityKn(230, 300, { n: 6, dia: 12 }), 774.3, 0.5), String(columnCapacityKn(230, 300, { n: 6, dia: 12 })));
    ok('structure: slab depth by short span', slabDepthFor(3.5) === 125 && slabDepthFor(4) === 150 && slabDepthFor(4.3) === 175);
    // Living / Bed are 15 ft (4.57 m) deep: past the 4.5 m span, so a beam across (or a column) is flagged.
    ok('structure: rooms past the span limit flagged', s.rooms.length === 2 && s.rooms.every(r => r.status === 'beam'), JSON.stringify(s.rooms));
    ok('structure: mid column on the cross wall is in the Brahmasthan', s.columns.filter(c => c.brahma).map(c => c.kind).join() === 'mid' && s.columns.filter(c => c.inRoom.length).length === 0);
    const t3 = { ...g, index: 1, y: STOREY_M }, m3 = { ...m, storeys: [g, t3, { ...g, index: 2, y: 2 * STOREY_M }] }, s3 = structure(m3);
    ok('structure: G+2 → columns run to the top, 230 × 380', s3.columns.every(c => c.top === 2 && c.b >= 230 && c.d >= 380) && near(s3.columns.reduce((t, c) => t + c.loadKn, 0), 3 * area * 12, 1e-6) && s3.totals.columnsM3 > 2.5 * s.totals.columnsM3);
    const m2 = { ...m, storeys: [g, { ...g, index: 1, y: STOREY_M, box: { ...g.box, d: f(15), z: f(12.5) }, walls: g.walls.filter((_, i) => i !== 0) }] };
    const s2 = structure(m2), low = s2.columns.filter(c => c.z < f(-1));
    ok('structure: columns under a smaller upper floor stop at the ground roof', low.length > 0 && low.every(c => c.top === 0) && s2.columns.some(c => c.top === 1));
    const steel = s.totals.steel;
    ok('structure: element steel adds up', near(steel.total, steel.columns + steel.beams + steel.plinth + steel.footings + steel.slabs, 1e-6) && steel.columns > 0 && steel.footings > 0);
    const sum = (xs, k) => xs.reduce((t, x) => t + x[k], 0);
    ok('structure: frame concrete = columns + beams + plinth + footings', near(s.totals.frameM3, sum(s.columnTypes, 'concreteM3') + sum(s.beamTypes, 'concreteM3') + s.totals.footingsM3, 1e-9));
    ok('builder: BOQ concrete = slabs + frame, PCC apart', near(q.concreteM3, q.slabs[0].m3 + q.frame.totals.frameM3, 1e-9) && near(q.pccM3, s.totals.pccM3, 1e-9) && q.concreteCement > (q.slabs[0].m3 * 1.54) / 5.5 / (0.05 / 1.44));
    const gs3 = structure(gm);
    ok('structure: generated house — spans ≤ 4.5 m, no column in an opening, every column on a footing', gs3.beams.every(b => b.span <= 4.5 + 1e-6) && clearOfOpenings(gm, gs3) && gs3.columns.every(c => c.footing && c.type), `${Math.max(...gs3.beams.map(b => b.span))}`);
  }
  ok('builder: generated house DXF opens per storey', gm.storeys.every((_, i) => floorDxf(gm, i).endsWith('EOF\n')));
  ok('builder: generated house section has every storey', section(gm, EXTERIOR_DEFAULT).rects.filter(r => r.kind === 'slab').length === gm.storeys.length);

  // ---------- engineering (electrical, plumbing, false ceiling, furniture, project plan) ----------
  {
    const rp = roomElecPoints('living', 300);
    ok('eng: big living gets a light per 60 sq ft and a fan per 150 sq ft', rp.light === 5 && rp.fan === 2 && rp.ac === 1 && rp.tv === 1);
    ok('eng: small room keeps its minimum points', roomElecPoints('bedroom', 80).light === 2 && roomElecPoints('bedroom', 80).fan === 1 && roomElecPoints('toilet', 40).s16 === 1);
    const el = electrical(m, a);
    ok('eng: one point row per room', el.rooms.length === 3 && el.rooms.map(r => r.name).join() === 'Living,Bed,Parking');
    ok('eng: 16 A / AC points each get a circuit', el.circuits.power === el.totals.s16 + el.totals.ac && el.circuits.power === 3, JSON.stringify(el.circuits));
    ok('eng: MCB per circuit + main, one RCCB, one earth pit', el.mcb === el.circuits.light + el.circuits.socket + el.circuits.power + 1 && el.rccb === 1 && el.earthPits === 1);
    ok('eng: DB keeps 20 % spare ways', el.dbWays >= Math.ceil((el.mcb - 1) * 1.2));
    ok('eng: wire coils of 90 m', el.wires.filter(w => w.sqmm != null).every(w => w.coils === Math.ceil(w.m / COIL_M - 1e-9)) && el.wires.some(w => w.key === 'light' && w.sqmm === 1.5) && el.wires.some(w => w.key === 'power' && w.sqmm === 4));
    ok('eng: main cable 6 or 10 mm² by demand', el.mainSqmm === (el.demandKw > 5 ? 10 : 6) && el.wires.find(w => w.key === 'main').sqmm === el.mainSqmm);
    ok('eng: bedroom gets a bedside board', el.rooms.find(r => r.name === 'Bed').boards === 2 && el.rooms.find(r => r.name === 'Living').boards === 1);
    const ge = electrical(gm, ga);
    ok('eng: generated house — finite wiring, conduit and points', ge.wires.every(w => w.m > 0 && Number.isFinite(w.m)) && ge.conduitM > 0 && ge.pointCount > 20, JSON.stringify(ge.wires));
    const pl = plumbing(gm, ga, gs.design);
    const toilets = gm.storeys.flatMap(st => st.slabs.filter(sl => sl.type === 'toilet' && !sl.outside)).length;
    const beds = gm.storeys.flatMap(st => st.slabs.filter(sl => ['master_bedroom', 'bedroom', 'kids_bedroom', 'guest_bedroom'].includes(sl.type))).length;
    ok('eng: one WC / basin / shower / geyser per toilet', pl.sanitary.wc === toilets && pl.sanitary.basin === toilets && pl.sanitary.geyser === toilets && toilets > 0);
    ok('eng: people = bedrooms × 2 + 1, tanks from 135 L / day', pl.people === beds * 2 + 1 && pl.ohTankL >= pl.people * LPCD && pl.sumpL === Math.ceil((pl.people * LPCD * 2) / 1000) * 1000, `${pl.people} ${pl.ohTankL} ${pl.sumpL}`);
    ok('eng: pipes, fittings and chambers', pl.cpvcM > 0 && pl.soilM > 0 && pl.wasteM > 0 && pl.cpvcFittings === Math.ceil(pl.cpvcM / 1.5 - 1e-9) && pl.chambers >= 2);
    ok('eng: sewer when the plan has no septic tank', pl.disposal === (gm.storeys.some(st => st.slabs.some(sl => sl.type === 'septic')) ? 'septic' : 'sewer'));
    const objs = Array.from({ length: toilets + 2 }, (_, i) => ({ id: `w${i}`, kind: 'wc', storey: 0, x: 0, z: 0, rot: 0 }));
    ok('eng: placed WCs count when more than the toilets', plumbing(gm, ga, { ...gs.design, floorStone: {}, defaultStone: null, objects: objs }).sanitary.wc === toilets + 2);
    const tq = ceilingQty('plain', 10, 10);
    ok('eng: plain ceiling — board +10 %, 1 downlight per 25 sq ft, section at 1.5 ft + channel at 4 ft', Math.abs(tq.boardSqft - 110) < 1e-9 && tq.downlights === 4 && Math.abs(tq.sectionRft - (100 / 1.5 + 25)) < 1e-9 && tq.ledRft === 0 && tq.perimeterRft === 40);
    ok('eng: cove LED set 1.5 ft in from the walls', ceilingQty('cove', 20, 15).ledRft === 58 && ceilingQty('none', 20, 15).boardSqft === 0);
    const cp = ceilingPlan(m, a, st.design);
    ok('eng: suggested ceilings (living cove, bedroom plain), parking left out', cp.rooms.length === 2 && cp.rooms[0].kind === CEILING_SUGGEST.living && cp.rooms[1].kind === 'plain' && cp.rooms.every(r => r.suggested));
    const cp2 = ceilingPlan(m, a, { ...st.design, ceiling: { a: { kind: 'none' }, b: { kind: 'coffered' } } });
    ok('eng: saved ceiling choice wins over the suggestion', cp2.rooms[0].kind === 'none' && !cp2.rooms[0].suggested && cp2.bySqft.coffered > 0 && cp2.bySqft.cove === 0 && cp2.sqft === cp2.rooms[1].sqft);
    const fdesign = { floorStone: {}, defaultStone: null, objects: [
      { id: '1', kind: 'bed', storey: 0, x: 0, z: 0, rot: 0 }, { id: '2', kind: 'bed', storey: 0, x: 1, z: 0, rot: 0 },
      { id: '3', kind: 'sofa', storey: 0, x: 2, z: 0, rot: 0 }, { id: '4', kind: 'wc', storey: 0, x: 3, z: 0, rot: 0 }, { id: '5', kind: 'nonsense', storey: 0, x: 3, z: 0, rot: 0 },
    ] };
    const fs = furnitureSchedule(fdesign);
    ok('eng: furniture schedule counts by kind (unknown kinds skipped)', fs.length === 3 && fs[0].kind === 'bed' && fs[0].count === 2 && fs.find(f => f.kind === 'wc').bath);
    ok('eng: rates merged into the cost rates', RATE_DEFAULTS.elecPoint === ENG_RATE_DEFAULTS.elecPoint && RATE_DEFAULTS.brick === 9);
    const eg = engineering(m, a, fdesign), el2 = engineeringCostLines(eg, RATE_DEFAULTS);
    const furn = el2.filter(l => l.key === 'furniture');
    ok('eng: furniture cost lines skip bath ware (costed as sanitary)', furn.length === 2 && furn.find(l => l.item === 'bed').amount === 2 * FURNITURE_RATES.bed);
    ok('eng: furniture rate override', engineeringCostLines(eg, { ...RATE_DEFAULTS, furniture: { bed: 50000 } }).find(l => l.item === 'bed').amount === 100000);
    ok('eng: cost lines cover electrical points and ceilings; no zero lines', el2.some(l => l.key === 'elecPoint' && l.qty === eg.elec.pointCount) && el2.some(l => l.key === 'ceilCove') && el2.every(l => l.qty > 0));
    const tot2 = costTotal([...lines, ...el2], a);
    ok('eng: total grows with the engineering lines', tot2.total > tot.total);
    const plan = projectPlan(gm, ga, 500, 1e7);
    const frames = plan.phases.filter(p => p.key === 'frame');
    ok('eng: one columns + slab phase per storey, in order', frames.length === gm.storeys.length && frames.every((f, i) => i === 0 || f.start === frames[i - 1].end));
    ok('eng: phases have positive weeks, total = last end', plan.phases.every(p => p.weeks >= 1 && p.end === p.start + p.weeks && p.start >= 0) && plan.totalWeeks === Math.max(...plan.phases.map(p => p.end)) && plan.phases[plan.phases.length - 1].key === 'handover');
    ok('eng: brickwork overlaps the upper slabs; painting after flooring', (() => {
      const ph = k => plan.phases.find(p => p.key === k);
      return ph('brickwork').start < frames[frames.length - 1].end && ph('painting').start >= ph('flooring').end && ph('plaster').start >= ph('roughin').end;
    })());
    const pctSum = plan.payments.reduce((s, p) => s + p.pct, 0), amtSum = plan.payments.reduce((s, p) => s + p.amount, 0);
    ok('eng: payments sum to 100 % of the cost', Math.abs(pctSum - 100) < 1e-9 && Math.abs(amtSum - 1e7) < 1e-3 && plan.payments.filter(p => p.key === 'slab').length === gm.storeys.length, `${pctSum}`);
    ok('eng: payment weeks never go back', plan.payments.every((p, i) => i === 0 || p.week >= plan.payments[i - 1].week) && plan.payments[0].pct === PAYMENT_PCT.advance);
    ok('eng: no false ceiling phase without ceilings', !projectPlan(gm, ga, 0, 1).phases.some(p => p.key === 'ceiling') && plan.phases.some(p => p.key === 'ceiling'));
    ok('eng: a bigger house takes longer', projectPlan(gm, ga, 0, 1).totalWeeks > projectPlan(m, a, 0, 1).totalWeeks);
  }
}

{
  // AI roads that cross the house are cut around it; a clear road stays whole.
  const through = clipRoad([{ x: -50, y: 0 }, { x: 50, y: 0 }], 6, 5, 7, null);
  ok('hood: road through the house is split in two', through.length === 2 && through.every(r => r.every(p => Math.abs(p.x) >= 8)), JSON.stringify(through.map(r => r.length)));
  const clear = clipRoad([{ x: -50, y: 20 }, { x: 50, y: 20 }], 6, 5, 7, null);
  ok('hood: road clear of the house stays one piece', clear.length === 1 && clear[0].length === 2);
  const diag = clipRoad([{ x: -7, y: -30 }, { x: -7, y: 30 }], 6, 5, 7, null);
  ok('hood: road grazing the house is cut there', diag.length === 2);
}

{
  // Doors and windows picked per room side.
  const gp = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const gs = { ...defaultState(), ...gp.patch, floorsData: gp.variants[0].floors };
  const f0 = gs.floorsData[0];
  // A ground-floor room with an automatic window in an outer wall.
  const rid = f0.rooms.map(m => m.id).find(id => roomOpenings(gs, 0, id).some(x => x.outer && x.openings.some(o => o.type === 'window')));
  const sides = roomOpenings(gs, 0, rid);
  ok('openings: a room shows its walls (auto openings)', sides.length >= 3 && sides.every(x => !x.picked) && sides.some(x => x.openings.length), JSON.stringify(sides.map(x => [x.side, x.outer, x.openings.length])));
  const outer = sides.find(x => x.outer && x.openings.some(o => o.type === 'window'));
  ok('openings: an outer wall has an automatic window', !!outer);
  const holes = m => m.storeys[0].walls.reduce((a, w) => a + w.openings.length, 0);
  const base = houseModel(gs), n0 = holes(base);
  const withGlass = { ...gs, design: { floorStone: {}, defaultStone: null, openings: { [openingKey(0, rid, outer.side)]: [{ type: 'glass', at: 0.3, w: 1.8 }, { type: 'ventilator', at: 0.8, w: 0.6 }] } } };
  const m1 = houseModel(withGlass);
  const glass = m1.storeys[0].walls.flatMap(w => w.openings).filter(o => o.type === 'glass');
  ok('openings: picked glass door is built with glass, to the floor', glass.length === 1 && glass[0].glass && glass[0].bottom === 0 && Math.abs(glass[0].width - 1.8) < 1e-6);
  ok('openings: picked ventilator sits high', m1.storeys[0].walls.flatMap(w => w.openings).some(o => o.type === 'ventilator' && o.bottom === OPENING_TYPES.ventilator.bottom));
  ok('openings: picking replaces the automatic window (one more hole)', holes(m1) === n0 + 1, `${n0} → ${holes(m1)}`);
  const plain = { ...gs, design: { floorStone: {}, defaultStone: null, openings: { [openingKey(0, rid, outer.side)]: [] } } };
  ok('openings: an empty list makes a plain wall', holes(houseModel(plain)) === n0 - 1);
  const back = roomOpenings(withGlass, 0, rid).find(x => x.side === outer.side);
  ok('openings: the editor reads the picks back', back.picked && back.openings.length === 2);
  const inner = sides.find(x => !x.outer && x.openings.length);
  if (inner) {
    const shut = { ...gs, design: { floorStone: {}, defaultStone: null, openings: { [openingKey(0, rid, inner.side)]: [] } } };
    ok('openings: closing an inner door on one side shuts the shared wall', holes(houseModel(shut)) < n0, `${n0} → ${holes(houseModel(shut))}`);
  }
}

{
  // Laying patterns cover their repeat exactly once (no gaps, no overlaps) for every tile size.
  for (const pattern of ['straight', 'diagonal', 'brick', 'herringbone']) {
    for (const { key, tile } of TILE_SIZES) {
      const p = patternTiles({ pattern, tile });
      const A = p.period[0] * p.period[1], c = coveredArea(p);
      ok(`tiles: ${pattern} ${key} covers its repeat once`, Math.abs(c - A) < 1e-9, `${c} vs ${A}`);
    }
  }
  const hb = patternTiles({ pattern: 'herringbone', tile: [0.15, 0.9] });
  ok('tiles: herringbone planks are 1 : 2', hb.tiles.every(([, , w, h]) => Math.abs(Math.max(w, h) / Math.min(w, h) - 2) < 1e-9));
}

{
  // A road read through the plot is moved alongside it, whole; a clear road is left alone.
  const plotSq = [{ x: -6, y: -10 }, { x: 6, y: -10 }, { x: 6, y: 10 }, { x: -6, y: 10 }];
  const through = keepOffPlot([{ x: -5, y: -120 }, { x: -5, y: 120 }], 6, 5, 9, plotSq);
  ok('hood: road through the plot moves to its nearer side', through.every(p => p.x <= -6 - 3 - 2.2 + 1e-6) && through.length === 2, JSON.stringify(through));
  const clearRoad = [{ x: -30, y: -120 }, { x: -30, y: 120 }];
  ok('hood: road clear of the plot stays put', keepOffPlot(clearRoad, 6, 5, 9, plotSq) === clearRoad);
  // Google Roads: one segment listed per direction becomes one road; its two halves join.
  const ll = (n, e) => ({ latitude: 26.5 + n / 111320, longitude: 74.8 + e / (111320 * Math.cos(26.5 * Math.PI / 180)) });
  const snapped = [0, 10, 20].flatMap(n => [{ placeId: 'a', location: ll(n, 0) }, { placeId: 'a2', location: ll(n, 0.5) }])
    .concat([30, 40, 50].map(n => ({ placeId: 'b', location: ll(n, 0) })));
  const rs = snappedToRoads(snapped);
  ok('hood: Google road pieces dedupe and join into one line', rs.length === 1 && rs[0].g.length === 6, JSON.stringify(rs.map(r => r.g.length)));
  // No mapped road at the front: a street is drawn along it, off the plot.
  const hood = neighbourhood({ lat: 26.5, lng: 74.8 }, 0, [], [], { W: 10, D: 16 }, null, 90, { x: 0, y: 1, gap: 0, width: 6, forced: false });
  ok('hood: a street is drawn along the front when none is mapped', hood.roads.length === 1 && hood.roads[0].pts.every(p => p.y > 8 + 3 + 1.7), JSON.stringify(hood.roads[0]?.pts[0]));
  // A house set back 9 m on a lane: the street is 9 m further out, and a lane joins it to the plot.
  const back = neighbourhood({ lat: 26.5, lng: 74.8 }, 0, [], [], { W: 10, D: 16 }, null, 90, { x: 0, y: 1, gap: 9, width: 6, forced: true });
  ok('hood: road set back by the user, joined by a lane', back.roads.length === 2 && back.roads[0].pts.every(p => p.y > 8.5 + 9 + 1.7) && back.roads[1].name === 'lane', JSON.stringify(back.roads.map(r => r.name)));
  // A mapped road along the left side of the plot is found as a road front (and no street is invented).
  const mapped = [{ g: [{ lat: 26.5 - 60 / 111320, lng: 74.8 - 10 / (111320 * Math.cos(26.5 * Math.PI / 180)) }, { lat: 26.5 + 60 / 111320, lng: 74.8 - 10 / (111320 * Math.cos(26.5 * Math.PI / 180)) }], name: 'r', type: 'residential' }];
  const side = neighbourhood({ lat: 26.5, lng: 74.8 }, 0, [], mapped, { W: 10, D: 16 }, null, 90, { x: 0, y: 1, gap: 0, width: 6, forced: false });
  ok('hood: a mapped road along the west side is a road front; nothing invented', side.fronts.length === 1 && Math.abs(side.fronts[0].bearing - 270) < 1 && side.roads.length === 1, JSON.stringify(side.fronts));
}

{
  // Architectural details of a generated house.
  const gp = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const gm = houseModel({ ...defaultState(), ...gp.patch, floorsData: gp.variants[0].floors });
  const det = archDetails(gm), count = k => det.filter(d => d.kind === k).length;
  ok('details: corner pillars on every storey', gm.storeys.every(st => det.some(d => d.kind === 'pillar' && d.storey === st.index)));
  ok('details: plinth on the ground floor only', count('plinth') > 0 && det.filter(d => d.kind === 'plinth').every(d => d.storey === 0));
  const outerHoles = gm.storeys.flatMap(st => st.walls.filter(w => w.outer).flatMap(w => w.openings)).length;
  ok('details: a sunshade over every outside opening', count('chajja') === outerHoles, `${count('chajja')} vs ${outerHoles}`);
  ok('details: one main door leaf', count('door') === 1);
  const innerDoors = gm.storeys.flatMap(st => st.walls.filter(w => !w.outer).flatMap(w => w.openings.filter(o => o.kind === 'door' && !o.glass))).length;
  ok('details: an open leaf in every inner door', count('innerdoor') === innerDoors && innerDoors > 0, `${count('innerdoor')} vs ${innerDoors}`);
  ok('details: skirting never crosses a doorway', det.filter(d => d.kind === 'skirting').every(d => d.w > 0.04));
  const pc = porchOf(gm);
  ok('details: portico stands outside the main door, columns either side', !!pc && pc.columns.every(c => (c.x - gm.door.x) * gm.door.nx + (c.z - gm.door.z) * gm.door.nz > 1) && Math.hypot(pc.columns[0].x - pc.columns[1].x, pc.columns[0].z - pc.columns[1].z) > 2);
  const furnished = furnishHouse(gm, { rot: 0, decl: 0 });
  // No solid piece of furniture stands in a wall (every variant of the generated house, every rotation of the plot).
  const inWall = (mm, items) => items.filter(it => FURNITURE[it.kind].solid).flatMap(it => {
    const fp = footprint(it);
    return mm.storeys[it.storey].walls.filter(w => {
      const hz = Math.abs(w.z1 - w.z2) < 1e-6, t = w.thick / 2;
      const x0 = Math.min(w.x1, w.x2) - (hz ? 0 : t), x1 = Math.max(w.x1, w.x2) + (hz ? 0 : t), z0 = Math.min(w.z1, w.z2) - (hz ? t : 0), z1 = Math.max(w.z1, w.z2) + (hz ? t : 0);
      return Math.min(it.x + fp.hx, x1) - Math.max(it.x - fp.hx, x0) > 0.005 && Math.min(it.z + fp.hz, z1) - Math.max(it.z - fp.hz, z0) > 0.005;
    }).map(() => `${it.kind}@${it.storey}`);
  });
  for (const v of gp.variants) for (const rot of [0, 90, 200]) {
    const mm = houseModel({ ...defaultState(), ...gp.patch, floorsData: v.floors });
    const bad = inWall(mm, furnishHouse(mm, { rot, decl: 0 }));
    ok(`furniture: clear of walls ${v.key} rot${rot}`, !bad.length, bad.join(', '));
  }
  const toilets = gm.storeys.flatMap(st => st.slabs.filter(sl => sl.type === 'toilet' && !sl.outside));
  ok('furniture: bathrooms get a WC and a basin', toilets.length > 0 && furnished.filter(f => f.kind === 'wc').length >= 1 && furnished.filter(f => f.kind === 'basin').length >= 1, `${toilets.length} toilets, ${furnished.filter(f => f.kind === 'wc').length} wc`);
  ok('details: all sizes finite and positive', det.every(d => [d.x, d.y, d.z, d.w, d.h, d.d].every(Number.isFinite) && d.w > 0 && d.h > 0 && d.d > 0));
  // Every ready front design builds parts on this house.
  for (const st of FACADE_STYLES) {
    const spec = facadeStyle(st, gm.storeys.length), parts = facadeParts(gm, spec);
    ok(`styles: ${st} builds a front`, parts.length > 3 && parts.every(p => [p.x, p.y, p.z, p.w, p.h, p.d].every(Number.isFinite)), String(parts.length));
  }
}

{
  // A skewed hand-drawn plot (the test project's own corners) straightened to the street grid.
  const plot = [{ lat: 26.58285803640784, lng: 74.84377965331078 }, { lat: 26.58279687036356, lng: 74.84388560056688 }, { lat: 26.58264095676958, lng: 74.84382659196855 }, { lat: 26.58269732555499, lng: 74.84372466802598 }];
  ok('plotfix: the drawn plot is skewed', plotSkew(plot) > 4, String(plotSkew(plot)));
  const sq = squarePlot(plot, 20);
  const m = p => ({ x: (p.lng - 74.8438) * 111320 * Math.cos(26.5827 * Math.PI / 180), y: (p.lat - 26.5827) * 111320 });
  const ar = ps => { const q = ps.map(m); let a = 0; for (let i = 0; i < q.length; i++) { const j = (i + 1) % q.length; a += q[i].x * q[j].y - q[j].x * q[i].y; } return Math.abs(a) / 2; };
  ok('plotfix: straightened plot keeps the area', Math.abs(ar(sq) - ar(plot)) / ar(plot) < 0.01, `${ar(plot).toFixed(1)} → ${ar(sq).toFixed(1)}`);
  ok('plotfix: straightened plot is a rectangle', plotSkew(sq) < 0.5, String(plotSkew(sq)));
  ok('plotfix: lined up with the grid', Math.abs(gridDiff(plotBearing(sq), 20)) < 0.5, String(plotBearing(sq)));
  // Grid read from footprints turned 20°.
  const box = (cx, cy) => [[-5, -7], [5, -7], [5, 7], [-5, 7]].map(([x, y]) => { const r = 20 * Math.PI / 180, X = cx + x * Math.cos(r) + y * Math.sin(r), Y = cy - x * Math.sin(r) + y * Math.cos(r); return { lat: 26.5 + Y / 111320, lng: 74.8 + X / (111320 * Math.cos(26.5 * Math.PI / 180)) }; });
  const g = gridBearing({ lat: 26.5, lng: 74.8 }, [box(20, 0), box(-20, 5), box(0, 25)], []);
  ok('plotfix: grid direction read from neighbours', !!g && Math.abs(gridDiff(g.bearing, 20)) < 2 && g.strength > 0.6, JSON.stringify(g));
  // A road close by wins over the neighbours: the plot must run parallel to its road (here a road at 35°, 15 m off).
  const ll = (X, Y) => ({ lat: 26.5 + Y / 111320, lng: 74.8 + X / (111320 * Math.cos(26.5 * Math.PI / 180)) });
  const rr = 35 * Math.PI / 180, roadLine = [-60, 60].map(t => ll(Math.sin(rr) * t + Math.cos(rr) * 15, Math.cos(rr) * t - Math.sin(rr) * 15));
  const gr = gridBearing({ lat: 26.5, lng: 74.8 }, [box(20, 0), box(-20, 5), box(0, 25)], [roadLine]);
  ok('plotfix: a near road decides the plot direction', !!gr && Math.abs(gridDiff(gr.bearing, 35)) < 2, JSON.stringify(gr));
  const far = [-60, 60].map(t => ll(t, 200));
  ok('plotfix: a far road leaves the neighbours grid', Math.abs(gridDiff(gridBearing({ lat: 26.5, lng: 74.8 }, [box(20, 0), box(-20, 5), box(0, 25)], [far]).bearing, 20)) < 2);
  ok('plotfix: roadBearing needs a road close by', roadBearing({ lat: 26.5, lng: 74.8 }, [far]) === null);
}

{
  // One inside door per room: bedrooms open onto the passage, not into each other; an attached toilet into its bedroom.
  const f = {
    rects: [
      { x: 0, y: 0, w: 0.4, h: 0.5, type: 'bedroom', name: 'B1' },
      { x: 0.4, y: 0, w: 0.4, h: 0.5, type: 'master_bedroom', name: 'B2' },
      { x: 0.8, y: 0, w: 0.2, h: 0.5, type: 'toilet', name: 'T' },
      { x: 0, y: 0.7, w: 1, h: 0.3, type: 'living', name: 'L' },
    ],
    open: [{ x: 0, y: 0.5, w: 1, h: 0.2 }],
  };
  const d = innerDoors(f, () => true, 12, 15);
  ok('doors: one per room', d.size === 4, JSON.stringify([...d]));
  ok('doors: bedrooms open onto the passage', d.has('0:2') && d.has('1:2') && !d.has('0:1') && !d.has('1:3'), JSON.stringify([...d]));
  ok('doors: toilet opens into its bedroom', d.has('2:3'), JSON.stringify([...d]));
  ok('doors: living opens onto the passage', d.has('3:0') && Math.abs(d.get('3:0') - 6) < 1e-6, JSON.stringify([...d]));
  ok('doors: door centred on the shared stretch', Math.abs(d.get('0:2') - 2.4) < 1e-6, String(d.get('0:2')));
}

// ---------- interior finishes (VentaIQ only) ----------
{
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const st = { ...defaultState(), ...g.patch, floorsData: g.variants[0].floors };
  const m = houseModel(st), ground = m.storeys[0], S = { rot: st.rot, decl: 0 };
  const items = furnishHouse(m, S), leaves = archDetails(m);
  const { faces, parts } = interiorFinishes(ground, items, leaves);
  const inside = (f, at, off = 0.05) => { const p = facePoint(f, at, off); return slabAt(ground, p.x, p.z)?.roomId === f.roomId; };
  ok('interiors: every room gets wall faces facing into it', faces.length > 0 && faces.every(f => inside(f, f.L / 2)), String(faces.length));
  ok('interiors: faces stop at the corner walls', faces.every(f => f.L > 0.2 && f.holes.every(h => h.a >= -1e-9 && h.b <= f.L + 1e-9)));
  const hitsDoor = (p, a, b, lo, hi) => faces[p.face].holes.some(h => h.bottom < hi - 1e-6 && h.top > lo + 1e-6 && a < h.b - 1e-6 && b > h.a + 1e-6);
  ok('interiors: skirting never crosses a doorway', parts.filter(p => p.kind === 'skirting').every(p => !hitsDoor(p, p.a, p.b, 0, 0.1)));
  ok('interiors: toilet tiles to 7 ft, clear of the openings', parts.some(p => p.kind === 'tiles') && parts.filter(p => p.kind === 'tiles').every(p => p.top <= TILE_TOP + 1e-9 && !hitsDoor(p, p.a, p.b, p.bottom, p.top)));
  ok('interiors: no skirting in toilets', parts.filter(p => p.kind === 'skirting').every(p => faces[p.face].type !== 'toilet'));
  ok('interiors: kitchen backsplash behind the counter', parts.some(p => p.kind === 'splash' && faces[p.face].type === 'kitchen'));
  const tv = parts.find(p => p.kind === 'tvwall');
  ok('interiors: a TV wall in the living, on a blank stretch', !!tv && !hitsDoor(tv, tv.pa, tv.pb, 0, tv.top) && tv.a >= tv.pa && tv.b <= tv.pb);
  // First floor: its master bedroom has a blank wall for the bed (the ground one has a door in every wall).
  const up = m.storeys[1], R1 = interiorFinishes(up, items, leaves), hb = R1.parts.find(p => p.kind === 'headboard');
  ok('interiors: headboard panel in the master bedroom', !!hb && R1.faces[hb.face].type === 'master_bedroom' && hb.ha >= hb.a - 1e-9 && hb.hb <= hb.b + 1e-9);
  const bed = hb && items.find(it => it.kind === 'bed' && it.storey === 1 && slabAt(up, it.x, it.z)?.roomId === R1.faces[hb.face].roomId);
  ok('interiors: headboard sits behind the bed', !!bed && (() => { const f = R1.faces[hb.face], at = (bed.x - f.ox) * f.ux + (bed.z - f.oz) * f.uz; return at > hb.ha && at < hb.hb; })());
  ok('interiors: two wall lights by the master bed', !!hb && R1.parts.filter(p => p.kind === 'sconce' && p.face === hb.face).length === 2);
  ok('interiors: no headboard where every wall has a door', !parts.some(p => p.kind === 'headboard'));
  const curtains = parts.filter(p => p.kind === 'curtain');
  ok('interiors: curtains in bedrooms / living, blinds in kitchen / toilets', curtains.length > 0 && curtains.every(p => !['kitchen', 'toilet'].includes(faces[p.face].type))
    && parts.filter(p => p.kind === 'blind').every(p => ['kitchen', 'toilet', 'utility'].includes(faces[p.face].type)));
  ok('interiors: curtain rods clear of doorways', curtains.every(p => p.a <= p.ha && p.b >= p.hb && !faces[p.face].holes.some(h => h.bottom === 0 && !h.glass && p.a < h.b && p.b > h.a)));
  const sw = parts.filter(p => p.kind === 'switch');
  ok('interiors: a switchboard by every room door, on solid wall', sw.length >= faces.filter(f => f.holes.some(h => h.bottom === 0)).length * 0.8 && sw.every(p => !faces[p.face].holes.some(h => p.at + 0.1 > h.a && p.at - 0.1 < h.b && h.bottom < p.y + 0.1)));
  const handles = parts.filter(p => p.kind === 'handle'), nLeaves = leaves.filter(b => b.storey === 0 && (b.kind === 'innerdoor' || b.kind === 'door')).length;
  ok('interiors: a handle on every door leaf, at its free end', nLeaves > 0 && handles.length === nLeaves && handles.some(h => h.main));
  ok('interiors: solidRuns / bandPieces around a window', (() => {
    const f = { L: 4, holes: [{ a: 1, b: 2, bottom: 0.9, top: 2.1 }, { a: 3, b: 3.9, bottom: 0, top: 2.1 }] };
    const r = solidRuns(f, 0, 0.1), p = bandPieces(f, 0, 2.2);
    return JSON.stringify(r) === '[[0,3],[3.9,4]]' && p.length === 6 && Math.abs(p.reduce((t, q) => t + (q[1] - q[0]) * (q[3] - q[2]), 0) - (4 * 2.2 - 1.2 - 0.9 * 2.1)) < 1e-9;
  })());
}


// ---------- room design (VentaIQ only) ----------
{
  // A 3 × 4 m kitchen: door in the bottom wall, a window in the top wall.
  const face = (side, ox, oz, ux, uz, nx, nz, L, holes = []) => ({ roomId: 'k', type: 'kitchen', side, ox, oz, ux, uz, nx, nz, L, thick: 0.23, outer: false, holes });
  const room = (W, D) => [
    face('top', 0, 0, 1, 0, 0, 1, W, [{ a: 1, b: 2.2, bottom: 0.9, top: 2.1, kind: 'window', glass: false, ventilator: false }]),
    face('bottom', 0, D, 1, 0, 0, -1, W, [{ a: 1, b: 1.9, bottom: 0, top: 2.1, kind: 'door', glass: false, ventilator: false }]),
    face('left', 0, 0, 0, 1, 1, 0, D), face('right', W, 0, 0, 1, -1, 0, D),
  ];
  const F = room(3, 4), idx = [0, 1, 2, 3];
  const clearOfDoors = fit => fit.base.every(r => r.a >= -1e-9 && r.b <= F[r.face].L + 1e-9 && !F[r.face].holes.some(h => h.bottom < KITCHEN.top - 0.05 && r.a < h.b && r.b > h.a));
  const L = fitKitchen(F, idx, 'L');
  ok('room design: L kitchen = longest wall + the wall meeting it, leg gives up the corner', L.base.length === 2 && L.base[0].face === 2 && L.base[1].face === 0 && Math.abs(L.base[1].a - KITCHEN.depth) < 1e-9, JSON.stringify(L.base));
  ok('room design: sink under the window, hob ≥ 0.9 m away / on another run', L.sink?.face === 0 && Math.abs(L.sink.at - 1.6) < 1e-9 && !!L.hob && (L.hob.face !== L.sink.face || Math.abs(L.hob.at - L.sink.at) >= 0.9));
  ok('room design: wall units clear of the window and over the base', L.wall.every(w => !F[w.face].holes.some(h => h.top > KITCHEN.wallLo && h.bottom < KITCHEN.wallHi && w.a < h.b && w.b > h.a) && L.base.some(r => r.face === w.face && w.a >= r.a - 1e-9 && w.b <= r.b + 1e-9)) && L.wall.length > 0);
  ok('room design: no tall unit in a corner a leg fills', !L.tall);
  const U = fitKitchen(F, idx, 'U'), P = fitKitchen(F, idx, 'parallel'), S = fitKitchen(F, idx, 'straight');
  ok('room design: U adds the leg beside the door, clear of it', U.base.length === 3 && clearOfDoors(U) && U.base[2].face === 1 && U.base[2].a >= 1.9 - 1e-9);
  ok('room design: parallel runs face each other with ≥ 1 m between', P.base.length === 2 && P.base[1].face === 3 && clearOfDoors(P));
  ok('room design: straight kitchen gets a tall unit at the run end', S.base.length === 1 && !!S.tall && S.tall.b - S.tall.a === KITCHEN.tallW && S.base[0].a >= S.tall.b - 1e-9);
  const I = fitKitchen(room(4.5, 4), idx, 'island'), I2 = fitKitchen(F, idx, 'island');
  ok('room design: island only when a 1 m walkway fits round it', !!I.island && !I2.island && I.island.x > KITCHEN.depth + KITCHEN.island.clear);
  // Bathroom: 1.8 × 2.4, door in the bottom wall.
  const B = room(1.8, 2.4).map(f => ({ ...f, type: 'toilet', holes: f.side === 'bottom' ? [{ a: 0.2, b: 0.95, bottom: 0, top: 2.1, kind: 'door', glass: false, ventilator: false }] : [] }));
  const bf = fitBath(B, idx, 'glass');
  const overlap = (p, q) => p.face === q.face && p.a < q.b - 1e-9 && p.b > q.a + 1e-9;
  const wcR = bf.wc && { face: bf.wc.face, a: bf.wc.at - 0.4, b: bf.wc.at + 0.4 }, vR = bf.vanity && { face: bf.vanity.face, a: bf.vanity.at - bf.vanity.w / 2, b: bf.vanity.at + bf.vanity.w / 2 };
  ok('room design: bath gets shower, WC and vanity, none on the door or each other', !!bf.wet && !!wcR && !!vR && ![bf.wet, wcR, vR].some(r => B[r.face].holes.some(h => r.a < h.b && r.b > h.a)) && !overlap(bf.wet, wcR) && !overlap(wcR, vR) && !overlap(bf.wet, vR), JSON.stringify(bf));
  ok('room design: shower in the corner farthest from the door', bf.wet.face !== 1);
  // Quantities on the test house.
  const g = planFromPlot({ ...defaultState(), house: clone(HOUSE), decl: 0, plotPts: plotLL(RECT_40x60, 0) }, 180, '');
  const st = { ...defaultState(), ...g.patch, floorsData: g.variants[0].floors }, m = houseModel(st), ground = m.storeys[0];
  const faces = interiorFinishes(ground).faces, liv = faces.find(f => f.type === 'living'), kit = ground.slabs.find(s => s.type === 'kitchen'), wc = ground.slabs.find(s => s.type === 'toilet');
  ok('room design: nothing designed = no quantities', Object.values(storeyDesignQty(ground, undefined)).every(v => v === 0));
  const rooms = {
    [liv.roomId]: { walls: { [liv.side]: { kind: 'wallpaper', paper: 'damask', dado: 0.9 } }, border: { stone: { kind: 'builtin', id: 'absolute-black', name: 'x' }, width: 0.1, gap: 0.3 } },
    ...(kit ? { [kit.roomId]: { kitchen: { layout: 'L', shutter: 'white', handle: 'bar', splash: 'counter', wallUnits: true, tall: true } } } : {}),
    ...(wc ? { [wc.roomId]: { bath: { size: '300x600', pattern: 'stack', height: '7ft', vanity: true, wc: 'wall', wet: 'glass', niche: true, mirror: true, fittings: 'chrome' } } } : {}),
  };
  const q = storeyDesignQty(ground, rooms), sq = 0.3048 ** 2;
  const band = (lo, hi) => bandPieces(liv, lo, hi).reduce((t, p) => t + (p[1] - p[0]) * (p[3] - p[2]), 0) / sq;
  ok('room design: wallpaper sq ft = the wall above the dado, openings left out', Math.abs(q.wallpaper - band(0.9, FINISH_TOP)) < 1e-6 && Math.abs(q.dado - band(0, 0.9)) < 1e-6 && q.wallpaper > 0);
  const ls = ground.slabs.find(s => s.roomId === liv.roomId);
  ok('room design: border rft = its ring 0.3 m in from the walls', Math.abs(q.borderRft - 2 * (ls.w - 0.6 + ls.d - 0.6) / 0.3048) < 1e-6);
  ok('room design: kitchen and bath items counted', !!kit && !!wc && q.kitBase > 0 && q.counterSqft > q.kitBase * 0.6 / 0.3048 * 0.9 && q.hob === q.chimney && q.vanity === 1 && q.wcWall === 1 && q.bathTile > 0 && q.niche === 1, JSON.stringify(q));
  const eq = houseDesignQty(m, { floorStone: {}, defaultStone: null, rooms });
  ok('room design: house total = sum of storeys', Math.abs(eq.wallpaper - q.wallpaper) < 1e-9);
  const a = areaStatement(m, st), en = engineering(m, a, { floorStone: {}, defaultStone: null, rooms, ceiling: { [liv.roomId]: { kind: 'stretch', lights: 7 } } });
  const keys = engineeringCostLines(en, RATE_DEFAULTS).map(l => l.key);
  ok('room design: cost lines for wallpaper, kitchen and bath', ['wallpaper', 'dado', 'floorBorder', 'kitBase', 'counterStone', 'vanity', 'glassPartition', 'ceilStretch'].every(k => keys.includes(k)), keys.join(','));
  ok('room design: chosen downlight count wins', en.ceiling.rooms.find(r => r.roomId === liv.roomId).downlights === 7);
  ok('room design: new ceilings — stretch is only a frame of board, layered has two LED rings, slats no LED',
    Math.abs(ceilingQty('stretch', 10, 10).boardSqft - 40 * 1.5 * 1.1) < 1e-9 && ceilingQty('layered', 20, 15).ledRft === 58 + 46 && ceilingQty('slats', 20, 15).ledRft === 0 && ceilingQty('peripheral', 20, 15).ledRft === 58);
}

// ---------- real furniture models (NVIDIA GLBs, VentaIQ only) ----------
{
  const fs = await import('node:fs');
  const dir = new URL('../public/vastu-models/', import.meta.url);
  const used = new Set(Object.values(REAL_SETS).flatMap(s => s.parts.map(p => p.model)));
  ok('real models: every set part names a known model', [...used].every(id => REAL_MODELS[id]));
  const sizes = Object.values(REAL_MODELS).map(m => fs.existsSync(new URL(m.file, dir)) ? fs.statSync(new URL(m.file, dir)).size : -1);
  ok('real models: every GLB file is in public/vastu-models', sizes.every(b => b > 0));
  ok('real models: each GLB ≤ 2 MB, all ≤ 150 MB', sizes.every(b => b <= 2 * 1024 * 1024) && sizes.reduce((a, b) => a + b, 0) <= 150 * 1024 * 1024);
  ok('real models: NOTICE crediting NVIDIA ships with them', fs.existsSync(new URL('NOTICE.txt', dir)) && /NVIDIA/.test(fs.readFileSync(new URL('NOTICE.txt', dir), 'utf8')));
  const inCatalog = new Set(FURNITURE_CATALOG.map(i => i.model).filter(Boolean));
  ok('real models: every model is used by a set or the library', Object.keys(REAL_MODELS).every(id => used.has(id) || inCatalog.has(id)));
  const realItems = FURNITURE_CATALOG.filter(i => i.model);
  ok('real models: every library model has a thumbnail file', realItems.every(i => i.thumb && fs.existsSync(new URL(i.thumb.replace(/^.*\/vastu-models\//, ''), dir))));
  ok('real models: library ids are unique, sizes real (1 cm – 5 m)', new Set(FURNITURE_CATALOG.map(i => i.id)).size === FURNITURE_CATALOG.length
    && realItems.every(i => [i.size.w, i.size.d, i.size.h].every(v => v >= 0.003 && v <= 5)));
  ok('real models: every library category has a real model or a built-in', CATALOG_CATEGORIES.every(c => FURNITURE_CATALOG.some(i => i.category === c)));
  // The first part of a set replaces the built-in object: it must fill the kind's footprint (within 2 cm, at least 70 %).
  const fits = Object.entries(REAL_SETS).filter(([, s]) => s.keep !== 'all').every(([k, s]) => {
    const p = s.parts[0], m = REAL_MODELS[p.model], [sx, sy, sz] = partScale(p), d = FURNITURE[k];
    const w = m.w * sx, h = m.h * sy, dp = m.d * sz;
    return w <= d.w + 0.02 && dp <= d.d + 0.02 && h <= d.h + 0.02 && Math.max(w / d.w, dp / d.d, h / d.h) >= 0.7;
  });
  ok('real models: main part of each set fills the kind footprint', fits);
  ok('real models: parts stand on the floor or hang below 2.9 m', Object.values(REAL_SETS).every(s => s.parts.every(p => {
    const [, y] = partPosition(p); return y >= -1e-9 && y + REAL_MODELS[p.model].h * partScale(p)[1] <= 2.9;
  })));
}

console.log(`${passed}/${passed + failed} vastu vectors pass`);
process.exit(failed ? 1 : 0);
