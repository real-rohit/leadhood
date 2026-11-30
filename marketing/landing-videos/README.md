# Landing page job videos (HyperFrames)

Six square, silent, looping videos for the "AI employee" cards on ventaiq.ai.
Output: `frontend/public/marketing/employee/<job>.mp4` + `<job>.jpg` (poster).

| Job | Scene file | Reel time | Story |
| --- | --- | --- | --- |
| sales | `compositions/sales.html` | 0–10 s | 11:40 pm question → reply with photos → real AI panel + "Hot lead" → PI PDF |
| followups | `compositions/followups.html` | 10–20 s | Quiet lead → Day 1 / 3 / 7 messages → lead replies |
| social | `compositions/social.html` | 20–30 s | Week planner fills → Reel + WhatsApp Status posted → comment becomes a WhatsApp chat |
| ads | `compositions/ads.html` | 30–40 s | Cost per lead climbs → ad paused → "Move ₹1,500?" → Approved |
| studio | `compositions/studio.html` | 40–50 s | Plain slab photo → room scene → short video with logo → ready |
| operations | `compositions/operations.html` | 50–60 s | Order form → steps pass to people → stock 120 → 80 → owner approves on phone |

Every scene is 1080 × 1080, 30 fps, 10 s, and ends on exactly its first frame, so each
file loops without a jump. `index.html` plays the six scenes back to back as one 60 s reel.

## Edit

- All copy is plain HTML in the scene file (captions are the `<span>`s in `.xx-cap`; one
  short line each, Fraunces 66 px; UI text is Inter ≥ 44 px). Write it in English; the other
  languages come from `i18n/` (below), so every text change there goes into them too.
- Colours are hex values from `design/tokens.json` (ivory `#F7F4EC`, navy `#06102A` /
  `#16296B`, gold `#A97B26` / `#D5A852`, jade `#1D5747`, brick `#C24D3B`).
- Fonts ship in `assets/fonts/` (Fraunces + Inter variable, OFL; licences next to them).
- Timing lives in the `<script>` at the bottom of each scene (GSAP, times in seconds).
  The last block of each script ("Loop back…") returns the scene to its first frame by
  9.9 s; keep it in sync when you add or move an element.
- Real pictures, all from Stone eXpert's own catalogue (with the owner's OK), in
  `assets/photos/`: yard photos of the slabs (Black Galaxy, Statuario, Venatino White),
  the AI room photos VentaIQ made of those same stones (kitchen, flooring, living room),
  and the Stone eXpert logo. `assets/screens/crop-ai-panel.webp` is the real AI panel.
  Never draw a stone or a room: use a catalogue photo of the product the line names.

```bash
cd marketing/landing-videos
npx hyperframes@0.9.37 preview          # live preview in the browser
npx hyperframes@0.9.37 check --json     # contract + layout + contrast checks
npx hyperframes@0.9.37 snapshot --at 3,13,23,33,43,53   # stills to look at
```

## Render

Render the whole reel once (about a minute), then cut it into the six files:

```bash
cd marketing/landing-videos
npx hyperframes@0.9.37 render --workers 2 --quality delivery -o renders/reel.mp4
O=../../frontend/public/marketing/employee; i=0
for j in sales followups social ads studio operations; do
  s=$((i*300))
  ffmpeg -y -i renders/reel.mp4 -vf "trim=start_frame=$s:end_frame=$((s+300)),setpts=PTS-STARTPTS" \
    -an -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -profile:v high -movflags +faststart $O/$j.mp4
  i=$((i+1))
done
```

Use `--workers 1` on a low-memory machine. One job only: `render --start 10 --end 20`
gives the followups scene. Keep each mp4 ≤ 1.5 MB (raise `-crf` if one grows).

Posters (≤ 120 KB), taken at each video's payoff frame:

```bash
for p in sales:8.6 followups:8.6 social:4.6 ads:7.9 studio:6.2 operations:8.7; do
  ffmpeg -y -ss ${p##*:} -i $O/${p%%:*}.mp4 -frames:v 1 -q:v 4 $O/${p%%:*}.jpg
done
```

## Other languages

The site plays the loop in the visitor's language (`Jobs.tsx` picks
`frontend/public/marketing/employee/<locale>/<job>.mp4`, English if a file is missing). The ten
languages are hi, ar, zh, ru, vi, tr, es, pt, fr, id (the landing page's locales).

- `i18n/source.json` lists every English text in the scenes; `i18n/<lang>.json` holds its
  translation (captions keep the accent word between `*stars*`, plus the weekday letters).
- `i18n/fonts.mjs` copies the Noto / Inter / Fraunces files each language needs into
  `assets/fonts/i18n/` (added under the same family names, so the scene CSS does not change).
- `i18n/build.mjs` makes `.i18n/<lang>/`: a copy of the project whose scenes swap the text,
  turn Arabic right-to-left (captions and badges move to the other side) and shrink any line
  that would overflow its box.
- `i18n/render.sh [langs]` builds, renders each reel and cuts it into the six loops + posters.

When a scene's text changes: update `i18n/source.json`, translate the new lines into every
`i18n/<lang>.json` (Claude subagents, no AI API), run `node i18n/fonts.mjs`, look at
`npx hyperframes@0.9.37 snapshot` inside `.i18n/<lang>/` for long languages (fr, ar, vi), then
`i18n/render.sh`. Each language is about 4–5 MB of mp4.

`renders/`, `.hyperframes/` and `.i18n/` are caches and stay out of git.
