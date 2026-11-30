import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SiteBlogService } from './site-blog.service.js';
import { blogRoute } from './site-blog.util.js';
import { SitesService } from './sites.service.js';

/**
 * G9.A1: Leadhood's own blog (app.ventaiq.ai/blog). It is the blog of Leadhood's own
 * organization, named by PLATFORM_BLOG_ORG_ID, so the team writes posts in the same editor
 * every business uses. Read-only and public; nothing is served when the setting is empty.
 */
@Controller('public/blog')
export class PublicBlogController {
  constructor(
    private readonly blog: SiteBlogService,
    private readonly config: ConfigService,
  ) {}

  private orgId(): string {
    const id = (this.config.get<string>('PLATFORM_BLOG_ORG_ID') || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException('No blog');
    return id;
  }

  @Get()
  async list() {
    const page = await this.blog.publicPage(
      this.orgId(),
      { kind: 'list' },
      'Leadhood',
    );
    if (!page) throw new NotFoundException('No posts yet');
    return page;
  }

  @Get('sitemap')
  sitemap() {
    return this.blog.sitemap(this.orgId());
  }

  @Get('tag/:tag')
  async tag(@Param('tag') tag: string) {
    const route = blogRoute(`/blog/tag/${tag}`);
    const page = route
      ? await this.blog.publicPage(this.orgId(), route, 'Leadhood')
      : null;
    if (!page) throw new NotFoundException('Not found');
    return page;
  }

  @Get('category/:category')
  async category(@Param('category') category: string) {
    const route = blogRoute(`/blog/category/${category}`);
    const page = route
      ? await this.blog.publicPage(this.orgId(), route, 'Leadhood')
      : null;
    if (!page) throw new NotFoundException('Not found');
    return page;
  }

  @Get(':slug')
  async post(@Param('slug') slug: string) {
    const route = blogRoute(`/blog/${slug}`);
    const page = route
      ? await this.blog.publicPage(this.orgId(), route, 'Leadhood')
      : null;
    if (!page) throw new NotFoundException('Not found');
    return page;
  }
}

/** G10.5: a blog post shared before publishing (a 7-day link with a random key). */
@Controller('public/blog-preview')
export class PublicBlogPreviewController {
  constructor(private readonly sites: SitesService) {}

  @Get(':token')
  preview(@Param('token') token: string) {
    return this.sites.sharedBlogPreview(token);
  }
}
