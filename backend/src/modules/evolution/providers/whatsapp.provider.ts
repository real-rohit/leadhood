export interface WhatsAppProvider {
  createInstance(
    instanceName: string,
  ): Promise<{ instance: any; hash: string }>;
  deleteInstance(instanceName: string): Promise<void>;
  restartInstance(instanceName: string): Promise<void>;
  getQrCode(
    instanceName: string,
    phoneNumber?: string,
  ): Promise<{ qrcode: string | null; pairingCode: string | null } | null>;
  getConnectionState(instanceName: string): Promise<string>;
  sendText(instanceName: string, to: string, text: string): Promise<any>;
  sendMedia(
    instanceName: string,
    to: string,
    mediaUrl: string,
    mediaType: string,
    caption?: string,
  ): Promise<any>;
}
