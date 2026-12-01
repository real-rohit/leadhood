import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { products } from '../../core/database/schema/products.js';
import {
  siteAuthors,
  sitePages,
  sitePostRevisions,
  sitePosts,
  sites,
} from '../../core/database/schema/sites.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { postState } from './site-blog.util.js';

export interface AuthorInput {
  name?: string;
  jobTitle?: string | null;
  bio?: string | null;
  photoMaterialId?: string | null;
}

/** How many authors a business can keep. */
const MAX_AUTHORS = 30;

/**
 * G10.3: what the better blog editor needs besides the post itself — author profiles, the
 * post's earlier versions, and the pages, posts and products a link can point to.
 */
@Injectable()
export class SiteBlogEditorService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private mediaUrl(value: string): string {
    return /^https?:\/\//i.test(value)
      ? value
      : this.storage.getPublicUrl(value);
  }

  // ---------------------------------------------------------------- authors

  async authors(organizationId: string) {
    const rows = await this.db
      .select({
        author: siteAuthors,
        photoUrl: marketingMaterials.url,
        posts: sql<number>`(SELECT count(*) FROM site_posts p WHERE p.author_id = ${siteAuthors.id})::int`,
      })
      .from(siteAuthors)
      .leftJoin(
        marketingMaterials,
        and(
          eq(marketingMaterials.id, siteAuthors.photoMaterialId),
          eq(marketingMaterials.organizationId, organizationId),
        ),
      )
      .where(eq(siteAuthors.organizationId, organizationId))
      .orderBy(asc(siteAuthors.name));
    return rows.map((r) => ({
      id: r.author.id,
      name: r.author.name,
      jobTitle: r.author.jobTitle,
      bio: r.author.bio,
      photoMaterialId: r.author.photoMaterialId,
      photoUrl: r.photoUrl ? this.mediaUrl(r.photoUrl) : null,
      posts: Number(r.posts ?? 0),
    }));
  }

  private async cleanAuthor(organizationId: string, input: AuthorInput) {
    const out: Partial<typeof siteAuthors.$inferInsert> = {};
    if (input.name !== undefined) {
      const name = input.name.replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!name) throw new BadRequestException('Give the author a name');
      out.name = name;
    }
    if (input.jobTitle !== undefined)
      out.jobTitle =
        input.jobTitle?.replace(/\s+/g, ' ').trim().slice(0, 120) || null;
    if (input.bio !== undefined)
      out.bio = input.bio?.replace(/\s+/g, ' ').trim().slice(0, 600) || null;
    if (input.photoMaterialId !== undefined) {
      if (input.photoMaterialId) {
        const [m] = await this.db
          .select({ id: marketingMaterials.id })
          .from(marketingMaterials)
          .where(
            and(
              eq(marketingMaterials.id, input.photoMaterialId),
              eq(marketingMaterials.organizationId, organizationId),
            ),
          );
        if (!m) throw new BadRequestException('Pick a photo from your library');
      }
      out.photoMaterialId = input.photoMaterialId || null;
    }
    return out;
  }

  async createAuthor(organizationId: string, input: AuthorInput) {
    const values = await this.cleanAuthor(organizationId, input);
    if (!values.name) throw new BadRequestException('Give the author a name');
    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(siteAuthors)
      .where(eq(siteAuthors.organizationId, organizationId))) as {
      n: number;
    }[];
    if (Number(n) >= MAX_AUTHORS)
      throw new BadRequestException(
        `A blog can have up to ${MAX_AUTHORS} authors`,
      );
    const [row] = await this.db
      .insert(siteAuthors)
      .values({ ...values, name: values.name, organizationId })
      .returning({ id: siteAuthors.id });
    return (await this.authors(organizationId)).find((a) => a.id === row.id)!;
  }

  private async authorRow(organizationId: string, id: string) {
    const [row] = await this.db
      .select({ id: siteAuthors.id })
      .from(siteAuthors)
      .where(
        and(
          eq(siteAuthors.id, id),
          eq(siteAuthors.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Author not found');
    return row;
  }

  async updateAuthor(organizationId: string, id: string, input: AuthorInput) {
    await this.authorRow(organizationId, id);
    const values = await this.cleanAuthor(organizationId, input);
    await this.db
      .update(siteAuthors)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(siteAuthors.id, id));
    return (await this.authors(organizationId)).find((a) => a.id === id)!;
  }

  /** Posts by the author keep the author's name as plain text. */
  async removeAuthor(organizationId: string, id: string) {
    await this.authorRow(organizationId, id);
    const [author] = await this.db
      .select({ name: siteAuthors.name })
      .from(siteAuthors)
      .where(eq(siteAuthors.id, id));
    await this.db
      .update(sitePosts)
      .set({
        authorName: sql`coalesce(${sitePosts.authorName}, ${author.name})`,
        authorId: null,
      })
      .where(eq(sitePosts.authorId, id));
    await this.db.delete(siteAuthors).where(eq(siteAuthors.id, id));
    return { ok: true };
  }

  // ---------------------------------------------------------------- history

  private async postRow(organizationId: string, postId: string) {
    const [row] = await this.db
      .select({ id: sitePosts.id })
      .from(sitePosts)
      .where(
        and(
          eq(sitePosts.id, postId),
          eq(sitePosts.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Post not found');
  }

  /** The post's earlier versions, newest first (without their text). */
  async revisions(organizationId: string, postId: string) {
    await this.postRow(organizationId, postId);
    return this.db
      .select({
        id: sitePostRevisions.id,
        title: sitePostRevisions.title,
        words: sitePostRevisions.words,
        reason: sitePostRevisions.reason,
        createdAt: sitePostRevisions.createdAt,
        updatedAt: sitePostRevisions.updatedAt,
        createdBy: sql<
          string | null
        >`(SELECT coalesce(nullif(trim(u.name), ''), u.email) FROM users u WHERE u.id = ${sitePostRevisions.createdBy})`,
      })
      .from(sitePostRevisions)
      .where(eq(sitePostRevisions.postId, postId))
      .orderBy(desc(sitePostRevisions.createdAt));
  }

  async revision(organizationId: string, postId: string, revisionId: string) {
    await this.postRow(organizationId, postId);
    const [row] = await this.db
      .select()
      .from(sitePostRevisions)
      .where(
        and(
          eq(sitePostRevisions.id, revisionId),
          eq(sitePostRevisions.postId, postId),
        ),
      );
    if (!row) throw new NotFoundException('Version not found');
    return {
      id: row.id,
      title: row.title,
      excerpt: row.excerpt,
      bodyHtml: row.bodyHtml,
      bodyJson: row.bodyJson,
      words: row.words,
      reason: row.reason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  // ---------------------------------------------------------------- links

  /**
   * What a link in a post can point to on the business's own site: live posts, published pages,
   * and products (they link to the page that shows them).
   */
  async linkTargets(organizationId: string, exceptPostId?: string) {
    const [site] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const [posts, pages] = await Promise.all([
      this.db
        .select({
          id: sitePosts.id,
          title: sitePosts.title,
          slug: sitePosts.slug,
          status: sitePosts.status,
          publishedAt: sitePosts.publishedAt,
          seo: sitePosts.seo,
        })
        .from(sitePosts)
        .where(
          and(
            eq(sitePosts.organizationId, organizationId),
            isNotNull(sitePosts.publishedAt),
          ),
        )
        .orderBy(desc(sitePosts.publishedAt))
        .limit(200),
      site
        ? this.db
            .select({
              title: sitePages.title,
              slug: sitePages.slug,
              blocks: sitePages.publishedBlocks,
            })
            .from(sitePages)
            .where(
              and(
                eq(sitePages.siteId, site.id),
                eq(sitePages.hidden, false),
                isNotNull(sitePages.publishedAt),
              ),
            )
        : Promise.resolve(
            [] as {
              title: string;
              slug: string;
              blocks: { type: string }[] | null;
            }[],
          ),
    ]);
    const productPage = pages.find((p) =>
      (p.blocks ?? []).some((b) => b.type === 'products'),
    );
    const productRows = productPage
      ? await this.db
          .select({ id: products.id, name: products.name })
          .from(products)
          .where(
            and(
              eq(products.organizationId, organizationId),
              eq(products.isActive, true),
              isNull(products.deletedAt),
            ),
          )
          .orderBy(asc(products.name))
          .limit(200)
      : [];
    const pagePath = (slug: string) => (slug ? `/${slug}` : '/');
    return [
      ...pages.map((p) => ({
        kind: 'page' as const,
        title: p.title,
        path: pagePath(p.slug),
      })),
      ...posts
        .filter((p) => p.id !== exceptPostId && postState(p) === 'published')
        .map((p) => ({
          kind: 'post' as const,
          title: p.title,
          path: `/blog/${p.slug}`,
          // G11.2: words in a post that should link here.
          keyphrase: p.seo?.focusKeyphrase ?? null,
        })),
      ...productRows.map((p) => ({
        kind: 'product' as const,
        title: p.name,
        path: pagePath(productPage!.slug),
      })),
    ];
  }

  /** Products for a product card: the CRM's active products (name, photo). */
  async productChoices(organizationId: string, ids?: string[]) {
    const rows = await this.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
          ids?.length ? inArray(products.id, ids) : undefined,
        ),
      )
      .orderBy(asc(products.name))
      .limit(300);
    return rows.map((r) => ({ id: r.id, name: r.name }));
  }
}
