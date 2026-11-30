import { Injectable } from '@nestjs/common';
import { WhatsAppProvider } from './whatsapp.provider.js';
import { EvolutionApiClient } from './evolution-api.client.js';

@Injectable()
export class EvolutionProvider implements WhatsAppProvider {
  constructor(private readonly client: EvolutionApiClient) {}

  async createInstance(
    instanceName: string,
  ): Promise<{ instance: any; hash: string }> {
    return this.client.createInstance(instanceName);
  }

  async deleteInstance(instanceName: string): Promise<void> {
    await this.client.deleteInstance(instanceName);
  }

  async restartInstance(instanceName: string): Promise<void> {
    await this.client.restartInstance(instanceName);
  }

  async logoutInstance(instanceName: string): Promise<void> {
    await this.client.logoutInstance(instanceName);
  }

  async getQrCode(
    instanceName: string,
    phoneNumber?: string,
  ): Promise<{ qrcode: string | null; pairingCode: string | null } | null> {
    const data = await this.client.getQrCode(instanceName, phoneNumber);
    if (!data) {
      return null;
    }

    const nested = data.qrcode && typeof data.qrcode === 'object' ? data.qrcode : null;
    const qrcodeRaw = data.code || data.base64 || (typeof data.qrcode === 'string' ? data.qrcode : null) || nested?.code || nested?.base64 || null;
    const pairingCode =
      data.pairingCode || nested?.pairingCode || null;

    if (!qrcodeRaw && !pairingCode) {
      return null;
    }

    return {
      qrcode: qrcodeRaw,
      pairingCode,
    };
  }

  async getConnectionState(instanceName: string): Promise<string> {
    return this.client.getConnectionState(instanceName);
  }

  async sendText(instanceName: string, to: string, text: string): Promise<any> {
    return this.client.sendText(instanceName, to, text);
  }

  async sendMedia(
    instanceName: string,
    to: string,
    mediaUrl: string,
    mediaType: string,
    caption?: string,
    fileName?: string,
    mimeType?: string,
  ): Promise<any> {
    return this.client.sendMedia(
      instanceName,
      to,
      mediaUrl,
      mediaType,
      caption,
      fileName,
      mimeType,
    );
  }
}
