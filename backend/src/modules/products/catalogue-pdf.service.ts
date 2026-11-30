import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { join } from 'node:path';
import { promises as fs } from 'node:fs';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service';
import { products, productCategories } from '../../core/database/schema';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';

@Injectable()
export class CataloguePdfService {
  private readonly logger = new Logger(CataloguePdfService.name);
  private readonly uploadDir = join(process.cwd(), 'uploads');

  constructor(private readonly databaseService: DatabaseService) {}

  async generateCataloguePdf(
    organizationId: string,
    productIds: string[],
    includeBranding = true,
  ): Promise<Buffer> {
    const uniqueIds = [...new Set(productIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      throw new BadRequestException('At least one productId is required');
    }

    const items = await this.databaseService.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        images: products.images,
        categoryName: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, uniqueIds),
          isNull(products.deletedAt),
        ),
      );

    if (items.length === 0) {
      throw new BadRequestException('No matching products found');
    }

    // Preserve selection order
    const byId = new Map(items.map((p) => [p.id, p]));
    const ordered = uniqueIds
      .map((id) => byId.get(id))
      .filter((p): p is (typeof items)[number] => !!p);

    const branding = includeBranding
      ? await this.resolveBranding(organizationId)
      : { companyName: '', logoDataUri: null as string | null };

    const cardsHtml = (
      await Promise.all(
        ordered.map(async (product, index) => {
          const images = Array.isArray(product.images)
            ? product.images.filter((u) => typeof u === 'string' && u.trim())
            : [];
          const primary = images[0]
            ? await this.toEmbeddableImage(images[0])
            : null;
          const price = this.formatPrice(
            product.basePrice,
            product.currency || 'INR',
            product.unit,
          );
          const desc = (product.description || '')
            .toString()
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/\n/g, '<br/>');

          return `
            <div class="card ${index > 0 && index % 2 === 0 ? 'page-break' : ''}">
              <div class="card-media">
                ${
                  primary
                    ? `<img src="${primary}" alt="${this.escape(product.name)}" />`
                    : `<div class="placeholder">No image</div>`
                }
              </div>
              <div class="card-body">
                <h2>${this.escape(product.name)}</h2>
                <p class="price">${this.escape(price)}</p>
                ${
                  product.categoryName
                    ? `<p class="meta">${this.escape(String(product.categoryName))}</p>`
                    : ''
                }
                ${desc ? `<div class="desc">${desc}</div>` : ''}
              </div>
            </div>
          `;
        }),
      )
    ).join('\n');

    const logoHtml =
      branding.logoDataUri
        ? `<img class="logo" src="${branding.logoDataUri}" alt="logo" />`
        : '';

    const headerHtml = includeBranding
      ? `
      <header class="brand">
        ${logoHtml}
        <div>
          <h1>${this.escape(branding.companyName || 'Product Catalogue')}</h1>
          <p class="sub">Product Catalogue · ${ordered.length} item${ordered.length === 1 ? '' : 's'}</p>
        </div>
      </header>`
      : `<header class="brand"><h1>Product Catalogue</h1></header>`;

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 24px;
      background: #fff;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 16px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    .brand .logo {
      height: 56px;
      width: auto;
      max-width: 140px;
      object-fit: contain;
    }
    .brand h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
    .brand .sub { margin: 4px 0 0; color: #64748b; font-size: 12px; }
    .card {
      display: flex;
      gap: 16px;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 14px;
      margin-bottom: 16px;
      page-break-inside: avoid;
    }
    .page-break { page-break-before: auto; }
    .card-media {
      width: 160px;
      height: 160px;
      flex-shrink: 0;
      border-radius: 8px;
      overflow: hidden;
      background: #f1f5f9;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .card-media img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .placeholder {
      color: #94a3b8;
      font-size: 12px;
    }
    .card-body { flex: 1; min-width: 0; }
    .card-body h2 {
      margin: 0 0 6px;
      font-size: 16px;
    }
    .price {
      margin: 0 0 6px;
      font-weight: 700;
      color: #0f766e;
      font-size: 14px;
    }
    .meta {
      margin: 0 0 8px;
      color: #64748b;
      font-size: 12px;
    }
    .desc {
      font-size: 12px;
      line-height: 1.45;
      color: #334155;
    }
    footer {
      margin-top: 28px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      color: #94a3b8;
      font-size: 11px;
      text-align: center;
    }
  </style>
</head>
<body>
  ${headerHtml}
  ${cardsHtml}
  <footer>Generated ${new Date().toLocaleString()}${
      branding.companyName
        ? ` · ${this.escape(branding.companyName)}`
        : ''
    }</footer>
</body>
</html>`;

    return this.htmlToPdf(html);
  }

  private async resolveBranding(organizationId: string): Promise<{
    companyName: string;
    logoDataUri: string | null;
  }> {
    const org = await this.databaseService.db.query.organizations.findFirst({
      where: eq(organizations.id, organizationId),
    });
    const profile = await this.databaseService.db.query.businessProfiles.findFirst({
      where: eq(businessProfiles.organizationId, organizationId),
    });

    const settingsProfile = (org?.settings as any)?.businessProfile || {};
    const companyName = profile?.companyName || 'Company';

    const logoUrl: string | null =
      settingsProfile.logoUrl || settingsProfile.logo || null;

    let logoDataUri: string | null = null;
    if (logoUrl) {
      logoDataUri = await this.toEmbeddableImage(logoUrl);
    }

    return { companyName, logoDataUri };
  }

  private formatPrice(
    basePrice: string | null | undefined,
    currency: string,
    unit?: string | null,
  ): string {
    const n = Number(basePrice || 0);
    if (!n || Number.isNaN(n)) return 'Price on Request';
    const formatted = n.toLocaleString('en-IN', {
      maximumFractionDigits: 2,
    });
    const unitSuffix = unit ? ` / ${unit}` : '';
    return `${currency} ${formatted}${unitSuffix}`;
  }

  private escape(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private async toEmbeddableImage(ref: string): Promise<string | null> {
    try {
      if (ref.startsWith('data:')) return ref;

      // Local media path: /api/media/file/xyz or filename
      const fileMatch = ref.match(/\/api\/media\/file\/([^/?#]+)/);
      const fileName = fileMatch?.[1] || (!ref.includes('://') ? ref : null);
      if (fileName && !fileName.includes('..')) {
        const filePath = join(this.uploadDir, fileName);
        try {
          const buf = await fs.readFile(filePath);
          const ext = fileName.split('.').pop()?.toLowerCase() || 'png';
          const mime =
            ext === 'jpg' || ext === 'jpeg'
              ? 'image/jpeg'
              : ext === 'webp'
                ? 'image/webp'
                : ext === 'gif'
                  ? 'image/gif'
                  : 'image/png';
          return `data:${mime};base64,${buf.toString('base64')}`;
        } catch {
          // fall through to URL fetch
        }
      }

      if (ref.startsWith('http://') || ref.startsWith('https://')) {
        const res = await fetch(ref, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return null;
        const arr = Buffer.from(await res.arrayBuffer());
        const mime = res.headers.get('content-type') || 'image/jpeg';
        return `data:${mime};base64,${arr.toString('base64')}`;
      }

      return null;
    } catch (err: any) {
      this.logger.warn(`Failed to embed image ${ref}: ${err?.message}`);
      return null;
    }
  }

  private async htmlToPdf(html: string): Promise<Buffer> {
    this.logger.log('Generating catalogue PDF…');
    let browser: any;
    try {
      const dynamicImport = new Function(
        'modulePath',
        'return import(modulePath)',
      );
      const puppeteerModule = await dynamicImport('puppeteer');
      const puppeteer = puppeteerModule.default || puppeteerModule;

      browser = await puppeteer.launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
        ],
      });
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '16px', bottom: '16px', left: '16px', right: '16px' },
      });
      return Buffer.from(pdfBuffer);
    } catch (error: any) {
      this.logger.error(`Catalogue PDF failed: ${error.message}`);
      throw error;
    } finally {
      if (browser) await browser.close();
    }
  }
}
