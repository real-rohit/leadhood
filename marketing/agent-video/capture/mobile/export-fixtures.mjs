// Writes the demo story (same data as the web capture) for the Flutter harness.
import { writeFileSync } from 'node:fs';
import { buildMobileDemo } from '../web/fixtures.mjs';

writeFileSync(new URL('./test/fixtures.json', import.meta.url), JSON.stringify(buildMobileDemo(), null, 2));
console.log('wrote test/fixtures.json');
