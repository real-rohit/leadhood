import { Controller, Get, NotFoundException, Param, Query, Res } from '@nestjs/common';
import {
  isPreviewablePhoto,
  photoPreview,
  previewWidth,
} from '../../../infrastructure/storage/photo-preview.util.js';
import type { FastifyReply } from 'fastify';
import { SentPhotoLogoService } from '../services/sent-photo-logo.service.js';

/**
 * Signed photo link for providers that fetch a link (DoubleTick, Instagram, Messenger): serves the
 * original photo with the company logo on it. No login; the token is HMAC-bound to org + photo and expires.
 */
@Controller('public/sent-photo')
export class SentPhotoController {
  constructor(private readonly sentPhotoLogo: SentPhotoLogoService) {}

  @Get(':token/:name')
  async photo(
    @Param('token') paramToken: string,
    @Query('token') queryToken: string | undefined,
    @Query('w') w: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const token = queryToken || paramToken;
    const photo = await this.sentPhotoLogo.servePhoto(token);
    if (!photo) throw new NotFoundException('Photo not found or link expired');
    // `?w=`: small preview for the inbox (chat bubbles); the full photo when opened.
    const width = previewWidth(w);
    if (width && isPreviewablePhoto(photo.mimeType)) {
      reply.header('Content-Type', 'image/jpeg');
      reply.header('Cache-Control', 'private, max-age=86400');
      return reply.send(await photoPreview(`sent:${token}`, photo.buffer, width));
    }
    reply.header('Content-Type', photo.mimeType);
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(photo.buffer);
  }

  @Get(':name')
  async photoByName(
    @Query('token') queryToken: string | undefined,
    @Query('w') w: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    if (!queryToken) throw new NotFoundException('Token missing');
    return this.photo(queryToken, undefined, w, reply);
  }
}
