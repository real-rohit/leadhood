# Video Studio — animated captions research (2026-11)

Goal (owner): "video ek dum top notch ho with super animated captions" — Reels/Shorts-quality
animated captions plus motion polish, using the best current JS animation libraries, with the
SAME code in the browser editor preview and the headless HyperFrames/Chromium render.

Constraint that decides most of this: the final video is rendered by **HyperFrames**
(`@hyperframes/producer@0.9.8`, already in `backend/`), which seeks a **paused GSAP timeline**
(`window.__timelines["main"]`) frame by frame in headless Chromium. Anything we pick must be
**seekable and deterministic** (no `requestAnimationFrame` loops, timers or random numbers that a
frame-by-frame seek cannot reproduce).

## Libraries checked

| Library | Licence (checked) | Seekable in headless render | Verdict |
| --- | --- | --- | --- |
| **GSAP 3.15** (+ SplitText, CustomEase, etc.) | GSAP Standard "no charge" licence (npm `license` field: `Standard 'no charge' license: https://gsap.com/standard-license`). Free for commercial use since Webflow made all of GSAP free (30 Apr 2025), plugins included. Restriction: no use in a product that competes with Webflow's visual animation builder (a no-code animation tool). | Yes — HyperFrames' native adapter; `tl.seek(t)` | **Pick (engine).** Already a backend dep at 3.15.0; added to the frontend at the same exact version. We ship **fixed presets only** — no user-facing animation builder — which keeps us inside the licence (same rule as `docs/videos/video-suite-v2.md`). |
| Motion (motion.dev, ex framer-motion) | MIT | Partly (`animate()` controls can seek, but React-first, WAAPI-based) | Not picked: great for React UI, but a second timeline model next to GSAP and no HyperFrames adapter. Fine for editor chrome later. |
| anime.js v4 | MIT | Yes (`createTimeline().seek()`) | Strong runner-up (MIT, small, seekable). Not picked because the render engine and every existing composition are GSAP; two engines = two eases/two bugs. The core is written against a tiny `GsapLike` interface, so an anime.js adapter is possible if the GSAP licence ever becomes a problem. |
| Lottie / dotLottie (lottie-web, @lottiefiles/dotlottie-web) | MIT (players); animations vary (LottieFiles free licence, or CC BY for Noto Animated Emoji) | Yes (`goToAndStop(frame)`) | Later: animated emoji / stickers. Each JSON needs its own licence check; Noto Animated Emoji is CC BY 4.0 (attribution needed). Today we use the Noto Color Emoji **font** (already in the Docker image) with GSAP pop-ins. |
| Rive (@rive-app/canvas) | MIT runtime; .riv files per author | Seekable with manual `advance()` | Not picked: needs designed .riv assets and a state-machine model; overkill for captions. |
| HyperFrames registry (`npx skills add heygen-com/hyperframes`, registry.json) | Apache-2.0 (repo LICENSE) | Built for it | **Reference.** 456 items incl. `caption-pill-karaoke`, `caption-kinetic-slam`, `caption-emoji-pop`, `caption-highlight`, `caption-neon-glow`, `logo-sting`, `cta-lockup`, `lower-third-*`, `typewriter`, `per-word-rise`. We read their patterns (paused GSAP timeline, canvas fit-to-width, seeded RNG, `tl.set` visibility, impact ring for logo stings) and wrote our own code driven by Timeline v1 words; no registry file is copied. Their blocks hard-code words, load Google Fonts / GSAP from a CDN — not allowed in our render (local files only). |
| Remotion caption templates | Remotion licence (company licence for teams > 3) | n/a (React renderer) | **Not used, not copied** (licence). |

Fonts: Fontsource npm packages (SIL OFL 1.1): **Anton** (Hormozi / slam), **Montserrat 700–900**
(pop, bounce, slide), **Poppins 600/800** (karaoke, typewriter, minimal), **Oswald Variable**
(neon), **Noto Sans Devanagari** + Docker's `fonts-noto-core` / `fonts-noto-color-emoji` as
fallbacks so Hindi words and emoji always render. Browser imports the Fontsource CSS; the render
copies the same woff2 files next to `index.html` (no CDN).

Sound effects: we **synthesise our own** whoosh / soft swoosh / pop / sting with a deterministic
script (`scripts/video-studio/gen-sfx.mjs`) and dedicate them to the public domain (CC0 1.0).
No third-party recordings, so nothing to attribute or track (see `backend/src/modules/video-studio/captions/sfx/LICENSE.md`).
If we later add Freesound/Pixabay sounds, only CC0 ones, with the source URL in that file.

## TikTok / Reels / Shorts caption patterns (what we copied as *ideas*)

- 1–3 words on screen for punchy styles (Hormozi, pop, slam); 5–8 words in 1–2 lines for
  karaoke / clean styles. Break at sentence ends, pauses (> 450 ms) and commas, never mid-phrase.
- Centre-low or dead-centre placement **inside the safe area**: Reels/TikTok UI covers the bottom
  ~20% (caption, audio, buttons) and the right ~12% (like/comment rail); top ~12% is the header.
  We use the union for 9:16 (`safeAreaFor`).
- Heavy outline + soft shadow instead of a box for bold styles; a pill box for clean/typewriter.
- Active-word colour swap (yellow), keywords in a second colour (green), numbers/prices always
  highlighted; emoji above keywords for the emoji style.
- Short entrances (100–250 ms) with `back.out` / `elastic.out` / `expo.out`; a slight punch-in
  camera zoom on key words (5–12%), at most one per caption screen with a cooldown.
- Lower thirds: bar → panel wipe → title rise → subtitle slide; CTA end card that springs up with a
  pulsing button and a shine sweep; logo sting with an impact ring.
- Captions duck out under full-frame overlays (logo sting, CTA) so nothing clashes.

## Picks (what is built)

1. **GSAP 3.15** timelines as the only animation engine, behind a 6-method `GsapLike` interface.
2. **Pure layout** (no font measuring): word clean-up, grouping, balanced line breaking and
   safe-area maths are pure functions with unit tests, so the editor, the render and the tests agree
   even before fonts load. A page that would overflow is scaled down (`page.scale`).
3. **One runtime, two hosts:** `frontend/src/components/video-studio/captions/core` is bundled by
   esbuild into `backend/src/modules/video-studio/captions/captions-runtime.generated.ts`; the
   render page runs that bundle, and Node runs its pure part in a `vm` to get the zoom/SFX cues.
4. **Overlay render:** transparent VP9 WebM via HyperFrames; ffmpeg composites it over the A-roll
   with punch-in zooms (a `scale`/`crop` expression) and mixes the SFX (`adelay` + `amix`).
5. Ten presets: `pop`, `karaoke`, `bounce`, `typewriter`, `slide_lines`, `emoji_emphasis`,
   `hormozi`, `minimal`, `neon_glow`, `kinetic_slam` (old ids `bold_pop` / `clean_line` map on).

## Later

- dotLottie animated emoji/stickers (licence per file), Rive for branded stingers.
- Per-org saved caption style (videos `caption settings` already exist for HeyGen captions; the
  new presets can replace `bold_pop` / `clean_line` / `karaoke` there).
- AI keyword picking prompt (product names from the catalogue + prices) feeding `captions.keywords`.

Sources: Webflow "GSAP becomes free" (webflow.com/blog/gsap-becomes-free), GSAP 3.13 release
notes (gsap.com/blog/3-13), npm `gsap@3.15.0` package.json licence field, anime.js README (MIT),
Motion README (MIT), HyperFrames repo LICENSE (Apache-2.0) and `registry/registry.json`,
hyperframes.heygen.com/guides/video-components. gsap.com and hyperframes.heygen.com were not
reachable from the cloud session, so the GSAP licence wording was taken from the npm package and
Webflow's announcement; read gsap.com/standard-license before any change that lets users build
their own animations.
