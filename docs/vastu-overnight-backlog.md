# Vastu Map — overnight backlog (2026-11-01 → 02)

Owner's brief: world-class browser 3D home planner + full Vedic vastu (fixes + upay) + builder tools; AI builds any
modern house from a photo; GTA-like realism, real neighbourhood from the map, night lighting / ray-traced look.
Work on `feat/vastu-map` only (merge to master in the morning).

## Done tonight
- AI seamless stone texture from catalog photos (stored per product photo).
- Paint / stone on walls (per room side), elevation, counter tops; one Floor / Walls / Outside picker.
- Photo-real AI render of any 3D view (day / evening).
- 3D furniture: ghost preview, drag, R / Shift+R / Delete, gentle wall snap.
- Floor editor: walls for uploaded plans, grips, inch snap, arrow keys, zoom/pan, compass at map angle; compass rings
  collapse; left-panel compass controls; 8/16/32 chakra fix; read saved plan again.
- Share link (no login 3D) + PDF report (agent); stairs model + exterior (roof, parapet, boundary, gate, garden, pool,
  balcony rails) (agent); "Make it like a photo" facade (frames, louvers, towers, overhang + wood soffit, cladding,
  panels, glass, planters, lights, paving); "View from the street".
- MCP tools for Vastu.
- Doors and windows per room wall in 3D (window / ventilator / door / glass door / arch / main door; width,
  place along the wall, add / remove, back to automatic; vastu hint per wall direction).
- Surroundings: roads cut around the house; Overpass GET fallback.
- Vastu zones on the floor in 3D (element tints, Brahmasthan glow).
- Uploaded G+1 / G+2: add each upper floor's plan (one AI read each); floors stack in 3D, Builder and share view.
- Floor laying per room: straight / diagonal / brick / herringbone, tile size, joint width and tone; BOQ adds the
  pattern's cutting wastage.
- 3D file download (GLB) of the whole house for Blender / SketchUp / AR; 360° picture (4096×2048) from where you
  stand; 12 s fly-around video (WebM); 3D toolbar wraps on narrow screens.
- Walk HUD: live vastu score, better zones, Brahmasthan hint. Floor picker suggests the zone element's stone colours.
- Builder BOQ → "Make stone quote": proforma draft for a lead with each stone's order sq ft and rate.

## In progress
- Vastu doctor tab (remedies / upay, 81-pada mandala, marma, elements) — agent branch feat/vastu-doctor.
- Builder tab (area statement, FAR/setbacks, BOQ, measurements, elevation/section, DXF) — agent feat/vastu-builder.
- Real neighbourhood (Open Buildings footprints → blocks, OSM roads, satellite ground).
- Realism: AgX tone mapping, environment, N8AO + bloom + SMAA, clearcoat polished stone, time of day / night lights.

## Done 02:30 → 05:15 (after owner feedback)
- House no longer sits in a road: real Google Roads centre lines (grid probe, deduped, joined) before the AI read; a
  road over the plot is moved alongside; no street invented when a mapped road runs along the plot.
- Road settings (side, distance — set-back house gets an access lane — and width); warning + "face the house to
  the road" when the map road is on another side.
- Straighten a skewed / off-grid plot (grid read from neighbours' footprints and roads) to a same-area rectangle.
- Realism: pillars, plinth, floor bands, sunshades, window frames + sills, main door + inner doors with frames,
  skirting, entrance portico; ACES + contrast, haze, clouds, reflective glass, plaster and cladding textures, Indian
  neighbour houses (pastel, grills, water tanks, stair cabins), compound wall with pillars, lawn, natural ground,
  parked cars, real tree crowns; night: navy sky, gate lamps, facade uplights.
- Furniture: rounded edges, wood grain, fabric; bathrooms (WC, basin, shower) with vastu rules; detailed kitchen.
- Ready front designs (6 styles, no AI call).
- Builder: Electrical & plumbing (points, wire by gauge in coils, conduit, MCB/RCCB/DB, CPVC/UPVC, sanitary, tanks,
  septic), Interiors (false ceiling per room + furniture schedule), Project plan (Gantt + payment schedule), live
  local market rates by plot location (Gemini + Google Search, cached 7 days per city).
- False ceilings drawn in 3D (plain, cove LED, coffered).
- Vastu AI super agent: chat that changes the project with 16 tools, tool cards, undo, Hindi/Hinglish voice.
- One inside door per room onto the passage / living (attached toilet into its bedroom, kitchen into dining); every
  room reachable (24 → 13 doors on the test G+1). Agent `go_to_room` walks the user into a room in 3D.

## Next
- Agent: see the 3D view (screenshot) and photos in chat; multi-option proposals ("show me 3 kitchens").
- Per-floor distribution boards; structural layout (column grid, beams, footing sizes) drawing.
- Save project plan and rate edits with the project.

## Next (from competitor research)
1. Photo of my room → swap floor / counter / wall to a catalog stone (Gemini image edit) — Roomvo-style.
2. Slab layout with vein matching / book-match on a real slab photo (SlabSmith-style).
3. Border inlay and medallions on floors.
5. Before / after slider; stone A/B on the same view.
6. Live split 2D / 3D.
7. Conversational editing ("move kitchen to SE, hall 2 ft wider") via Gemini tool calls + undo.
8. Sun path by date / time at the real lat/lng (vastu morning light).
9. Render geometry-lock (faithful ↔ creative), multiple angles with one style reference, festive / Diwali night preset.
10. Walkthrough hotspots on stones → product / price / WhatsApp enquiry; AR view; room-by-room walkthrough video.
11. Remedy → add the suggested stone straight to a quote.
12. Walk-mode remedies hotspots (tap a wrong room → its upay).
13. One photo → whole house (plan + elevation + BOQ + link).
14. Free walls, L-shape rooms, split / join rooms; floor editor for uploaded upper floors.
15. Path-traced still (three-gpu-pathtracer) for night / photo mode.
