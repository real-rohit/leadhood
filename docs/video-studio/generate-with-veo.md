# Generate with: Veo 3.1 modes and the B-roll tool picker

Every B-roll slot (and the project / org defaults) can pick the tool that makes it.

## Tools

| Group | Tool id | Cost | Needs |
| --- | --- | --- | --- |
| Your own media | `own_media` | free (Ken Burns on photos) | a product photo or video |
| Veo 3.1 | `veo:<model>:<mode>` | credits (System Console price) | Gemini key |
| Other AI video | `<provider>:<model>` (fal, Replicate, Runway) | credits | that provider's key |
| External | `<provider>:<model>` registered by another module (Google Flow) | `own_plan` | e.g. the Chrome extension online |
| AI picture | `ai_image` (Nano Banana) | credits | Gemini key |
| Import | `import_file` | free | a video file (≤140 MB) |

Veo models and modes (`backend/src/modules/video-studio/providers/veo-modes.util.ts`):

| Model | id | text | ingredients | frames | extend |
| --- | --- | --- | --- | --- | --- |
| Veo 3.1 Lite | `veo-3.1-lite-generate-preview` | yes | no | no | no |
| Veo 3.1 Fast | `veo-3.1-fast-generate-preview` | yes | yes | yes | yes |
| Veo 3.1 Quality | `veo-3.1-generate-preview` | yes | yes | yes | yes |

- Text: 4 / 6 / 8 s; the product photo is the first frame when there is one.
- Ingredients: up to 3 reference photos (`referenceType: asset`), by default the product's own photos; 8 s.
- Frames: first frame (default the slot photo) and a last frame; 8 s.
- Extend: continues a Veo clip of the same video by 7 s (720p). The clip's Gemini file uri is kept on
  the asset (`meta.veoVideoUri`) and works for about 2 days.
- Veo makes 9:16 and 16:9 only.

**To verify with the first real call of each mode** (the Gemini docs could not be read from the
build session): the request field shapes in `buildVeoRequestBody`, whether Lite takes a last frame,
and the per-mode clip lengths and billing.

## Prices

Veo prices come from the System Console media price table (credits are charged at these):
`gemini:veo-3.1-lite*` 0.05, `gemini:veo-3.1-fast*` 0.10, `gemini:veo-3.1-generate*` 0.40 USD per
second (720p list price with audio), plus Nano Banana rows (`gemini:gemini-2.5-flash-image*`,
`gemini:gemini-3-pro-image*`, per call). Check them against ai.google.dev/gemini-api/docs/pricing and
edit them in System Console. The price-table.ts numbers are only a fallback.

## API

- `GET /video-studio/generate-tools?projectId=&slotId=&aspect=&seconds=`: the tools, and per slot the
  tool in use and the AI suggestion (the saved default when it can run, own media for a product slot,
  else the cheapest credits tool that fits; a tool billed by the person's own plan is never
  auto-suggested).
- `GET /video-studio/projects/:id/broll/:slotId/quote?tool=`: price of one tool on one slot.
- `POST /video-studio/projects/:id/broll/:slotId/generate-with`: `{ tool, prompt?, veo?, confirmCostUsd? }`.
  The cost is checked before the slot changes.
- `PUT /video-studio/projects/:id/broll/:slotId/import?mimeType=`: the file bytes.
- Setting `broll.defaultTool` (`auto` or a tool id), org-wide and per project.
- MCP: `studio_list_generate_tools`, `studio_generate_broll`.

## Adding a provider from another module (Google Flow)

Implement `StudioVideoProvider` (with `picker: { costKind: 'own_plan', needs: ['chrome_extension'] }`
and `unavailableReason(orgId)`) and call `StudioVideoProviderRegistry.register(provider)` in
`onModuleInit`. It then appears in the picker, `studio_list_generate_tools` and `get()`; it is never
used as a silent fallback.
