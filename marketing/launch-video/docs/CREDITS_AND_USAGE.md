# Final list: fonts, logos, screenshots, badges, audio

## Fonts used in the film

| Font | Weights in use | Where | Licence |
|---|---|---|---|
| **Fraunces** (variable) | 500 | Headlines, feature labels, wordmark, CTA pill | SIL OFL 1.1 (Google Fonts), `assets/fonts/OFL-Fraunces.txt` |
| **Inter** (variable) | 500, 600 | Eyebrows (`01 / 03`), step lists, end-card secondary lines | SIL OFL 1.1 (Google Fonts), `assets/fonts/OFL-Inter.txt` |
| Fraunces, Inter | as shipped | Inside the web captures (the product's own UI fonts) | SIL OFL 1.1 |
| Roboto | 400–700 | Inside the mobile captures (Android default face) | Apache 2.0 / OFL |

## Logos

| Asset | Where |
|---|---|
| VentaIQ mark: `frontend/public/brand/ventaiq-logo.png` → `assets/brand/ventaiq-mark-cutout.png` (background removed, mark untouched) | End-card lockup, 12.5 s → end |
| "Venta" + gold "IQ" wordmark, set in Sora 700 the same way as `frontend/src/app/marketing.css` (`.mkt-brand-text span`) | End-card lockup, "Meet VentaIQ.", "Sell smarter with VentaIQ." |
| The product's own header logo | Inside the web captures (assembly + ecosystem shots) |

No third-party logos, customer logos or partner marks appear.

## Screenshots (real renders of this repo's code; demo workspace data)

| Capture | Seconds on screen |
|---|---|
| `web/inbox-unselected.png` (9 list rows as fragments + list pane) | 0.0 – 2.6 |
| `web/inbox-overview.png` (header, nav, list, chat, AI panel; F1 bubbles; F3 "after") | 2.2 – 5.1, 5.3 – 6.7, 8.6 – 10.1 |
| `web/chat-enquiry.png` | 5.0 – 6.7 |
| `web/followup-open.png`, `followup-typed.png`, `followup-filled.png` | 6.5 – 8.0 |
| `web/followup-saved.png` (toasts) | 8.0 – 8.4 |
| `web/chat-autoreply.png` | 8.2 – 8.9 |
| `web/chat-handoff.png` | 9.9 – 12.6 |
| `mobile/mobile-chat.png`, `mobile/mobile-inbox.png` | 10.1 – 12.6 |

## Store badges

| Badge | Used? |
|---|---|
| Apple "Download on the App Store": official SVG from developer.apple.com (`assets/badges/app-store-badge-black.svg`) | Downloaded. **Not shown**, because the official Google Play badge could not be obtained in this environment, and one badge alone would be unbalanced |
| Google Play "Get it on Google Play" | Not available here (host blocked); not redrawn |

The end card carries the availability line as type: *"Available on Web, Google Play and App Store"*.
Add the official Google Play badge as `assets/badges/google-play-badge.png` and re-render to show both badges.

## Audio

| Element | Source | Licence |
|---|---|---|
| Music: 120 BPM, D minor → F major, 18.0 s | Original; synthesised in `audio/score.py` (numpy, no samples) | Original work for VentaIQ |
| Sound design: clicks, pops, whooshes, impacts, chimes | Original; synthesised in `audio/score.py` from the film's cue sheet | Original work for VentaIQ |
| Voiceover (VO version only) | Kokoro-82M TTS (`kokoro-v1.0.onnx`, voice `af_heart`), via `kokoro-onnx` | Model: Apache 2.0 |

No copyrighted music or third-party audio is used.
