/**
 * Plan reading prompts and Gemini response schemas, kept on the server so a client cannot spend
 * the organization's AI budget on its own prompts. Same wording as the standalone Vastu Map app.
 */

export const VASTU_ROOM_TYPES = [
  'kitchen', 'master_bedroom', 'bedroom', 'kids_bedroom', 'guest_bedroom', 'pooja', 'toilet',
  'living', 'dining', 'study', 'staircase', 'store', 'ug_water', 'oh_tank', 'septic', 'parking',
  'balcony', 'lounge', 'utility', 'lift', 'servant', 'office', 'other',
] as const;

export const VASTU_FLOORS = ['ground', 'first', 'second', 'third', 'terrace', 'basement'] as const;

const ROOM_ITEMS = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      name: { type: 'STRING' },
      type: { type: 'STRING', enum: [...VASTU_ROOM_TYPES] },
      center: { type: 'ARRAY', items: { type: 'NUMBER' } },
      box: { type: 'ARRAY', items: { type: 'NUMBER' } },
    },
    required: ['name', 'type', 'center'],
  },
};

const ROAD_SIDE = { type: 'STRING', enum: ['top', 'right', 'bottom', 'left', 'unknown'] };

export const SHEET_SCHEMA = {
  type: 'OBJECT',
  properties: {
    floor_name: { type: 'STRING' },
    plot_width: { type: 'NUMBER' },
    plot_depth: { type: 'NUMBER' },
    unit: { type: 'STRING', enum: ['ft', 'm'] },
    floor_area_sqft: { type: 'NUMBER' },
    plot_box: { type: 'ARRAY', items: { type: 'NUMBER' } },
    north_arrow_found: { type: 'BOOLEAN' },
    north_arrow_angle: { type: 'NUMBER' },
    road_side: ROAD_SIDE,
    main_door_found: { type: 'BOOLEAN' },
    main_door: { type: 'ARRAY', items: { type: 'NUMBER' } },
    rooms: ROOM_ITEMS,
  },
  required: [
    'plot_width', 'plot_depth', 'unit', 'floor_area_sqft', 'plot_box',
    'north_arrow_found', 'road_side', 'main_door_found', 'rooms',
  ],
};

export const ZOOM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    road_side: ROAD_SIDE,
    main_door_found: { type: 'BOOLEAN' },
    main_door: { type: 'ARRAY', items: { type: 'NUMBER' } },
    rooms: ROOM_ITEMS,
  },
  required: ['road_side', 'main_door_found', 'rooms'],
};

export function sheetPrompt(floor: string): string {
  const label = `${floor.toUpperCase()} FLOOR`;
  return `You are reading an architectural house / plot plan drawing. Return JSON only.
- If the sheet shows several floors (ground, first, second, terrace…), use ONLY the ${label} drawing for every field below. floor_name = the floor you used.
- plot_width, plot_depth: overall dimensions of that floor's outline as written on the drawing. width = horizontal (left-right on the page), depth = vertical (top-bottom). Convert feet-inches like 30'-6" to decimal feet (30.5). unit "ft" or "m". If no length dimensions are written, return 0 for both.
- floor_area_sqft: the area written for that floor (e.g. "GROUND FLOOR 2550 SQ. FT." → 2550), else 0.
- plot_box: [ymin, xmin, ymax, xmax] of exactly that floor's outer outline in the image, normalized 0-1000. Do not include title blocks or other floors.
- north_arrow_found / north_arrow_angle: if a north arrow or compass symbol is drawn anywhere on the sheet, the direction its N tip points, in degrees clockwise from straight up on the page (up 0, right 90, down 180, left 270).
- road_side: side of that floor drawing where the road / street is drawn or labelled ("top","right","bottom","left"), else "unknown".
- main_door_found / main_door: [y, x] normalized 0-1000 of the main entrance door of that floor.
- rooms: every labelled room of that floor (kitchen, bedrooms, toilets, pooja, living, stairs, lift, store, tanks, parking, balcony...) with the name as written, the best matching type, and its centre [y, x] normalized 0-1000.
- box (each room): [ymin, xmin, ymax, xmax] normalized 0-1000 of the room's floor rectangle, measured between the wall lines. Rooms that share a wall must share that edge value exactly, so the boxes tile the floor like the drawing. For an L-shaped room give its largest rectangle.`;
}

export const ZOOM_PROMPT = `This image is a zoomed crop of ONE floor of a house plan. Return JSON only. All positions are [y, x] normalized 0-1000 within THIS image.
- rooms: every labelled room or space (read the small text carefully: bedroom, kitchen, toilet/bathroom, dressing, pooja, living/hall, dining, store, utility, stairs, lift, shaft, balcony, parking, open area…), name as written, best matching type, centre point, and box [ymin, xmin, ymax, xmax]: the room's floor rectangle between the wall lines. Rooms that share a wall must share that edge value exactly, so the boxes tile the floor like the drawing; for an L-shaped room give its largest rectangle.
- main_door_found / main_door: the main entrance door of the house.
- road_side: side of this image where the road / street / entry gate is ("top","right","bottom","left"), else "unknown".`;

/** Furniture kinds the 3D view can draw (frontend lib/furniture.ts). */
export const VASTU_FURNITURE_KINDS = [
  'bed', 'wardrobe', 'sofa', 'tv', 'dining', 'counter', 'stove', 'fridge', 'mandir', 'mirror',
  'desk', 'safe', 'plant', 'washer', 'shoerack', 'wc', 'basin', 'shower',
] as const;

const PART = {
  type: 'OBJECT',
  properties: {
    shape: { type: 'STRING', enum: ['box', 'cylinder', 'sphere', 'cone'] },
    x: { type: 'NUMBER' }, y: { type: 'NUMBER' }, z: { type: 'NUMBER' },
    sx: { type: 'NUMBER' }, sy: { type: 'NUMBER' }, sz: { type: 'NUMBER' },
    rx: { type: 'NUMBER' }, ry: { type: 'NUMBER' }, rz: { type: 'NUMBER' },
    color: { type: 'STRING' },
    finish: { type: 'STRING', enum: ['matte', 'satin', 'gloss', 'metal', 'glass', 'fabric'] },
    material: { type: 'STRING', description: 'Short material name shared by parts of the same surface, e.g. "grey linen fabric", "teak wood", "brass"' },
  },
  required: ['shape', 'x', 'y', 'z', 'sx', 'sy', 'sz', 'color', 'finish', 'material'],
};

export const OBJECT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    kind: { type: 'STRING', enum: [...VASTU_FURNITURE_KINDS] },
    label: { type: 'STRING' },
    width_cm: { type: 'NUMBER' },
    depth_cm: { type: 'NUMBER' },
    height_cm: { type: 'NUMBER' },
    wall_mounted: { type: 'BOOLEAN' },
    parts: { type: 'ARRAY', items: PART },
  },
  required: ['kind', 'label', 'width_cm', 'depth_cm', 'height_cm', 'wall_mounted', 'parts'],
};

export const OBJECT_PROMPT = `Rebuild the main object in this photo (furniture or a home fixture) as a 3D model made of simple solid parts, so it looks like the same object: same overall shape, proportions, details and colours. Return JSON only.
Frame and units: centimetres; origin = centre of the object's footprint on the floor; x = width (left to right as seen from the front), y = up (0 = floor), z = depth with the FRONT of the object towards +z.
- width_cm, depth_cm, height_cm: realistic real-world size of the whole object.
- wall_mounted: true for things hung on a wall (TV, mirror, wall shelf).
- parts: 8 to 60 parts. Each part: shape (box | cylinder | sphere | cone), centre (x, y, z), size (sx, sy, sz = full width, height, depth; for a cylinder or cone sx = sz = diameter, sy = height; for a sphere all three = diameter), optional rotation (rx, ry, rz in degrees), color as #rrggbb taken from the photo, finish.
  material: give parts of the same surface the same short material name (at most 4 different materials per object).
  Model what makes it recognisable: legs, frame, cushions, armrests, headboard, doors, drawers, handles, knobs, screen, shelves, carvings as blocks. Every part must lie within the object's size and touch another part (no floating pieces). Hidden parts may be skipped.
- kind: the closest of the allowed kinds (only used for vastu rules, not for the shape).
- label: a short shop name for it (e.g. "Carved teak king bed", "Grey L-shape sofa").`;

/**
 * Retry wording when the image model refuses with IMAGE_RECITATION (it treats a swatch as copying the photo):
 * ask for a newly made photo of the material in the same colour.
 */
export const textureRetryPrompt = (material: string, color?: string | null) =>
  `Create a brand-new, realistic photographic close-up of ${material}${color ? ` in the colour ${color}` : ''}, matching the look of the object in this photo. ` +
  'It must be your own new picture of the material, not a crop or copy of this photo: a seamless, tileable, flat, evenly lit swatch ' +
  'that fills the whole square, showing the real weave / grain / veins. No object, no background, no shadows, no text.';

/** Nano Banana prompt: one seamless material swatch taken from the object in the photo. */
export const texturePrompt = (material: string) =>
  `From the object in this photo, make a seamless, tileable square texture of its "${material}" surface only: ` +
  'a flat, evenly lit, straight-on close-up of the material (weave, grain, veins, pattern and colour exactly as in the photo), ' +
  'filling the whole image edge to edge. No object outline, no background, no shadows, no perspective, no text.';

/**
 * Nano Banana prompt for a catalog stone: product photos show a slab inside a frame (factory, stand, borders,
 * other slabs), so ask for the stone's own surface only, as a seamless floor texture.
 */
export const stoneTexturePrompt = (name?: string | null) =>
  `This photo shows a natural stone / tile product${name ? ` called "${name}"` : ''} (a slab or tile, possibly with a background, ` +
  'a stand, a border, a factory, people or other slabs around it). Make a seamless, tileable, square texture of ONLY the surface ' +
  'of that stone: the same colour, veins, grain, crystals, polish and pattern scale as the slab, seen straight from above, ' +
  'evenly lit, filling the whole image edge to edge. No background, no slab edges or borders, no frame, no shadows, no reflections ' +
  'of the room, no perspective, no text or logos, no joints or grout lines.';

/** Retry wording when the image model refuses with IMAGE_RECITATION: a newly made close-up of that stone. */
export const stoneTextureRetryPrompt = (name?: string | null) =>
  `Create a brand-new, realistic photographic close-up of a polished natural stone surface that matches the stone in this photo${name ? ` ("${name}")` : ''}: ` +
  'same colour, veins and pattern. It must be your own new picture, not a crop of this photo: a seamless, tileable, flat, evenly lit ' +
  'square that fills the whole image. No background, edges, shadows, text or grout lines.';

/**
 * Nano Banana prompt: a screenshot of the 3D house → a photoreal architectural photo of the same view. The layout,
 * camera and materials must stay; only realism (light, shadows, surface detail, small decor) is added.
 */
export const renderPrompt = (notes: string, light: 'day' | 'evening') =>
  'This is a screenshot of a 3D model of a house (a simple real-time render). Turn it into a photorealistic ' +
  'architectural photograph of exactly the same view: keep the same camera angle and framing, the same walls, doors, ' +
  'windows, room layout, furniture pieces and their positions, and the same floor, wall and counter materials and ' +
  'colours (stone stays the same stone with its veins, polished where it is polished). Add realistic lighting, soft ' +
  'shadows, reflections on polished stone, fabric and wood detail, and a few tasteful decor touches that do not change ' +
  `the layout. ${light === 'evening' ? 'Warm evening interior lighting with lamps on.' : 'Bright natural daylight.'} ` +
  'No people, no text, no watermark.' + (notes ? ` What is in the view: ${notes}` : '');

/** Retry wording when the image model refuses with IMAGE_RECITATION. */
export const renderRetryPrompt = (notes: string) =>
  'Create a brand-new photorealistic interior / architectural photograph that matches this 3D sketch: same layout, ' +
  'camera angle, furniture placement and materials, rendered as your own new realistic photo. No text.' + (notes ? ` ${notes}` : '');

/**
 * Nano Banana prompt for "see this stone in my room": image 1 = the customer's room photo, image 2 = the stone's
 * seamless texture. Only the chosen surface changes; the room, furniture, light and camera stay as they are.
 */
export const roomStonePrompt = (surface: 'floor' | 'wall' | 'counter', stone: string, finish: 'polished' | 'matt') => {
  const where = surface === 'floor' ? 'the floor' : surface === 'wall' ? 'the main wall facing the camera' : 'the kitchen counter tops';
  const laid = surface === 'floor' ? 'laid as large slabs / tiles in correct perspective with thin, barely visible joints'
    : surface === 'wall' ? 'as cladding in large panels in correct perspective' : 'as a continuous slab with a clean front edge';
  return `Image 1 is a photo of a room. Image 2 is a texture of a natural stone called "${stone}". Edit image 1: replace ONLY ${where} ` +
    `with this exact stone (same colour, veins and pattern scale as image 2), ${laid}. ` +
    `${finish === 'polished' ? 'Polished: soft, realistic reflections of the room and its lights on the stone.' : 'Matt / honed finish: no mirror reflections.'} ` +
    'Keep everything else exactly as in image 1: walls, furniture, objects, people, lighting, shadows, camera angle and framing. ' +
    'The result must look like a real photograph of the same room. No text, no watermark.';
};

