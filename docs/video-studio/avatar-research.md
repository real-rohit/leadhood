# Video Studio — Avatar mode: open-source research

Date: 2026-11-10. Star counts and "last push" come from the GitHub search API that day; npm versions come
from `npm view` that day. "Last release" is the newest npm or GitHub release.

Goal: a presenter video with no filming and no paid avatar API. Prod is a small VPS with **no GPU**, so
the main path must run **in the browser** (or on a CPU server). GPU models can only be an optional, paid
provider.

## 1. Browser talking heads

| Option | Stars | Last release / push | License | Notes |
|---|---|---|---|---|
| **TalkingHead** (met4citizen/TalkingHead) | 1.7k | npm `@met4citizen/talkinghead` 1.8.2 (Oct 2026), pushed Nov 2026 | MIT (code). Example avatars are **CC BY-NC / non-commercial** except `mpfb.glb` (CC0) | Best ready-made 3D talking head: `speakAudio({audio, words, wtimes, wdurations})` or Oculus `visemes/vtimes`. Lip-sync modules for en, de, fr, pt-BR, fi, lt, bn (no Hindi module; Azure-style visemes work for any language). Needs a full-body Mixamo-rigged GLB with all 52 ARKit + 15 Oculus viseme blend shapes. Real-time only, no export of its own (we would capture the canvas). |
| **three.js + @pixiv/three-vrm** | 2.3k | npm 3.5.5 (Jul 2026), pushed Oct 2026 | MIT | Loads any **VRM** model (VRoid Studio exports free VRM; many VRM models allow commercial use: the licence is inside the file's meta). Expressions `aa ih ou ee oh`, `blink`, humanoid bones for head and arms. `three` is already a frontend dependency. Small (≈150 kB). **Chosen as the 3D engine.** |
| **pixi-live2d-display** (guansss) | 1.5k | npm 0.4.0 (Dec 2023), pushed Aug 2024 | MIT (plugin). **Live2D Cubism Core is proprietary**; commercial use above a revenue threshold needs a Live2D licence | Anime-style 2D puppets look great, but the core SDK licence and the stale plugin (forks: `pixi-live2d-display-lipsyncpatch` 0.5.0-ls-8, `untitled-pixi-live2d-engine` 1.4.0) rule it out as the main path. |
| **Rive** (`@rive-app/canvas`) | 1.0k (rive-wasm) | npm 2.50.0 (Nov 2026) | MIT runtime; the editor is a paid SaaS | Excellent state-machine characters (a "mouth" number input can follow visemes). Every character must be drawn in the Rive editor first, so it is a good later add-on for branded mascots, not a starting point. |
| **Lottie** (`lottie-web`) | 32k | npm 5.13.0 (May 2025), pushed Sep 2025 | MIT | Pre-baked timelines; no runtime blend of mouth shapes without hacks (segment jumping). Fine for overlays and stickers, weak for lip sync. |
| **Ready Player Me** | – | **Shut down 31 Jan 2026** (Netflix deal); avatars can no longer be made or exported | – | Do not depend on it. TalkingHead docs list Avaturn (non-commercial free), MPFB (CC0, Blender), VRoid (VRM), Avatar SDK (paid) instead. |

## 2. Lip sync from audio or text

| Option | Stars | Last release / push | License | Notes |
|---|---|---|---|---|
| **Timings from the TTS** (ElevenLabs `/with-timestamps`, Azure viseme events) | – | – | – | Best quality and free once the TTS is paid: ElevenLabs returns per-character start/end seconds → we group them into words; Azure returns viseme IDs directly. Our core takes either. |
| **wawa-lipsync** (wass08/wawa-lipsync) | 214 | npm 0.0.2 (Nov 2025) | MIT | Real-time viseme guess from audio frequency bands (WebAudio analyser). Tiny, browser-only, rough. We reuse the idea as a fallback (energy envelope → jaw open) when no timings exist. |
| **Rhubarb Lip Sync** (DanielSWolf) | 2.8k | pushed Jun 2026 (v1.13 binaries) | MIT-style (custom notice) | Offline CLI (C++), CPU, ~0.5–1× real time; outputs Preston-Blair mouth shapes A–H/X from a WAV (+ optional transcript). Good for a **server-side CPU** fallback when a TTS gives no timings (e.g. uploaded voice). Not needed for MVP. |
| **HeadAudio / HeadTTS** (met4citizen) | 57 / 184 | pushed Nov / Oct 2026 | MIT | Browser audio→viseme model and in-browser Kokoro TTS with timestamps, from the TalkingHead author. Young; worth watching. |

## 3. Webcam puppet (drive the avatar with your face)

| Option | Stars | Last release | License | Notes |
|---|---|---|---|---|
| **MediaPipe Face Landmarker** (`@mediapipe/tasks-vision`) | 37.6k (mediapipe) | npm 1.2.2 (Nov 2026) | Apache-2.0 | 478 landmarks + 52 ARKit blend shapes + head matrix at 30+ fps in the browser (WASM/WebGL). Maps 1:1 to VRM expressions / TalkingHead morphs → "puppet mode". We also use it **once on a still photo** to find the eyes and mouth for "make my avatar". Loaded at run time from jsDelivr (no bundle cost). |

## 4. Server photo → talking-head models (GPU)

| Model | Stars | Last push | License | GPU need | Cost (rented GPU) | Notes |
|---|---|---|---|---|---|---|
| **LivePortrait** (KlingAIResearch) | 19.4k | Jun 2026 | MIT code, but uses **InsightFace** models (non-commercial) unless swapped | ~8 GB VRAM; ~12 ms/frame on RTX 4090; CPU is far too slow | ≈ $0.01–0.03 per 30 s clip on an A10/4090 (e.g. RunPod/Replicate) | Motion transfer from a driving video (no audio). Pair it with our puppet / viseme-driven driver video for very good photo realism. |
| **MuseTalk** (TMElyralab) | 6.9k | Sep 2025 | MIT-style code; model weights under their own terms (check SD-VAE / Whisper parts) | ≥ 4–8 GB VRAM, real time 30 fps on V100 | ≈ $0.01–0.02 per 30 s | Audio-driven mouth inpainting on an existing video: best lip quality for "dub my real face". Needs a base video. |
| **SadTalker** (OpenTalker) | 14.2k | Jun 2024 (stale) | Apache-2.0 (code) | ~6–8 GB VRAM, ~1–2 min per 30 s on a T4 | ≈ $0.02–0.05 per 30 s | One photo + audio → head motion + lips. Older, blurry teeth; unmaintained. |
| **Hallo / Hallo2 / Hallo3** (fudan-generative-vision) | 8.7k / 3.8k / 1.4k | Sep 2024 / Feb 2025 / Mar 2025 | MIT (code); Hallo3 builds on CogVideoX (own licence) | Hallo2: ~10–24 GB; Hallo3: A100 80 GB class; minutes per 10 s | ≈ $0.20–1.00+ per 30 s | Diffusion: best realism, slow and expensive. |
| **Wav2Lip** (Rudrabha) | 13.3k | Jun 2025 | **Non-commercial** (research only) | 2–4 GB | – | Not usable commercially. |

None of these run on the prod VPS. They fit only as an **optional "Realistic photo (GPU, paid)" provider**
behind the same `AvatarRenderer`/take interface, run on a rented GPU (RunPod / Replicate / Modal) and
billed per clip, after the owner turns it on.

## 5. Encoding in the browser

- **MediaRecorder** on `canvas.captureStream()` + a WebAudio `MediaStreamDestination`: works in every modern
  browser, WebM (VP8/VP9 + Opus) on Chrome/Firefox/Android, MP4 on Safari. Real-time (a 30 s clip takes 30 s).
- **WebCodecs + mediabunny** (Vanilagy/mediabunny, 7.5k stars, MPL-2.0, npm 1.65.2 Nov 2026): faster than
  real time and frame-exact. A good phase-2 upgrade; our renderer is already a pure `drawFrame(t)` so this
  is a drop-in.
- **Headless on the server**: the same page in Playwright/Chromium (pre-installed in CI, CPU only) can call
  `drawFrame(t)` frame by frame. SwiftShader WebGL is slow but works for the 2D engines; this is the path
  for MCP-started renders later.

## Decision

**Primary: our own engine-agnostic lip-sync core in TypeScript + two browser renderers, recorded with
MediaRecorder.**

1. **Lip-sync core (ours, MIT, tested):** words + timings (from `getSpeech`) → Oculus visemes (English
   letters, romanised Hinglish and Devanagari) → smoothed mouth shapes; seeded blinks; head motion;
   gestures. No dependency, deterministic per frame, so it works in the browser, in WebCodecs, or headless.
2. **Stock avatars:** procedural 2D presenters drawn on canvas (6 looks, no asset licences, light on
   phones, render headless on CPU). 
3. **Make my avatar:** a selfie/photo animated as a 2.5D puppet (mouth opening, eyelids, head sway). The
   eyes and mouth are found with MediaPipe Face Landmarker, or marked by three clicks when it can't load.
4. **3D avatars:** any VRM model (VRoid Studio, free) through `three` + `@pixiv/three-vrm` (MIT), with
   expressions mapped from the visemes. TalkingHead stays the documented upgrade if we want full-body
   ARKit avatars (its example avatars are non-commercial, so we would need our own GLBs).
5. **Optional paid GPU provider (later, off by default):** LivePortrait or MuseTalk on a rented GPU for a
   photo-real face, using the same take → Timeline v1 output.

Puppet mode (webcam → avatar via MediaPipe blend shapes) is a phase-2 add-on to the same renderers.
