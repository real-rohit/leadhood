import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * The person cut-out made on our own server (Robust Video Matting, MobileNetV3, ONNX on the CPU):
 * used when no Replicate key is set, so "Portrait mode (AI)" works without an outside service and
 * costs nothing. The model file is put in the image by the Dockerfile.
 */
export const LOCAL_MATTE_MODEL_DEFAULT =
  '/app/models/rvm_mobilenetv3_fp32.onnx';

/** Model file path (STUDIO_MATTE_MODEL overrides). */
export function localMatteModelPath(): string {
  return (
    (process.env.STUDIO_MATTE_MODEL || '').trim() || LOCAL_MATTE_MODEL_DEFAULT
  );
}

/** The compiled worker next to this file (absent under ts-jest / ts-node). */
function workerPath(): string {
  return join(__dirname, 'local-matte.worker.js');
}

let runtimeOk: boolean | null = null;

/** True when the model, the worker and the ONNX runtime are all here. */
export function localMatteAvailable(): boolean {
  if (process.env.STUDIO_LOCAL_MATTE === 'off') return false;
  if (!existsSync(localMatteModelPath()) || !existsSync(workerPath()))
    return false;
  if (runtimeOk === null) {
    try {
      // The native binary for this very CPU must be there (the image keeps only its own arch).
      const pkg = dirname(require.resolve('onnxruntime-node/package.json'));
      runtimeOk = existsSync(
        join(
          pkg,
          'bin',
          'napi-v6',
          process.platform,
          process.arch,
          'onnxruntime_binding.node',
        ),
      );
    } catch {
      runtimeOk = false;
    }
  }
  return runtimeOk;
}

/** CPU threads for the model (the box also runs the API, Postgres and WhatsApp). */
function threads(): number {
  const n = Number(process.env.STUDIO_MATTE_THREADS);
  return Number.isFinite(n) && n >= 1 && n <= 16 ? Math.floor(n) : 3;
}

/** Longest time one cut may take: 8× its length + 2 min (model load, slow box). */
export function localMatteTimeoutMs(durMs: number): number {
  return Math.round(Math.max(0, durMs) * 8 + 120_000);
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Makes the matte of `input` into `output` (W×H, 30 fps, white = person). One at a time per
 * process; the worker runs at low priority and is killed after the time limit.
 */
export function runLocalMatte(
  input: string,
  output: string,
  size: { width: number; height: number },
  durMs: number,
): Promise<void> {
  const run = () =>
    new Promise<void>((resolve, reject) => {
      const W = Math.max(2, Math.round(size.width / 2) * 2);
      const H = Math.max(2, Math.round(size.height / 2) * 2);
      const args = [
        workerPath(),
        localMatteModelPath(),
        input,
        output,
        String(W),
        String(H),
        String(threads()),
      ];
      const useNice = process.platform === 'linux';
      const child = useNice
        ? spawn('nice', ['-n', '10', process.execPath, ...args], {
            stdio: ['ignore', 'pipe', 'pipe'],
          })
        : spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      child.stderr.on('data', (d: Buffer) => {
        err = (err + d.toString()).slice(-2000);
      });
      const timer = setTimeout(
        () => child.kill('SIGKILL'),
        localMatteTimeoutMs(durMs),
      );
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `local matte failed (${signal ?? code}): ${err.trim().slice(-500)}`,
            ),
          );
      });
    });
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}
