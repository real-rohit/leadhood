# AI Agent super-agent: cosmetic / motion plan

## Status and changes (updated 2026-11-10)

Started 2026-11-10 (owner: "do the cosmetic changes we had planned"). What changed since this plan
was written, and what it means for the phases below:

- **No alert sounds (owner rule, 2026-11-04, `63b296ade`).** Phone alerts use a silent channel, and
  the web and in-app nudge chimes are gone. C3.4 and C3.6 change: no alert / suggestion earcons on
  either platform, ever. Celebrations are visual + haptic; a soft sound plays only on the member's
  own tap (Save outcome, Confirm, Done, Send) and only with the member's **Sounds** switch
  (`aiAgentSounds`, already in Team → member → Phone & app). The mic start/stop earcon stays (own tap).
- **Animations setting already exists.** `aiAgentMotion` (full / less / off) is in the member
  config, its web control, i18n and MCP. C1.3 is now only: make web and phone obey it.
- **C1.1 and C1.2 are done** (this branch): `design/tokens.json` `motion` block, generated
  `--motion-*` CSS variables (with the reduced-motion / `data-vq-motion` rules), the TS `motion`
  object and Flutter `AppMotion`.
- **Fixed outside this plan** (keep them when restyling): dark pulse card insight pills drawn as
  plain pills (Material 3 chips ignored their dark colours), Power Hour chips use `color:`, the
  Tasks agent strip is one compact row with Hide for today, the after-call sheet has the
  follow-up shortcuts, the thread no longer snaps to the end while scrolling.
- **Playwright (C4.3):** use it if the frontend has it set up; otherwise check reduced motion in
  the browser preview with `document.getAnimations().length`.

- **Web half done (2026-11-10, branch `cosmetics-web`).** C1.3 web (the dashboard layout sets
  `<html data-vq-motion>` and the Sounds switch), C1.4 (`scripts/check-motion-literals.mjs` in
  `npm run lint`; the blanket `0.001ms` rule and every per-file reduced-motion block are gone, all
  entrances use fill `backwards`), C2.1 (`AgentOrb` states + `useLoopSlot`), C2.3 (`pacer.ts`),
  C2.4 (steps panel morphs into the saved steps row; wait ladder with a reply skeleton), C3.1
  (`useEntranceCap`), C3.2 (hero reveal once a day), C3.3 (`skeletons.tsx`), C3.4 (`celebrate.ts`
  ladder, `sounds.ts` tap sound), C3.6 web (toast arrive + "+n" pop, silent), C4.1, and C4.3 as
  `tests/agent-motion.css.spec.ts` (static page, no server). Shared motion CSS is
  `frontend/src/components/assistant/motion.css`. Not done on the web: the 12 s "Retry" button
  (a retry while the server turn may still be acting can repeat an action; Stop stays in the
  composer), Mantine's own popover / modal transitions (they do not read the tokens; setting
  `respectReducedMotion` on the theme is an app-wide change), the keyboard-only Playwright run
  (needs a running app).

Owner decision 2026-11-03: the functional super-agent work ships first (capabilities, context, tools,
Instructions, Brain page, settings, call summary, quotes). Everything in this file is **look and
feel only** and runs later, this week-end or next week, if AI quota allows. Nothing here changes
what the copilot can do; every item below keeps a plain, working fallback in the functional build.

Source: the full spec (`docs/ai-agent/super-agent-spec.md`, §4.4–4.7, §5.1, §5.3, polish parts of
WS-G / WS-J, workstreams WS-H and WS-I). Rules still apply: tokens only from `design/tokens.json`,
English app text with i18n, reduced-motion respected, no new heavy dependencies.

## What the functional build ships instead (so nothing waits on this plan)

| Surface | Functional now | Cosmetic later |
|---|---|---|
| Streaming replies | whole reply appears when ready (160 ms fade, no typing) | word pacer, thinking morph, wait ladder copy |
| Orb | static orb, state shown by colour/icon | state machine, breathe loop, loop budget |
| Lists, cards, sheets | plain Mantine / Flutter widgets, instant | staggered entrances, Hero, view transitions |
| Loading | simple spinner / "Working…" line | skeleton screens per card type |
| Success | snackbar "Sent" / "Saved" | celebration ladder, earcons, haptic vocabulary |
| Morning Edition | plain sections | hero reveal (ink / paper / rule-draw) on first open of the day |
| Nudge banner | static banner with actions | arrive animation, stack "+n" motion |

## Phase C1: motion foundation (web + mobile, ~1.5 days)

1. *(done)* `design/tokens.json` `motion` block: effects 120/200/320, standard 220/320, spatial
   260/400/560 + springs, stagger 60 × 6, stream wordMs 12, loops breathe 4200 / maxOnScreen 2.
2. *(done)* `scripts/gen-design-tokens.mjs` emits CSS variables (`--motion-effects-*`, `--motion-standard-*`,
   `--motion-spatial-*`, curves, `--motion-stagger-step`, `--motion-stream-word`) into
   `tokens.generated.css`, the TS object, and `AppMotion` (`Duration`, `Curve`,
   `SpringDescription`) in `tokens.g.dart`.
3. Reduced-motion contract: `@media (prefers-reduced-motion: reduce)` and
   `html[data-vq-motion="off"]` set every motion variable to `0ms`; `"less"` zeroes spatial and
   stagger, keeps effects *(the CSS rules are generated; done)*. Member setting `aiAgentMotion`
   (full / less / off) + i18n + MCP *(exists)*. To do: the web sets `data-vq-motion` on `<html>`
   from the member's setting; the phone reads it in `AgentMotion.of(context)`.
4. `scripts/check-motion-literals.mjs` (lint): no literal durations and no animated `filter` under
   `frontend/src/components/assistant/**`, the inbox composer files and `app/dashboard/layout.tsx`.
   Remove the blanket `0.001ms !important` rule once every class reads the variables.
5. Mobile `agent_motion.dart` rewrite: `AgentMotion.of(context)`, `Entrance` (Fade + Slide),
   `animateOnce`, `StaggerGroup` with a per-screen cap of 6 and tap/scroll skip, `CountUp`,
   `PulseBudget` (max 2 loop controllers, priority thinking/listening orb > alert ring > first
   critical card > none).

## Phase C2: orb, streaming, thinking (~1.5 days)

1. Web orb state machine: idle | listening | thinking | speaking | success | alert | offline.
   `useLoopSlot(priority)` registry: at most 2 infinite animations on screen; small orbs (28 px
   header/pane, 40 px composer) are static frames; the hero orb animates only while visible
   (`IntersectionObserver`) and the tab is visible. One-shot (≤ 3 iterations) for
   `vq-health-pulse`, `vq-focus-pulse`, `vq-live-dot`, `vq-now-dot`.
2. Mobile `agent_orb.dart`: one controller, runs only while `ModalRoute.isCurrent`, under
   `TickerMode`, mode not idle; idle = static painter with a 4.2 s breathe only when `PulseBudget`
   grants a slot. No `visibility_detector`.
3. Streaming: `pacer.ts` / `streaming_text.dart` pace only real `text` deltas (one word per
   `stream.wordMs` via rAF, `Intl.Segmenter` with grapheme fallback, no delay when hidden).
   Blocks render on the `blocks` frame, never gated on the text animation (delete the `typed`
   gate and `TypewriterText` on web, the `_textDone` gate on mobile).
4. Thinking panel: `ThinkingSteps` morph in place (`Collapse` + gated `startViewTransition`),
   persisted steps, Stop button. Wait ladder: 0–1 s nothing, 1–3 s skeleton, > 3 s status
   sentence, 12 s "Taking longer… Retry".

## Phase C3: choreography, skeletons, celebration, sound, haptics (~2 days)

1. Entrance cap per screen (`.vq-rise` reads `--vq-i` capped at 6; items after the 6th appear
   with the 6th; tap or scroll ends pending entrances). Standard tier (220 ms) for rows, chips,
   steps, sheets; spatial tier only for hero moments; effects tier for colour/alpha.
2. Hero reveal (ink / paper / rule-draw) for the first unseen Morning Edition of the day only,
   never in the companion pane.
3. Skeletons per card type: web `Skeleton` sets, mobile `agent_skeletons.dart` (shimmer already a
   dependency).
4. Celebration ladder (de-duplicated by event id): a soft sound only on paths that start from the
   member's own tap in the same event loop (outcome chip, Confirm, Done, Send), gated by
   `aiAgentSounds`; socket-driven wins are visual + haptic only. **No alert or suggestion earcons**
   (owner rule 2026-11-04).
5. Mobile `agent_haptics.dart` vocabulary: pick / arrive / commit / win; nudge banner one
   `arrive`, urgent two, no loops.
6. Nudge banner motion (arrive, stack "+n"; silent, haptic only), `SliverAnimatedList` on the agent screen, `Hero`
   avatar, quick-action chip transitions.

## Phase C4: accessibility and verification (~1 day)

1. Web: remove `aria-live` from `.vq-thread` and `ThinkingSteps`; one visually hidden
   `role="status" aria-live="polite" aria-atomic` node announces "Working…", the status sentence
   and the tidied reply once; steps list `role="log"`; alerts (handoff, hot_reply) `role="alert"`;
   rows `<li>` with sibling `<button>`s; urgency icon + text.
2. Mobile: remove `liveRegion: true` from the thread; `SemanticsService.announce` on "Working…",
   the status sentence and the finished reply; alerts announced assertively.
3. Playwright reduced-motion run asserts `document.getAnimations().length === 0`; keyboard-only
   run inbox → pane → "Use suggestion" → composer.
4. Flutter profile-mode run on an API 28 / 3 GB phone in the PR checklist; `flutter analyze`
   with the SDK at `~/development/flutter/bin`.

## Estimate

About 6 engineer-days of agent work; roughly 3 % of the AI quota if done with 1 implementer per
phase and 1 reviewer. Order C1 → C2 → C3 → C4; each phase ships on its own.
