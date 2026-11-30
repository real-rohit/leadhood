# Desktop agent centre (agent polish, experimental)

| file | what |
|---|---|
| `orbSignal.ts` | Mood + decaying energy, read every frame (no React re-renders while typing). |
| `AgentComposer.tsx` | 56 px glass pill (48 px compact), cycling example placeholder, one button that morphs Mic / Send / Stop. |
| `useMic.ts` | Browser speech recognition for the words + an analyser for the orb's level. Hidden where the browser has no recognition. |
| `SuggestionChips.tsx` | Equal-width chip grid (3 → 2 with a full-width last chip → 1 by container width); a scrolling row in the popover. |
| `agentChat.ts` | The shared conversation: streamed answers (`/assistant/chat/stream`, falls back to `/assistant/chat`), stop, cursor runs, "Let agent do it" offers in the popover. |
| `DockAgentPopover.tsx` | The dock chat as a macOS popover with an arrow at the Agent icon. Dock.tsx keeps the open / close logic. |
| `agent.css` | Styles (tokens and `--motion-*` only). |

`../DesktopAgent.tsx` is the hero + popover body and re-exports `useAgentSend`, `useCursorBusy`,
`useDesktopChat` so the shell's imports stay the same.

Media: `docs/desktop-os/media/agent-polish/` (before / after at 1440×900 @2x, `agent-polish.mp4`),
re-record with `node tests/desktop-os/record-agent-polish.mjs shots|video` against `next dev`.
