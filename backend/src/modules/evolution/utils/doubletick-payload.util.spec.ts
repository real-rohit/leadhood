import {
  buildDoubletickOutboundMediaPayload,
  extractInboundMediaUrl,
  extractInboundReplyContextIds,
  extractOutboundAgentMessage,
  extractOutboundTemplateStatus,
  primaryInboundReplyContextId,
} from './doubletick-payload.util.js';

/** Official sample: reply to previous message */
const OFFICIAL_INBOUND_REPLY = {
  to: '15550090106',
  from: '919999999999',
  messageId: 'HBgMOTE3NjAwNzI4MjU0FQIAEhgUM0FGMjcxNEY2NjVFQzBFMEE0MkYA',
  dtMessageId: '3bf23c11-6c34-4c1e-b259-12a0e518d3cd',
  pairedMessageId:
    'HBgMOTE3MDM4ODk2MTQwFQIAERgSMzAwRUE1Nzg0REJDOTgzRTM1AA==',
  dtPairedMessageId: '01c6106d-916e-4dd7-b4b5-c295467fb411',
  message: {
    type: 'TEXT',
    text: 'Ok',
    context: {
      from: '15550090106',
      id: 'HBgMOTE3MDM4ODk2MTQwFQIAERgSMzAwRUE1Nzg0REJDOTgzRTM1AA==',
    },
  },
};

/** Official sample: template sent status */
const OFFICIAL_STATUS_SENT = {
  status: 'SENT',
  messageId: '3bf23c11-6c34-4c1e-b259-12a0e518d3cd',
  to: '919999999999',
  statusTimestamp: '2022-12-15T07:36:24.504Z',
  message: {
    type: 'template',
    templateName: 'template_1',
    templateLanguage: 'en',
    templateMessage: {
      body: { type: 'text', text: 'This is Template Body' },
    },
  },
};

const OFFICIAL_STATUS_DELIVERED = {
  status: 'DELIVERED',
  messageId: '3bf23c11-6c34-4c1e-b259-12a0e518d3cd',
  to: '919999999999',
  statusTimestamp: '2022-12-15T07:36:24.504Z',
};

/** Broadcast-style DELIVERED: no prior SENT webhook, but full template body present */
const BROADCAST_STATUS_DELIVERED = {
  status: 'DELIVERED',
  messageId: '07391e7e-477e-4f46-bfdf-af8f24a3afc7',
  to: '919549313127',
  statusTimestamp: '2026-07-20T07:44:12.000Z',
  message: {
    type: 'template',
    templateName: 'breccia',
    templateLanguage: 'en',
    templateMessage: {
      body: { type: 'text', text: 'Hello, Aapki recent enquiry...' },
    },
  },
};

describe('doubletick-payload.util', () => {
  describe('extractOutboundTemplateStatus', () => {
    it('extracts template from official SENT payload', () => {
      const result = extractOutboundTemplateStatus(OFFICIAL_STATUS_SENT);
      expect(result).toEqual({
        templateName: 'template_1',
        templateLanguage: 'en',
        providerMessageId: '3bf23c11-6c34-4c1e-b259-12a0e518d3cd',
        customerPhone: '919999999999',
        status: 'SENT',
      });
    });

    it('returns null for DELIVERED without template body', () => {
      expect(extractOutboundTemplateStatus(OFFICIAL_STATUS_DELIVERED)).toBeNull();
    });

    it('extracts template from DELIVERED when template body is present (broadcast)', () => {
      expect(extractOutboundTemplateStatus(BROADCAST_STATUS_DELIVERED)).toEqual({
        templateName: 'breccia',
        templateLanguage: 'en',
        providerMessageId: '07391e7e-477e-4f46-bfdf-af8f24a3afc7',
        customerPhone: '919549313127',
        status: 'DELIVERED',
      });
    });

    it('returns null when template fields missing', () => {
      expect(
        extractOutboundTemplateStatus({
          status: 'SENT',
          messageId: 'abc',
          to: '91999',
          message: { type: 'text' },
        }),
      ).toBeNull();
    });
  });

  describe('extractOutboundAgentMessage', () => {
    it('extracts free-text agent reply from SENT status (DoubleTick UI send)', () => {
      expect(
        extractOutboundAgentMessage({
          to: '919910579670',
          sentBy: '919571510000',
          status: 'SENT',
          message: { text: 'Nahi ho payega sir..', type: 'TEXT' },
          messageId: '76311665-5252-45b5-a85b-02eed8ec01fc',
          assignedTo: '919571510000',
          statusTimestamp: '2026-08-06T08:52:23.000Z',
        }),
      ).toEqual({
        providerMessageId: '76311665-5252-45b5-a85b-02eed8ec01fc',
        customerPhone: '919910579670',
        status: 'SENT',
        messageType: 'text',
        content: 'Nahi ho payega sir..',
        mediaUrl: undefined,
        fileName: undefined,
        sentByPhone: '919571510000',
        assignedToPhone: '919571510000',
      });
    });

    it('returns null for templates (handled separately)', () => {
      expect(extractOutboundAgentMessage(OFFICIAL_STATUS_SENT)).toBeNull();
    });

    it('returns null for READ/DELIVERED without message body', () => {
      expect(extractOutboundAgentMessage(OFFICIAL_STATUS_DELIVERED)).toBeNull();
      expect(
        extractOutboundAgentMessage({
          status: 'READ',
          messageId: 'abc',
          to: '91999',
        }),
      ).toBeNull();
    });

    it('extracts from DELIVERED when message body is present', () => {
      expect(
        extractOutboundAgentMessage({
          to: '919910579670',
          status: 'DELIVERED',
          message: { text: 'Nahi ho payega sir..', type: 'TEXT' },
          messageId: '76311665-5252-45b5-a85b-02eed8ec01fc',
        })?.content,
      ).toBe('Nahi ho payega sir..');
    });
  });

  describe('extractInboundReplyContextIds', () => {
    it('prioritizes dtPairedMessageId per official reply payload', () => {
      const ids = extractInboundReplyContextIds(OFFICIAL_INBOUND_REPLY);
      expect(ids[0]).toBe('01c6106d-916e-4dd7-b4b5-c295467fb411');
      expect(ids).toContain(
        'HBgMOTE3MDM4ODk2MTQwFQIAERgSMzAwRUE1Nzg0REJDOTgzRTM1AA==',
      );
    });

    it('primary id is dtPairedMessageId (DT UUID — matches status webhook messageId when linked)', () => {
      expect(primaryInboundReplyContextId(OFFICIAL_INBOUND_REPLY)).toBe(
        '01c6106d-916e-4dd7-b4b5-c295467fb411',
      );
    });

    it('falls back to dtLastMessageId when free-text reply has empty context/paired template', () => {
      const freeTextAfterTemplate = {
        from: '919871195950',
        message: { type: 'TEXT', text: 'Price pl', context: {} },
        dtPairedMessageId: null,
        dtPairedTemplateName: null,
        dtLastMessageId: '99e1727a-8ba4-43c8-a340-f5e3d4c64890',
      };
      const ids = extractInboundReplyContextIds(freeTextAfterTemplate);
      expect(ids).toEqual(['99e1727a-8ba4-43c8-a340-f5e3d4c64890']);
      expect(primaryInboundReplyContextId(freeTextAfterTemplate)).toBe(
        '99e1727a-8ba4-43c8-a340-f5e3d4c64890',
      );
    });
  });

  describe('buildDoubletickOutboundMediaPayload', () => {
    it('uses content.mediaUrl for images (not content.url)', () => {
      const result = buildDoubletickOutboundMediaPayload(
        'https://cdn.example.com/stone.jpg',
        'image',
        'Alaska Pink',
      );
      expect(result).toEqual({
        endpoint: 'image',
        content: {
          mediaUrl: 'https://cdn.example.com/stone.jpg',
          caption: 'Alaska Pink',
        },
      });
      expect(result.content).not.toHaveProperty('url');
      expect(result.content).not.toHaveProperty('type');
    });

    it('maps video and audio endpoints with mediaUrl', () => {
      expect(
        buildDoubletickOutboundMediaPayload(
          'https://cdn.example.com/a.mp4',
          'video',
        ),
      ).toEqual({
        endpoint: 'video',
        content: { mediaUrl: 'https://cdn.example.com/a.mp4' },
      });
      expect(
        buildDoubletickOutboundMediaPayload(
          'https://cdn.example.com/a.mp3',
          'audio',
        ),
      ).toEqual({
        endpoint: 'audio',
        content: { mediaUrl: 'https://cdn.example.com/a.mp3' },
      });
    });

    it('includes filename for documents', () => {
      expect(
        buildDoubletickOutboundMediaPayload(
          'https://cdn.example.com/q.pdf',
          'document',
          'Quote',
          'quote.pdf',
        ),
      ).toEqual({
        endpoint: 'document',
        content: {
          mediaUrl: 'https://cdn.example.com/q.pdf',
          caption: 'Quote',
          filename: 'quote.pdf',
        },
      });
    });
  });

  describe('extractInboundMediaUrl', () => {
    it('prefers explicit mediaUrl over retry payload', () => {
      expect(
        extractInboundMediaUrl('https://cdn.example.com/a.jpg', {
          message: { url: 'https://cdn.example.com/b.jpg', type: 'IMAGE' },
        }),
      ).toBe('https://cdn.example.com/a.jpg');
    });

    it('reads message.url from DoubleTick retry payload when mediaUrl stripped', () => {
      expect(
        extractInboundMediaUrl(undefined, {
          message: {
            url: 'https://data-storage.doubletick.io/org/x/images/a.jpg',
            type: 'IMAGE',
          },
        }),
      ).toBe('https://data-storage.doubletick.io/org/x/images/a.jpg');
    });

    it('falls back to message.mediaUrl', () => {
      expect(
        extractInboundMediaUrl(null, {
          message: { mediaUrl: 'https://cdn.example.com/c.jpg', type: 'IMAGE' },
        }),
      ).toBe('https://cdn.example.com/c.jpg');
    });

    it('returns undefined when neither source has a URL', () => {
      expect(
        extractInboundMediaUrl(undefined, { message: { type: 'IMAGE' } }),
      ).toBeUndefined();
    });
  });
});
