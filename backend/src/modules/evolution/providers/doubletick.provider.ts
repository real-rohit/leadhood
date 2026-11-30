import type { DoubletickTemplateHeader } from '../utils/doubletick-template-header.util.js';
import { Injectable, Logger } from '@nestjs/common';
import {
  DoubletickApiClient,
  type DoubletickTemplateMessage,
} from './doubletick-api.client.js';

@Injectable()
export class DoubletickProvider {
  private readonly logger = new Logger(DoubletickProvider.name);

  constructor(private readonly apiClient: DoubletickApiClient) {}

  async sendText(apiKey: string, to: string, text: string, fromPhone?: string) {
    return this.apiClient.sendText(apiKey, to, text, fromPhone);
  }

  async sendMedia(
    apiKey: string,
    to: string,
    mediaUrl: string,
    mediaType: string,
    caption?: string,
    fileName?: string,
    fromPhone?: string,
  ) {
    return this.apiClient.sendMedia(
      apiKey,
      to,
      mediaUrl,
      mediaType,
      caption,
      fileName,
      fromPhone,
    );
  }

  async sendTemplate(
    apiKey: string,
    to: string,
    templateName: string,
    language: string,
    bodyPlaceholders: string[] = [],
    fromPhone?: string,
    header?: DoubletickTemplateHeader,
  ) {
    return this.apiClient.sendTemplate(
      apiKey,
      to,
      templateName,
      language,
      bodyPlaceholders,
      fromPhone,
      header,
    );
  }

  async sendTemplateBatch(apiKey: string, batch: DoubletickTemplateMessage[]) {
    return this.apiClient.sendTemplateBatch(apiKey, batch);
  }
}
