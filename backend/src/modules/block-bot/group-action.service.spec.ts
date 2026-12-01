import { GroupActionService } from './group-action.service.js';
import { PRODUCT_FIELD_PRESETS } from '../products/product-fields-settings.util.js';

describe('GroupActionService safety regressions', () => {
  const make = () => {
    const service: any = Object.create(GroupActionService.prototype);
    service.logger = { warn: jest.fn(), error: jest.fn() };
    service.reply = jest.fn();
    service.groupSilence = jest.fn().mockResolvedValue({ silent: false, subject: null });
    return service;
  };

  it('asks for a replacement when voice transcription fails, without changing the draft', async () => {
    const service = make();
    service.senderPhoneKey = jest.fn().mockResolvedValue('sender');
    service.transcribeVoiceNote = jest.fn().mockResolvedValue('');
    service.loadDraft = jest.fn();
    await service.handleMessage({ actionType: 'fill_form', type: 'audio', organizationId: 'org',
      groupJid: '123@g.us', providerInstanceId: 'instance' });
    expect(service.reply).toHaveBeenCalledWith('instance', '123@g.us', expect.stringContaining('type it'));
    expect(service.loadDraft).not.toHaveBeenCalled();
  });

  it.each(['correction', 'cancel', 'replacement', 'saving'])('discards extraction after %s during the AI call', async (change) => {
    const service = make();
    const draft = { id: 'draft', evalToken: 'token', status: 'collecting', actionType: 'fill_form',
      texts: [{ text: 'city Jaipur' }], media: [], mode: 'auto' };
    const latest = change === 'cancel' ? null : { ...draft,
      ...(change === 'correction' ? { evalToken: 'new-token' } : {}),
      ...(change === 'replacement' ? { id: 'new-draft' } : {}),
      ...(change === 'saving' ? { status: 'saving' } : {}),
    };
    service.loadDraft = jest.fn().mockResolvedValueOnce(draft).mockResolvedValueOnce(latest);
    service.readForm = jest.fn().mockResolvedValue({ payload: { city: 'Jaipur' } });
    service.save = jest.fn();
    service.saveDraft = jest.fn();
    await service.evaluate({ draftKey: 'key', token: 'token' });
    expect(service.save).not.toHaveBeenCalled();
    expect(service.saveDraft).not.toHaveBeenCalled();
    expect(service.reply).not.toHaveBeenCalled();
  });

  it('continues saving when the draft is still current', async () => {
    const service = make();
    const draft = { id: 'draft', evalToken: 'token', status: 'collecting', actionType: 'fill_form',
      texts: [{ text: 'city Jaipur' }], media: [], mode: 'auto' };
    service.loadDraft = jest.fn().mockImplementation(async () => ({ ...draft }));
    service.readForm = jest.fn().mockResolvedValue({ payload: { city: 'Jaipur' } });
    service.save = jest.fn();
    await service.evaluate({ draftKey: 'key', token: 'token' });
    expect(service.save).toHaveBeenCalledWith('key', expect.objectContaining({ payload: { city: 'Jaipur' } }));
  });

  it('keeps same-named attachments separate and normalizes PDF MIME parameters', async () => {
    const service = make();
    service.evolution = { getBase64FromMediaMessage: jest.fn().mockResolvedValue({
      base64: Buffer.from('test-pdf').toString('base64'), mimetype: 'Application/PDF; charset=binary', fileName: 'scan.pdf',
    }) };
    service.storage = { uploadBuffer: jest.fn() };
    const draft = { organizationId: 'org', id: 'draft' };
    const a = await service.storeMedia(draft, { messageId: 'one' });
    const b = await service.storeMedia(draft, { messageId: 'two' });
    expect(a.key).not.toBe(b.key);
    expect(a.fileName).toBe('scan.pdf');
    expect(a.mimeType).toBe('application/pdf');
    expect(service.storage.uploadBuffer).toHaveBeenCalledTimes(2);
  });

  describe('talks only when addressed', () => {
    const job = (raw: any, content: string) => ({ actionType: 'fill_form', formId: 'form', type: 'text', content,
      organizationId: 'org', groupJid: '123@g.us', providerInstanceId: 'instance', instanceDbId: 'inst', messageId: 'm1', rawMessage: raw });
    const setup = (botMessage: boolean) => {
      const service = make();
      service.senderPhoneKey = jest.fn().mockResolvedValue('sender');
      service.seenMessage = jest.fn().mockResolvedValue(false);
      service.loadDraft = jest.fn().mockResolvedValue(null);
      service.redis = { get: jest.fn().mockResolvedValue(null), set: jest.fn(), del: jest.fn() };
      service.db = { db: { execute: jest.fn().mockResolvedValue(botMessage ? [{ '?column?': 1 }] : []) } };
      service.botIds = jest.fn().mockResolvedValue(new Set(['9252101111', '189747544740076@lid']));
      service.findSavedRun = jest.fn().mockResolvedValue(null);
      service.formAudioField = jest.fn().mockResolvedValue(false);
      service.handleFormConversation = jest.fn().mockResolvedValue(true);
      service.newDraft = jest.fn().mockResolvedValue({ texts: [], media: [], actionType: 'fill_form', formId: 'form', createdAt: new Date().toISOString() });
      service.formFileFields = jest.fn().mockResolvedValue([]);
      service.saveDraft = jest.fn();
      service.logRun = jest.fn();
      service.queue = { add: jest.fn() };
      return service;
    };

    it('does not answer an announcement that tags other members', async () => {
      const service = setup(false);
      await service.handleMessage(job({ message: { extendedTextMessage: { contextInfo: { mentionedJid: ['34841496158357@lid'] } } } },
        '@34841496158357 Recordings wapas bhejiye with contact numbers.'));
      expect(service.handleFormConversation).not.toHaveBeenCalled();
    });

    it('answers when the bot is @mentioned', async () => {
      const service = setup(false);
      await service.handleMessage(job({ message: { extendedTextMessage: { contextInfo: { mentionedJid: ['189747544740076@lid'] } } } },
        '@189747544740076 aaj ke forms dikhao'));
      expect(service.handleFormConversation).toHaveBeenCalled();
    });

    it('answers a reply to a bot message', async () => {
      const service = setup(true);
      await service.handleMessage(job({ message: { extendedTextMessage: { contextInfo: { stanzaId: 'BOTMSG' } } } }, '3rd wale me city Ajmer karo'));
      expect(service.handleFormConversation).toHaveBeenCalled();
    });
  });

  it('posts a one-line upload reply and keeps its id so replying to it edits the product', async () => {
    const service = make();
    service.reply = jest.fn().mockResolvedValue('BOT1');
    service.isShort = jest.fn().mockResolvedValue(true);
    service.storage = { readObject: jest.fn().mockResolvedValue({ buffer: Buffer.from('jpg'), mimeType: 'image/jpeg' }) };
    service.products = { create: jest.fn().mockResolvedValue({ id: 'p1' }) };
    service.productMedia = { uploadProductMediaBuffer: jest.fn() };
    service.redis = { del: jest.fn() };
    service.rememberUndo = jest.fn();
    service.logRun = jest.fn();
    const draft = { id: 'd', texts: [], media: [{ key: 'k', messageId: 'img', mimeType: 'image/jpeg' }], providerInstanceId: 'i', groupJid: 'g', botMessageIds: [] };
    await service.saveCrmProduct('key', draft, { product_name: 'Venatino', block_name: 'EMG 2641' }, PRODUCT_FIELD_PRESETS.stone.template, null);
    expect(service.reply).toHaveBeenCalledWith('i', 'g', '✅ Venatino (EMG 2641) saved on Leadhood', expect.anything());
    expect(service.logRun).toHaveBeenCalledWith(draft, 'saved', expect.objectContaining({ botMessageIds: ['BOT1'] }));
    // Photos go onto the product (public bucket), never as private chat-bucket links.
    expect(service.products.create).toHaveBeenCalledWith(undefined, expect.objectContaining({ images: [] }));
    expect(service.productMedia.uploadProductMediaBuffer).toHaveBeenCalledWith(undefined, 'p1', 'k', 'image/jpeg', Buffer.from('jpg'));
  });

  describe('silent vendor groups (shadow mode, or our number is a member, not an admin)', () => {
    const vendorJob = (over: any = {}) => ({ actionType: 'vendor_intake', type: 'text', content: 'Velvet poshak 1no-350 2no-421',
      organizationId: 'org', groupJid: '120@g.us', providerInstanceId: 'instance', instanceDbId: 'inst', messageId: 'm1', ...over });
    const setup = () => {
      const service = make();
      service.groupSilence = jest.fn().mockResolvedValue({ silent: true, subject: 'Keshav Creation' });
      service.senderPhoneKey = jest.fn().mockResolvedValue('9716673704');
      service.seenMessage = jest.fn().mockResolvedValue(false);
      service.loadDraft = jest.fn().mockResolvedValue(null);
      service.newDraft = jest.fn().mockResolvedValue({ texts: [], media: [], actionType: 'vendor_intake', mode: 'confirm',
        status: 'collecting', createdAt: new Date().toISOString() });
      service.saveDraft = jest.fn();
      service.logRun = jest.fn();
      service.readDelay = jest.fn().mockReturnValue(1000);
      service.queue = { add: jest.fn() };
      service.redis = { get: jest.fn(), del: jest.fn() };
      return service;
    };

    it('collects a vendor post as an auto, silent draft and queues the read', async () => {
      const service = setup();
      await service.handleMessage(vendorJob());
      const saved = service.saveDraft.mock.calls[0][1];
      expect(saved).toMatchObject({ silent: true, mode: 'auto', groupSubject: 'Keshav Creation' });
      expect(saved.texts[0].text).toContain('1no-350');
      expect(service.queue.add).toHaveBeenCalledWith('evaluate-draft', expect.anything(), expect.anything());
      expect(service.reply).not.toHaveBeenCalled();
    });

    it('ignores voice notes and edits there', async () => {
      const service = setup();
      await service.handleMessage(vendorJob({ type: 'audio', content: '' }));
      expect(service.saveDraft).not.toHaveBeenCalled();
      expect(service.redis.get).not.toHaveBeenCalled();
    });

    it('runs other group actions as usual (only vendor intake takes the silent path)', async () => {
      const service = setup();
      service.taskCapture = { handle: jest.fn() };
      await service.handleMessage(vendorJob({ actionType: 'create_task', content: 'Polish block 12 today' }));
      expect(service.groupSilence).not.toHaveBeenCalled();
      expect(service.taskCapture.handle).toHaveBeenCalled();
    });

    it('saves a silent draft even with a media read warning, never asking', async () => {
      const service = setup();
      const draft = { id: 'd', evalToken: 't', status: 'collecting', actionType: 'vendor_intake', silent: true,
        mode: 'auto', mediaReadWarning: 'one photo unreadable', texts: [{ text: 'D-12 450' }], media: [], createdAt: new Date().toISOString() };
      service.loadDraft = jest.fn().mockImplementation(async () => ({ ...draft }));
      service.readVendor = jest.fn().mockResolvedValue({ payload: { vendorPhone: '919716673704' }, summary: 's' });
      service.save = jest.fn();
      await service.evaluate({ draftKey: 'key', token: 't' });
      expect(service.save).toHaveBeenCalled();
      expect(service.reply).not.toHaveBeenCalled();
    });

    it('never sends a group reply into a silent group', async () => {
      const service: any = Object.create(GroupActionService.prototype);
      service.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
      service.db = { db: { execute: jest.fn().mockResolvedValue([{ we_are_admin: false, subject: 'Keshav Creation', action_config: { type: 'vendor_intake' } }]) } };
      service.evolution = { sendText: jest.fn() };
      expect(await service.reply('instance', '120@g.us', 'Saved 3 products')).toBeNull();
      expect(service.evolution.sendText).not.toHaveBeenCalled();
    });

    it('still replies in a task group where we are only a member', async () => {
      const service: any = Object.create(GroupActionService.prototype);
      service.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
      service.db = { db: { execute: jest.fn().mockResolvedValue([{ we_are_admin: false, subject: 'Factory', action_config: { type: 'create_task' } }]) } };
      service.evolution = { sendText: jest.fn().mockResolvedValue({ key: { id: 'BOT2' } }) };
      expect(await service.reply('instance', '122@g.us', 'Task made')).toBe('BOT2');
    });

    it('still replies in a group where we are admin', async () => {
      const service: any = Object.create(GroupActionService.prototype);
      service.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
      service.db = { db: { execute: jest.fn().mockResolvedValue([{ we_are_admin: true, subject: 'Team' }]) } };
      service.evolution = { sendText: jest.fn().mockResolvedValue({ key: { id: 'BOT1' } }) };
      expect(await service.reply('instance', '121@g.us', 'Saved')).toBe('BOT1');
    });
  });
  describe('save cut off by a restart', () => {
    const stuck = () => ({ id: 'run1', organizationId: 'org', groupJid: '1@g.us', groupId: 'g', actionType: 'create_product',
      status: 'saving', saveStartedAt: new Date(Date.now() - 5 * 60_000).toISOString(), createdAt: new Date(Date.now() - 6 * 60_000).toISOString(),
      payload: { product_name: 'Turkey dayna', block_name: 'Bms 26/319' }, texts: [{ id: 't', text: 'Turkey dayna' }],
      media: [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }], botMessageIds: [] });
    const setup = (lock: string | null, productId: string | null, mediaCount = 3) => {
      const service = make();
      service.loadDraft = jest.fn().mockImplementation(async () => stuck());
      service.redis = { get: jest.fn().mockResolvedValue(lock), setIfNotExists: jest.fn().mockResolvedValue(true), del: jest.fn(), set: jest.fn() };
      service.orgSettings = jest.fn().mockResolvedValue({});
      service.productFromRun = jest.fn().mockResolvedValue(productId);
      service.db = { db: { execute: jest.fn().mockResolvedValue([{ n: mediaCount }]) } };
      service.copyMediaToProduct = jest.fn();
      service.rememberUndo = jest.fn();
      service.productSetup = jest.fn().mockResolvedValue({ categories: [], fields: { default: PRODUCT_FIELD_PRESETS.stone.template, byCategory: {} } });
      service.isShort = jest.fn().mockResolvedValue(true);
      service.replyToDraft = jest.fn().mockResolvedValue('BOT');
      service.logRun = jest.fn();
      service.saveDraft = jest.fn();
      service.save = jest.fn();
      return service;
    };

    it('finishes a product that was already created: copies the missing photos, posts the reply, marks it saved', async () => {
      const service = setup(null, 'p1', 3);
      expect(await service.recoverInterruptedSave('key')).toBe('finished');
      expect(service.copyMediaToProduct).toHaveBeenCalledWith(expect.objectContaining({ media: [{ key: 'd' }] }), 'p1');
      expect(service.redis.del).toHaveBeenCalledWith('key');
      expect(service.replyToDraft).toHaveBeenCalled();
      expect(service.logRun).toHaveBeenCalledWith(expect.anything(), 'saved', expect.objectContaining({ productId: 'p1', recovered: true }));
      expect(service.save).not.toHaveBeenCalled();
    });

    it('saves again when nothing was created yet', async () => {
      const service = setup(null, null);
      expect(await service.recoverInterruptedSave('key')).toBe('retried');
      expect(service.save).toHaveBeenCalledWith('key', expect.objectContaining({ id: 'run1' }));
    });

    it('leaves a save that is still running alone', async () => {
      const service = setup('1', 'p1');
      expect(await service.recoverInterruptedSave('key')).toBe('skipped');
      expect(service.replyToDraft).not.toHaveBeenCalled();
    });

    it('pauses a form save it cannot verify instead of saving twice', async () => {
      const service = setup(null, null);
      service.loadDraft = jest.fn().mockResolvedValue({ ...stuck(), actionType: 'fill_form' });
      expect(await service.recoverInterruptedSave('key')).toBe('paused');
      expect(service.save).not.toHaveBeenCalled();
      expect(service.saveDraft).toHaveBeenCalledWith('key', expect.objectContaining({ status: 'paused', recoveryBlocked: true }));
    });
  });
});
