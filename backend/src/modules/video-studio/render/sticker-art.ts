import { spawn } from 'node:child_process';
import { access, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TimelineV1 } from './timeline.types.js';

/** Longest emoji text a sticker takes (a flag or a family emoji is several code points). */
const MAX_EMOJI_CHARS = 16;
const STICKER_PX = 512;

/** The emoji of a sticker overlay, or null (an image sticker, or nothing usable). */
export function stickerEmoji(
  props: Record<string, unknown> | undefined,
): string | null {
  const e = typeof props?.emoji === 'string' ? props.emoji.trim() : '';
  if (!e || [...e].length > MAX_EMOJI_CHARS) return null;
  // Text only: no markup can reach the page.
  if (/[<>&"'`\\]/.test(e)) return null;
  return e;
}

/** A transparent page with one emoji filling it (Noto Color Emoji on the server). */
export function stickerHtml(emoji: string): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'html,body{margin:0;padding:0;background:transparent;overflow:hidden}' +
    `body{width:${STICKER_PX}px;height:${STICKER_PX}px;display:flex;align-items:center;justify-content:center}` +
    `span{font-size:${Math.round(STICKER_PX * 0.8)}px;line-height:1;font-family:"Noto Color Emoji","Apple Color Emoji","Segoe UI Emoji",sans-serif}` +
    `</style></head><body><span>${emoji}</span></body></html>`
  );
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-1000);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`chromium exited ${code}: ${err.slice(-200)}`));
    });
  });
}

/**
 * Emoji stickers as transparent PNGs (headless Chromium screenshot), written into the work dir.
 * Returns file names by overlay index. A sticker that cannot be drawn is left out (the plan
 * warns and skips it), so a render never fails because of a sticker.
 */
export async function renderEmojiStickers(
  t: TimelineV1,
  workDir: string,
  warn: (msg: string) => void,
): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  const chrome = process.env.PUPPETEER_EXECUTABLE_PATH || 'chromium';
  const done = new Map<string, string>();
  for (const [k, o] of t.overlays.entries()) {
    if (o.kind !== 'sticker' || o.props?.mediaKey) continue;
    const emoji = stickerEmoji(o.props);
    if (!emoji) continue;
    const same = done.get(emoji);
    if (same) {
      out[k] = same;
      continue;
    }
    const name = `sticker-${k}.png`;
    const page = join(workDir, `sticker-${k}.html`);
    try {
      await writeFile(page, stickerHtml(emoji), 'utf8');
      await run(
        chrome,
        [
          '--headless',
          '--no-sandbox',
          '--disable-gpu',
          '--hide-scrollbars',
          '--default-background-color=00000000',
          `--window-size=${STICKER_PX},${STICKER_PX}`,
          `--screenshot=${join(workDir, name)}`,
          `file://${page}`,
        ],
        30_000,
      );
      await access(join(workDir, name));
      out[k] = name;
      done.set(emoji, name);
    } catch (err) {
      warn(`Sticker ${emoji} could not be drawn: ${(err as Error).message}`);
    } finally {
      await rm(page, { force: true }).catch(() => undefined);
    }
  }
  return out;
}
