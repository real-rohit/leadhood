/**
 * Child process: makes the person matte of one cut (Robust Video Matting, MobileNetV3, ONNX on
 * the CPU). Runs apart from the API so a slow or crashed model never touches it.
 *
 * argv: <model.onnx> <cut.mp4> <out matte.mp4> <width> <height> <threads>
 * Output: gray H.264 (white = person), same size as the cut, 30 fps, no sound.
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

async function main(): Promise<void> {
  const [modelPath, input, output, wArg, hArg, threadsArg] =
    process.argv.slice(2);
  const W = Number(wArg);
  const H = Number(hArg);
  if (!modelPath || !input || !output || !(W > 0) || !(H > 0))
    throw new Error('bad arguments');
  // Like every ffmpeg here: the first thing the kernel kills when memory runs out, never the API.
  try {
    writeFileSync('/proc/self/oom_score_adj', '1000');
  } catch {
    /* not Linux */
  }
  // Loaded here only (typed loosely): the API never loads the native runtime.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ort: any = require('onnxruntime-node');
  const session = await ort.InferenceSession.create(modelPath, {
    intraOpNumThreads: Math.max(1, Number(threadsArg) || 3),
    interOpNumThreads: 1,
    executionMode: 'sequential',
    graphOptimizationLevel: 'all',
  });
  const px = W * H;
  const frameBytes = px * 3;
  const dec = spawn('ffmpeg', [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-i',
    input,
    '-vf',
    `scale=${W}:${H},fps=30`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-',
  ]);
  const enc = spawn('ffmpeg', [
    '-y',
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-s',
    `${W}x${H}`,
    '-r',
    '30',
    '-i',
    '-',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    output,
  ]);
  const encDone = new Promise<number>((res) =>
    enc.on('close', (code) => res(code ?? 1)),
  );
  const decDone = new Promise<number>((res) =>
    dec.on('close', (code) => res(code ?? 1)),
  );
  dec.stderr.on('data', (d) => process.stderr.write(d));
  enc.stderr.on('data', (d) => process.stderr.write(d));

  // Recurrent state starts empty; the model keeps it frame to frame (steady edges).
  const zero = () =>
    new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]);
  let rec: unknown[] = [zero(), zero(), zero(), zero()];
  // 0.375 of 720p keeps hair and fingers; lower is faster but looser.
  const ratio = new ort.Tensor('float32', new Float32Array([0.375]), [1]);
  const src = new Float32Array(3 * px);
  const gray = Buffer.alloc(px);
  let pending: Buffer = Buffer.alloc(0);
  let frames = 0;
  for await (const chunk of dec.stdout as AsyncIterable<Buffer>) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= frameBytes) {
      const f = pending.subarray(0, frameBytes);
      for (let i = 0, p = 0; i < px; i++, p += 3) {
        src[i] = f[p] / 255;
        src[px + i] = f[p + 1] / 255;
        src[2 * px + i] = f[p + 2] / 255;
      }
      pending = pending.subarray(frameBytes);
      const out = await session.run({
        src: new ort.Tensor('float32', src, [1, 3, H, W]),
        r1i: rec[0],
        r2i: rec[1],
        r3i: rec[2],
        r4i: rec[3],
        downsample_ratio: ratio,
      });
      rec = [out.r1o, out.r2o, out.r3o, out.r4o];
      const pha = out.pha.data as Float32Array;
      for (let i = 0; i < px; i++) {
        const v = pha[i] * 255;
        gray[i] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
      }
      if (!enc.stdin.write(gray))
        await new Promise((r) => enc.stdin.once('drain', r));
      frames++;
    }
  }
  enc.stdin.end();
  const [decCode, encCode] = await Promise.all([decDone, encDone]);
  if (decCode !== 0 || encCode !== 0 || frames === 0) {
    throw new Error(
      `matte failed (decode ${decCode}, encode ${encCode}, frames ${frames})`,
    );
  }
  process.stdout.write(JSON.stringify({ frames }) + '\n');
}

main().then(
  () => process.exit(0),
  (err) => {
    process.stderr.write(`${(err as Error)?.message || err}\n`);
    process.exit(1);
  },
);
