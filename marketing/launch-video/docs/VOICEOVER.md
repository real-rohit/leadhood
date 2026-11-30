# Voiceover (optional version)

The film is designed to work **without** voiceover: every idea is carried by the picture and the
on-screen type. The VO version adds the brief's script, placed so that it never fights the
product UI. It sits under the problem beat, the assembly, across the three features, and on the logo.

| In → out (s) | Line | Picture underneath |
|---|---|---|
| 0.18 → 2.18 | "Sales conversations are everywhere." | Scattered conversation fragments |
| 2.22 → 4.21 | "VentaIQ brings them together." | Rows snap into the inbox; the panes assemble |
| 5.12 → 9.49 | "It understands context, automates action, and helps your team move faster." | Features 01 → 03 |
| 12.62 → 15.46 | "Meet VentaIQ — your Agentic CRM." | Logo lockup builds |

- **Voice:** Kokoro TTS, `af_heart` (natural, confident, mid-tempo). Pronunciation was checked with
  the phonemizer: *VentaIQ* → /ˈvɛntə ˌaɪˈkjuː/ ("Venta I-Q"), *CRM* → "C-R-M".
- **Mix:** under the voice the music ducks about 10 dB and the sound effects about 5 dB (350 ms release). The
  voice sits 8–14 dB above the bed on every line (measured).
- **Re-recording with a human voice:** keep the in-points above and record to roughly the same lengths.
  `audio/out/mix.wav` is the bed without VO; drop the new VO stem in as `audio/out/vo.wav`
  and run `python3 audio/score.py audio/cues.json audio/out` to rebuild `mix_vo.wav` with the same
  ducking.
