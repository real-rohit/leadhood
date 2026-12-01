import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { SitesService } from './sites.service.js';
import { SiteEventDto, SiteLeadDto } from './dto/site.dto.js';

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop), for rate limits only. */
function clientIp(req: FastifyRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || 'unknown';
}

/** Unauthenticated endpoints the public website (server-rendered by the frontend) calls. */
@Controller('public/sites')
export class PublicSitesController {
  constructor(private readonly sites: SitesService) {}

  @Get(':subdomain')
  async page(
    @Param('subdomain') subdomain: string,
    @Query('path') path?: string,
  ) {
    // G11.5: a post live on the business's website sends readers there.
    const redirect = await this.sites.publicRedirect(subdomain, path || '/');
    if (redirect) return { redirect };
    return this.sites.publicPage(subdomain, path || '/');
  }

  @Get(':subdomain/preview')
  preview(
    @Param('subdomain') subdomain: string,
    @Query('path') path: string | undefined,
    @Query('token') token: string,
  ) {
    return this.sites.previewPage(subdomain, path || '/', token);
  }

  @Get(':subdomain/sitemap')
  sitemap(@Param('subdomain') subdomain: string) {
    return this.sites.publicSitemap(subdomain);
  }

  /** G11.6: the blog's own sitemap, for a blog at company.com/blog (served as /blog/sitemap.xml). */
  @Get(':subdomain/blog-sitemap')
  blogSitemap(@Param('subdomain') subdomain: string) {
    return this.sites.publicSitemap(subdomain, 'blog');
  }

  /** G11.4: the blog's newest posts (the site serves them as /blog/rss.xml). */
  @Get(':subdomain/blog-feed')
  blogFeed(@Param('subdomain') subdomain: string) {
    return this.sites.publicBlogFeed(subdomain);
  }

  /** G12.1: the AI training choice (robots.txt) and the site's llms.txt. */
  @Get(':subdomain/ai')
  ai(@Param('subdomain') subdomain: string) {
    return this.sites.publicAi(subdomain);
  }

  /** G11.4: the site's IndexNow key (the site serves it as /indexnow.txt). */
  @Get(':subdomain/indexnow-key')
  indexNowKey(@Param('subdomain') subdomain: string) {
    return this.sites.publicIndexNowKey(subdomain);
  }

  @Post(':subdomain/events')
  @HttpCode(202)
  event(
    @Param('subdomain') subdomain: string,
    @Body() dto: SiteEventDto,
    @Req() req: FastifyRequest,
  ) {
    return this.sites.recordEvent(
      subdomain,
      dto.path,
      dto.kind,
      clientIp(req),
      {
        ref: dto.ref,
        utm: dto.utm,
      },
    );
  }

  @Post(':subdomain/leads')
  @HttpCode(201)
  lead(
    @Param('subdomain') subdomain: string,
    @Body() dto: SiteLeadDto,
    @Req() req: FastifyRequest,
  ) {
    const ua = req.headers['user-agent'];
    return this.sites.submitLead(
      subdomain,
      dto,
      clientIp(req),
      typeof ua === 'string' ? ua : undefined,
    );
  }
}
