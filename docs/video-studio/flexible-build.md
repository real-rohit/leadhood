# Flexible studio: presets over independent choices

One studio makes any kind of video. How a video is made is four choices
(`backend/src/modules/video-studio/studio-build.util.ts`):

| Choice | Values |
| --- | --- |
| `presenter` | `camera` (own takes), `avatar`, `none` (scenes only) |
| `voice` | `take` (camera only), `ai_voice` (ElevenLabs stock or clone), `veo_audio` (the AI clips' own sound), `music`, `none` |
| `scenes` | default picture per script line: `auto`, `product`, `ai_video`, `ai_image`, `upload`, `none` |
| `sceneTool` | default "Generate with" tool for AI scenes: `auto` or a tool id (`flow:<model>`, `veo:<model>:<mode>`, ...) |

Presets: `on_camera`, `faceless`, `avatar` (the old modes, fixed, saved build JSON is ignored, so old
projects behave exactly as before), `pure_ai` (presenter none, AI clip per scene, AI voice) and
`custom`. Pure AI and Custom are `studio_projects.mode = 'custom'` with the choices in
`studio_projects.settings.build`. No migration.

## Pipeline

- The presenter picks the pipeline: camera → on_camera steps, avatar → avatar steps, none → the
  faceless steps (narrate → pick → … → timeline).
- Voice other than `ai_voice` without a presenter: the narrate step makes a **silent track**
  (word timings guessed at 130 wpm, no TTS call, $0). Captions show the lines as on-screen text.
- `veo_audio`: AI clip B-roll gets `audio: 1` on the timeline; the render engine
  (`render/filter-graph.ts`) mixes the clip's own sound under the (silent) voice. The ffmpeg
  fallback and the editor preview play clips muted.
- `music`: the music track plays even when the music setting is off, louder and not ducked.

## Scenes

- Each script slot may carry `tool` (its own "Generate with" pick). The tool fixes the kind
  (own media → product photo, AI picture, AI clip). Without a presenter every line without a slot
  gets a `c_<lineId>` slot from the scene default.
- The planner prices a scene with its own tool (`planBroll` `slotPricing`). The per-video clip
  count and dollar caps still apply to every clip.
- Google Flow (`costKind: own_plan`, 0 VentaIQ credits) works wherever AI clips are allowed, also
  when paid AI clips (`broll.aiVideo`) are off. With paid clips off a fallback to a paid provider
  is refused, so nothing is spent.

## Surfaces

- Web: Script step → "How this video is made" card; per-line "Generate this scene with";
  New video / Brainstorm / morning briefs offer Pure AI.
- API: `PUT /video-studio/projects/:id/build`; `preset` and `build` on `POST /projects`.
- MCP: `studio_set_project_build`; `preset` / `build` on `studio_create_project`; `tool` on
  script slots in `studio_update_script`.
