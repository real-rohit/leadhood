import { BadRequestException, Controller, Put, Query, Req } from '@nestjs/common';
import { VideoStudioService } from './video-studio.service.js';

/**
 * Raw upload of a Studio video's own picture / clip through a one-time link from the MCP tool
 * studio_create_asset_upload_link. The signed token is the auth (no JWT): an AI's shell can
 * `curl --data-binary @file` a 100 KB screenshot that it could never paste as base64.
 */
@Controller('video-studio/asset-upload')
export class StudioAssetUploadController {
  constructor(private readonly studio: VideoStudioService) {}

  @Put()
  async upload(@Query('token') token: string, @Req() req: { body?: unknown }) {
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException(
        'Send the file as the raw body with Content-Type application/octet-stream',
      );
    }
    return this.studio.addProjectAssetFromLink(token, body);
  }
}
