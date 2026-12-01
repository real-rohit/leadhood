#!/usr/bin/env node
// Copies the Custom Dashboards runtime shim (window.ventaiq / claude / openai) from the
// web app to the mobile app, so a dashboard behaves the same on web and in the app.
// Re-run after editing SHIM in frontend/src/components/custom-dashboards/runtime.ts:
//   node scripts/export-dashboard-runtime.mjs
// mobile/test/dashboard_runtime_test.dart fails while the copy is out of date.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'frontend/src/components/custom-dashboards/runtime.ts');
const out = resolve(root, 'mobile/assets/dashboard_runtime.js');

const text = readFileSync(src, 'utf8');
const m = text.match(/export const SHIM = String\.raw`([\s\S]*?)`;/);
if (!m) throw new Error(`No SHIM in ${src}`);
if (m[1].includes('${')) throw new Error('SHIM must stay a plain string (no ${…})');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, m[1]);
console.log(`Wrote ${m[1].length} chars to ${out}`);
