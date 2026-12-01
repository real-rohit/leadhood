# CBV3 feature videos (V1)

Five owner explainer videos for the chat brain v3 program: 1920x1080, 30 fps, English on screen,
Hindi voice-over (Gemini TTS, voice "Sulafat", model `gemini-3.8-flash-tts`).
Rendered MP4s live outside git in the main checkout: `marketing/cbv3-feature-videos/*.mp4`.

| Folder | What |
|---|---|
| `narration/<video>.json` | Hindi voice text (Devanagari) + English subtitle lines per scene |
| `specs/<video>.json` | what each scene shows: title, real screen (shots + zoom boxes), diagram, numbers, recap |
| `tools/capture.mjs` | real screenshots of the local app at 3840x2160 (demo org, local tokens) |
| `tools/tts.py`, `tools/voice_all.py` | Gemini TTS per scene; key read from `backend/.env` at run time |
| `tools/check_voice.py` | transcribes each clip back and flags fillers / garbled words |
| `tools/build.py` | builds each HyperFrames project from narration + spec + voice length |
| `tools/render.sh` | `npx hyperframes check` + render to the main checkout |
| `seed/*.sql` | fictional demo data for the local org "Demo Stone Traders" (`d3e00000-…d3e0`), delete section at the bottom |

Rebuild: `python3 tools/voice_all.py <video>` → `python3 tools/build.py <video>` → `tools/render.sh <video>`.
Screens and voice clips are not committed; captures go to the session scratchpad and are copied into
`projects/<video>/assets/` by `build.py`.

Every number on screen comes from `docs/ai/CHAT_BRAIN_V3_TRACKER.md` or the dry-run docs in `docs/ai/`.
All screens are from the local app on fictional demo data; no real customer data.
