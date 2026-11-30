# Leadhood: 2-minute submission video, plan

**Format:** 1920×1080, 30 fps, 2:00 (3,600 frames), built in Remotion (`marketing/demo-video`).
**Style:** calm, light Bubbles theme with Bright Cyan; motion graphics for the story, and a website
simulation for the product. The simulation uses real screenshots of the app in a browser frame and
the Android app in a phone frame, with an animated cursor, typing, clicks, zooms and callouts.
**Sound:** a voice line per scene (Gemini TTS), original background music fitted to the cut and
ducked under the voice, and soft UI clicks on the simulated clicks.

The story runs **problem → why now → solution → live product → why Scrapingdog → engineering →
result and links**.

---

## Act 1: The problem (0:00–0:22)

| # | Time | Picture (motion) | Voice |
|---|------|------------------|-------|
| 1 | 0:00–0:07 | A spreadsheet of "500 leads" scrolls fast. Phone icons ring, then red "No reply" stamps land on rows one by one. Counter: *Hours spent: 3… 5… 8*. | "Every morning, agencies open a list of five hundred businesses and ask: who do I call, and what do I even say?" |
| 2 | 0:07–0:14 | One business card zooms out of the list: a Pune dental clinic. Four problems pop up around it in turn: the website breaks on a phone, it's missing from Google, it's missing from the AI answer, a 1★ review. | "Meanwhile, good businesses lose customers to gaps they can't see." |
| 3 | 0:14–0:22 | The data. "We checked 15 dental clinics in Pune." Two big counters animate: **0 of 15** in Google's top results, **12 of 15** not named by Google AI Mode. Footnote: *Live Leadhood hunt, Scrapingdog data.* | "We checked fifteen clinics in Pune. Twelve were invisible to Google's AI, and none of them knew." |

## Act 2: The solution (0:22–0:36)

| # | Time | Picture | Voice |
|---|------|---------|-------|
| 4 | 0:22–0:28 | **Logo reveal:** the four petals fold in one after another, with a springy rotation, and the "Leadhood" wordmark wipes in. Tagline fades up. | "Leadhood finds businesses ready to grow, and shows them how." |
| 5 | 0:28–0:36 | **How it works, in one line:** an animated flow. *You type one sentence* → *AI agent* → *9 Scrapingdog APIs* (icons fan out) → *signals with sources* → *score 0–100* → *a first message that offers the fix*. Each arrow draws as the voice reaches it. | "You describe who you want to help. An AI agent plans live research on nine Scrapingdog APIs." |

## Act 3: The product, as a live website simulation (0:36–1:32)

All of this runs in a browser frame showing `leadhood-web.onrender.com`. A cursor moves, clicks pulse,
and the camera zooms in on the part that matters.

| # | Time | Picture | Voice |
|---|------|---------|-------|
| 6 | 0:36–0:46 | Sign-up screen fills itself in → the **Step 1: Connect your Scrapingdog API key** card → the key is pasted as dots → *Test and save* → green toast *"The Scrapingdog key works. Credits left…"*. Callout: *"Tested with Scrapingdog's /account before it's saved"*. | "Sign up, and connect your own Scrapingdog key. Leadhood tests it before saving it." |
| 7 | 0:46–0:52 | The hunt box types *"Dental clinics in Pune with weak websites"* → *Start hunt* click. | "Then just say who to find, in plain words." |
| 8 | 0:52–1:06 | **Agent live:** the step log streams in. Each step's API badge flies into a side rail that keeps a running total (*Maps 5 · Search 5 · AI Mode 10 …*) and a credit counter that ticks up against a budget bar. Tech chips appear: `tool calling`, `SSE stream`, `credit budget 350`. | "The agent picks each Scrapingdog call itself: Maps, Search, AI Mode, reviews, jobs and news. You watch every step, live." |
| 9 | 1:06–1:16 | **Scores:** the companies table with the camera on **43 HOT**. Signal chips light up one by one with their source link (*Web Scraping*, *Google AI Mode*, *Google Search*, *Reviews*). An overlay shows how the score adds up (*+15 +10 +10 +8 = 43*, a cap on each kind of point). | "Every company gets a score, and every point is a real gap or buying moment, with its source." |
| 10 | 1:16–1:26 | **Brief and opener:** the brief drawer slides in, showing the website audit list. The opener types out, the line *"Cites: website audit…"* highlights, then *Approve* is clicked and the status turns *approved*. | "Leadhood writes a first message that offers the fix. Nothing is sent until you approve it." |
| 11 | 1:26–1:32 | **Phone:** the browser shrinks left as the Android phone frame slides in from the right with the same brief. Badge: *Web · Android*. | "Your agent goes with you, on the web and on Android." |

## Act 4: Why Scrapingdog, and the engineering (1:32–1:50)

| # | Time | Picture | Voice |
|---|------|---------|-------|
| 12 | 1:32–1:42 | **9 API tiles** fly into a 3×3 grid. Each shows the question it answers (*"Can customers find them on Google?"*) and its credits. Below, the usage bars grow (credits per API from the real usage panel). Stamp: *No API without a reason.* | "Nine Scrapingdog APIs, and each one answers one question about the business." |
| 13 | 1:42–1:50 | **Engineering cards** flip in: **72 h response cache** (a repeat call costs 0 credits) · **Batching** (one search checks 20 companies) · **Rate-safe** (4 parallel calls under a limit of 5, backoff with jitter) · **Proof** (every point stores its source URL). | "Answers are cached, searches are batched, the rate limit is respected, and every credit is counted." |

## Act 5: Result and links (1:50–2:00)

| # | Time | Picture | Voice |
|---|------|---------|-------|
| 14 | 1:50–2:00 | The logo is centred, with the tagline and three link rows: `leadhood-web.onrender.com` · `github.com/real-rohit/leadhood` · *Android APK*. A small line reads *Built on Scrapingdog*. Music resolves. | "Leadhood. Find businesses ready to grow, and show them how. Built on Scrapingdog." |

---

## How it is built

- **Screens:** Playwright captures the real app (local stack, demo hunts) at 1440×900 @2x and on a
  Pixel 7. Each state is its own still, so the motion stays sharp: sign-up, key card, key OK, hunt
  typed, log, companies, brief, opener approved, phone brief.
- **Simulation layer (Remotion):** `BrowserFrame` and `PhoneFrame` components; a `Cursor` that moves
  along eased paths with a click pulse; `Zoom` camera moves (scale and translate with spring easing);
  `Callout` labels with leader lines; typed text drawn over input fields.
- **Motion graphics:** Act 1 (sheet, stamps, counters), the logo-fold reveal, the flow diagram, the
  API rail with credit counter, the score breakdown, the API grid and the engineering cards are drawn
  in React/SVG. There is no stock footage.
- **Numbers are real:** 15 clinics, 0/15 on Google, 12/15 missing from AI Mode, score 43 and its
  signals all come from the live dental hunt (`demo/demo-hunts.json`). The credit costs come from
  `scrapingdog.client.ts`.
- **Audio:** 14 voice lines from `voice/make_voice.py`, spaced for the TTS quota. The scene lengths
  fit the voice. Music comes from `music/make_music.py` at the cut's length. Voice sits at about
  −19 dB, music at about −30 dB under the voice.
- **Checks before delivery:** exactly 2:00, a still of every scene, audio levels measured, and no
  text under 22 px at 1080p.
