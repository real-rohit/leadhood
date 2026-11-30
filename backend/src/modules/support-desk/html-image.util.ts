/**
 * HTML → JPEG with Puppeteer and the image's Debian Chromium (see backend/Dockerfile: chromium,
 * fonts-noto-core with Noto Sans + Noto Sans Devanagari, fonts-noto-color-emoji). One browser is kept
 * warm and closed after two idle minutes, so a burst of bot review cards does not pay the start-up
 * each time. Same launch options as documents/html-to-pdf.util.ts.
 */
let browserPromise: Promise<any> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
const IDLE_MS = 120_000;

async function browser(): Promise<any> {
  if (!browserPromise) {
    // Puppeteer is ESM-only; a plain import() would be compiled to require().
    const dynamicImport = new Function('modulePath', 'return import(modulePath)');
    const started: Promise<any> = dynamicImport('puppeteer').then((mod: any) =>
      (mod.default || mod).launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
      }),
    );
    started.catch(() => {
      if (browserPromise === started) browserPromise = null;
    });
    browserPromise = started;
  }
  return browserPromise;
}

function touch() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => void closeImageBrowser(), IDLE_MS);
  idleTimer.unref?.();
}

export async function closeImageBrowser() {
  const p = browserPromise;
  browserPromise = null;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (p) await p.then((b) => b.close()).catch(() => undefined);
}

/**
 * The whole page (full height) as a JPEG of `width` CSS px. Lowers the quality until it is under
 * `maxBytes` (WhatsApp shows big images blurred; 1 MB is plenty for a chat picture).
 */
export async function htmlToJpeg(html: string, o: { width: number; maxBytes?: number; timeoutMs?: number }): Promise<Buffer> {
  const b = await browser();
  touch();
  const page = await b.newPage();
  try {
    await page.setViewport({ width: o.width, height: 800, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load', timeout: o.timeoutMs ?? 15_000 });
    await page.evaluate(() => (document as any).fonts?.ready);
    let quality = 82;
    let shot: Buffer = Buffer.from(await page.screenshot({ type: 'jpeg', quality, fullPage: true }));
    while (o.maxBytes && shot.length > o.maxBytes && quality > 45) {
      quality -= 12;
      shot = Buffer.from(await page.screenshot({ type: 'jpeg', quality, fullPage: true }));
    }
    return shot;
  } finally {
    await page.close().catch(() => undefined);
    touch();
  }
}
