import { readFile } from 'node:fs/promises';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import { discardProviderVideo } from '../providers/video-provider.interface.js';
import { downloadClipToTempFile } from '../providers/video-provider.http.js';
import { safeHttpsUrl } from '../providers/video-provider.util.js';
import { StudioBrollService } from '../studio-broll.service.js';
import { canEditStudioSettings } from '../studio-settings.util.js';
import { assertVideoStudioEnabled } from '../video-studio-flags.js';
import { StudioFlowService } from './studio-flow.service.js';
import { FLOW_MODULE_KEY } from './studio-flow.util.js';

const IMPORT_MAX_BYTES = 200 * 1024 * 1024;

/**
 * The web and MCP side of Google Flow: the Studio must be on; the status answers while the Flow
 * module is off (so the card can say why); the rest needs the module. Import from Flow needs only
 * the Studio (it is a plain upload and works without the extension).
 */
@Injectable()
export class StudioFlowWebService {
  constructor(
    private readonly flow: StudioFlowService,
    private readonly broll: StudioBrollService,
  ) {}

  private async gate(orgId: string, needModule = true) {
    const raw = await this.flow.orgSettings(orgId);
    assertVideoStudioEnabled(raw);
    const moduleOn = isModuleOn(raw, FLOW_MODULE_KEY);
    if (needModule && !moduleOn) {
      throw new ForbiddenException('Google Flow for Video Studio is not switched on for this organization. A Leadhood Super Admin can turn it on.');
    }
    return { moduleOn };
  }

  async status(orgId: string, userId: string) {
    const { moduleOn } = await this.gate(orgId, false);
    return { moduleOn, ...(await this.flow.status(orgId, userId)) };
  }

  async jobs(orgId: string, who: { userId: string; role: string }, opts: { all?: boolean; limit?: number }) {
    await this.gate(orgId);
    const all = opts.all === true && canEditStudioSettings(who.role);
    return this.flow.listJobs(orgId, { userId: all ? null : who.userId, limit: opts.limit });
  }

  async cancel(orgId: string, who: { userId: string; role: string }, jobId: string) {
    await this.gate(orgId);
    const row = await this.flow.cancel(orgId, jobId, { userId: who.userId, admin: canEditStudioSettings(who.role) });
    return { id: row.id, status: row.status, error: row.error };
  }

  /** "Import from Flow" with the file bytes (web upload). */
  async importClip(
    orgId: string,
    projectId: string,
    input: { body: unknown; mimeType: string; slotId?: string | null; prompt?: string | null },
  ) {
    await this.gate(orgId, false);
    if (!Buffer.isBuffer(input.body)) throw new BadRequestException('Send the video as raw bytes.');
    if (input.body.length > IMPORT_MAX_BYTES) throw new BadRequestException('The video is too big (200 MB at most).');
    return this.broll.importClip(orgId, projectId, {
      body: input.body,
      mimeType: input.mimeType,
      slotId: input.slotId,
      prompt: input.prompt,
    });
  }

  /** "Import from Flow" for MCP: a public https link to the clip, or base64 bytes. */
  async importFromSource(
    orgId: string,
    projectId: string,
    input: { fileUrl?: string | null; fileData?: string | null; mimeType?: string | null; slotId?: string | null; prompt?: string | null },
  ) {
    await this.gate(orgId, false);
    if (input.fileData) {
      const body = Buffer.from(String(input.fileData).replace(/^data:[^,]*,/, ''), 'base64');
      return this.importClip(orgId, projectId, { body, mimeType: input.mimeType || 'video/mp4', slotId: input.slotId, prompt: input.prompt });
    }
    const url = String(input.fileUrl || '').trim();
    if (!url || !safeHttpsUrl(url)) throw new BadRequestException('Give a public https link to the video (fileUrl) or the bytes (fileData).');
    const file = await downloadClipToTempFile(url, { maxBytes: IMPORT_MAX_BYTES });
    try {
      const body = await readFile(file.path);
      return this.importClip(orgId, projectId, { body, mimeType: input.mimeType || file.mime, slotId: input.slotId, prompt: input.prompt });
    } finally {
      await discardProviderVideo({ path: file.path });
    }
  }
}
