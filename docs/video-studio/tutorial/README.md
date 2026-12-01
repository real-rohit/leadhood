# Video Studio tutorial (Hindi)

- `script.json`: 20 scenes (title, bullets, screenshot from `../screens/`, Hindi voice text).
- Voice: Gemini TTS through the VentaIQ MCP tool `studio_make_voiceover` (voice Kore,
  `gemini-2.5-flash-preview-tts`, language `hi`), one MP3 per scene in `audio/<id>.mp3`.
- `render-slides.mjs` (Playwright, Noto Sans Devanagari from `@fontsource`) makes one slide per
  caption sentence; `build-video.py` times them to the voice and joins the scenes with ffmpeg.
