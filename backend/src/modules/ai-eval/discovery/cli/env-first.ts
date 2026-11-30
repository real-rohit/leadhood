/**
 * Imported first by run-discovery-eval.ts: queues and crons read this when the app module loads,
 * so an eval run never starts background jobs that spend real AI money.
 */
process.env.DISABLE_BACKGROUND_WORKERS = 'true';
export {};
