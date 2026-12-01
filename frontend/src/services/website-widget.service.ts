import api from '@/utils/api';

export type WebsiteWidget = {
  siteUrl: string | null;
  buttonEnabled: boolean;
  formEnabled: boolean;
  position: 'right' | 'left';
  buttonText: string | null;
  language: 'english' | 'hindi';
  watchEnabled: boolean;
  lastSeenAt: string | null;
  lastSeenPage: string | null;
  lastWatchAt: string | null;
  scriptSrc: string;
  scriptTag: string;
  whatsappReady: boolean;
};

export type WebsiteWidgetInput = Partial<
  Pick<WebsiteWidget, 'siteUrl' | 'buttonEnabled' | 'formEnabled' | 'position' | 'buttonText' | 'language' | 'watchEnabled'>
>;

/** G7.5: the WhatsApp button and enquiry form for the business's own website, and the weekly check. */
export const WebsiteWidgetService = {
  get: () => api.get<WebsiteWidget>('/website-widget'),
  update: (input: WebsiteWidgetInput) => api.put<WebsiteWidget>('/website-widget', input),
};
