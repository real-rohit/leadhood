// Writes the demo workspace (same data the web capture uses) for the Flutter capture harness.
import { writeFileSync } from 'node:fs';
import { buildDemo, initialState, STORY_STEPS } from '../web/fixtures.mjs';

const demo = buildDemo(
  initialState({
    step: STORY_STEPS.handoff,
    assignedTo: 'u-priyanka',
    nfdDueAt: new Date('2026-10-09T11:30:00+05:30').toISOString(),
  }),
);
writeFileSync(new URL('./test/fixtures.json', import.meta.url), JSON.stringify(demo, null, 2));
console.log('wrote test/fixtures.json');
