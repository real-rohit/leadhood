/**
 * Side-effect import for one-off scripts: must be the FIRST import. Modules read
 * DISABLE_BACKGROUND_WORKERS while they load (inbox / follow-ups / broadcasts register their
 * workers and crons at import time), so setting it after `import { AppModule }` is too late and
 * the script would run prod schedulers a second time (2026-11-03: two follow-ups sent twice).
 */
process.env.DISABLE_BACKGROUND_WORKERS ??= 'true';
export {};
