/** Printable width of A4 with 12 mm side margins, in CSS px (186 mm at 96 dpi). */
const A4_PRINT_WIDTH_PX = Math.floor((186 / 25.4) * 96);

/**
 * A4 PDF from HTML with Puppeteer (prod image ships Debian chromium, see Dockerfile). Content wider
 * than the page (many columns, long words) is scaled down to fit A4 instead of running off the edge.
 */
export async function htmlToPdf(html: string): Promise<Buffer> {
  // Puppeteer is ESM-only; a plain import() would be compiled to require().
  const dynamicImport = new Function('modulePath', 'return import(modulePath)');
  const mod = await dynamicImport('puppeteer');
  const puppeteer = mod.default || mod;
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: A4_PRINT_WIDTH_PX, height: 1100 });
    await page.setContent(html, { waitUntil: 'load' });
    const contentWidth: number = await page.evaluate(() => document.documentElement.scrollWidth);
    const scale = fitScale(contentWidth);
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      scale,
      margin: { top: '14mm', bottom: '14mm', left: '12mm', right: '12mm' },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

/** Puppeteer scale that fits content this wide on A4 (1 = fits already; never below 0.5). */
export function fitScale(contentWidthPx: number): number {
  if (!(contentWidthPx > A4_PRINT_WIDTH_PX)) return 1;
  return Math.max(0.5, Math.floor((A4_PRINT_WIDTH_PX / contentWidthPx) * 1000) / 1000);
}
