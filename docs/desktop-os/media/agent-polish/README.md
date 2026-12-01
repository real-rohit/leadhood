# Agent polish — media and critique status

Branch `claude/desktop-os-agent-polish`. Screens 1440×900 @2x, video `agent-polish.mp4` (25 s, H.264,
1440×900; the ~3 s blank window while `next dev` compiles the Leads route is cut).
Re-record: `cd frontend && npx next dev -p 3000 --webpack`, then
`node tests/desktop-os/record-agent-polish.mjs shots|video`.

| file | shows |
|---|---|
| after-01-hero-idle | orb, greeting, 56 px glass composer, capsule chips |
| after-02-hero-typing | orb listening (no square behind it) |
| after-03-hero-thinking | the input at the same height, orb pulsing as the answer's avatar |
| after-04 / 05 | streamed answer in the glass bubble |
| after-06-dock-popover | the dock chat as Dock.tsx renders it today (old container) |
| after-06b-dock-popover-with-dock-swap | the same with `DockAgentPopover` swapped in (arrow, centred) |
| after-07-takeover | bar in the title bar, thin edge glow, caption above the field's section, no dock tooltip |

## Design critique round 1 (18 items)

Fixed here: 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 15, 17 (17 needs the Dock.tsx swap below).

For the lead (shell / Leads page code, not in this branch's scope):
- 1 side strip ≥ 16 px from the widgets.
- 2 `.vq-window` insets: menu bar + 16, strip + 16, 16, dock top − 16 (today + 10 / 80 / 20 / 92).
- 9, 14 Leads page: label baselines, the "Customer silent for" helper, the serif heading, the "—" /
  "Filtering…" stat.
- 16 AppWindow: a skeleton (or hidden until first paint) instead of a blank panel with a spinner.
- 18 widgets.

Swap in `Dock.tsx`: replace the `<AnimatePresence>{chatOpen ? <motion.div className="vq-pop vq-glass" …>`
block with

```tsx
import { DockAgentPopover } from './agent/DockAgentPopover';
<DockAgentPopover
  open={chatOpen}
  apps={apps}
  anchor={() => dockRef.current?.querySelector('[data-dock-app="agent"] .vq-dock__btn')}
  onMouseEnter={() => agentHover(true)}
  onMouseLeave={() => agentHover(false)}
  onPointerDown={() => { chatPinned.current = true; }}
  onMouseMove={(e) => { e.stopPropagation(); mouseX.set(Infinity); }}
/>
```

then remove `popAt` and its effect. The popover keeps the `.vq-pop` class, so the click-outside check
still works.
