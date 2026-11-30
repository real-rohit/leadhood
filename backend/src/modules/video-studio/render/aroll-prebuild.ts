import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runFfmpeg } from './ffmpeg-runner.js';
import { buildArollPieces, type RenderPlanInput } from './filter-graph.js';

export interface PrebuildOptions {
  /** Work dir: the pieces, the list and the joined file go here. */
  cwd: string;
  /** For the whole A-roll (all pieces + the join). */
  timeoutMs: number;
  signal?: AbortSignal;
  /** 0–1 share of the A-roll done. */
  onProgress?: (fraction: number) => void;
}

/**
 * Encodes the A-roll one piece at a time and joins the pieces into one file, so the main render
 * reads a single A-roll input (see RenderPlanOptions.prebuiltAroll). Returns the joined file's
 * absolute path and the layout warnings.
 */
export async function prebuildAroll(
  input: RenderPlanInput,
  opts: PrebuildOptions,
): Promise<{ path: string; warnings: string[] }> {
  const plan = buildArollPieces(input);
  const deadline = Date.now() + opts.timeoutMs;
  const left = () => Math.max(1000, deadline - Date.now());
  const totalMs = Math.max(
    1,
    plan.pieces.reduce((s, p) => s + p.durMs, 0),
  );
  let doneMs = 0;
  try {
    for (const asset of plan.assets)
      await writeFile(join(opts.cwd, asset.name), asset.content);
    for (const piece of plan.pieces) {
      opts.signal?.throwIfAborted();
      await runFfmpeg(piece.args, {
        cwd: opts.cwd,
        durationMs: piece.durMs,
        timeoutMs: left(),
        signal: opts.signal,
        onProgress: (f) =>
          opts.onProgress?.((doneMs + f * piece.durMs) / totalMs),
      });
      doneMs += piece.durMs;
      opts.onProgress?.(doneMs / totalMs);
    }
    await writeFile(join(opts.cwd, plan.listName), plan.list, 'utf8');
    await runFfmpeg(plan.concatArgs, {
      cwd: opts.cwd,
      durationMs: 0,
      timeoutMs: left(),
      signal: opts.signal,
    });
  } finally {
    await Promise.all(
      [...plan.pieces.map((p) => p.output), plan.listName].map((f) =>
        rm(join(opts.cwd, f), { force: true }).catch(() => undefined),
      ),
    );
  }
  return { path: join(opts.cwd, plan.output), warnings: plan.warnings };
}
