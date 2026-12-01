import {
  DEFAULT_GROUP_ACTION,
  findGroupMember,
  isAllowedGroupSender,
  ownNumberPostCounts,
  memberCan,
  phoneKey,
  resolveGroupActionConfig,
  senderCan,
} from './group-action.util.js';

describe('group action config', () => {
  it('defaults to off', () => {
    expect(resolveGroupActionConfig(undefined)).toEqual(DEFAULT_GROUP_ACTION);
    expect(resolveGroupActionConfig({ type: 'fill_form' }).type).toBe('none'); // no form chosen
    const pack = resolveGroupActionConfig({ type: 'make_packing_list', templateId: '0a3c8d07-176f-44a3-9e21-e95ebd45417e', formId: 'x' });
    expect([pack.type, pack.templateId, pack.formId]).toEqual(['make_packing_list', '0a3c8d07-176f-44a3-9e21-e95ebd45417e', null]);
    expect([pack.packPiLink, pack.packSendPdf]).toEqual(['none', true]);
    const own = resolveGroupActionConfig({ type: 'make_packing_list', packPiLink: 'none', packSendPdf: false });
    expect([own.packPiLink, own.packSendPdf]).toEqual(['none', false]);
    expect(resolveGroupActionConfig({ packPiLink: 'bogus' }).packPiLink).toBe('none');
    expect(resolveGroupActionConfig({ packPiLink: 'optional' }).packPiLink).toBe('optional');
  });
  it('keeps extra forms only for a fill_form group, without the main form or duplicates', () => {
    const main = '42394a5c-5617-4117-86e9-0542f819751d';
    const fy = '11e29531-813a-4208-ac26-cfef975e7d2d';
    const c = resolveGroupActionConfig({ type: 'fill_form', formId: main, extraFormIds: [fy, fy.toUpperCase(), main, 'junk'] });
    expect(c.reportMissing).toBe(false);
    expect(resolveGroupActionConfig({ type: 'fill_form', formId: main, reportMissing: true }).reportMissing).toBe(true);
    expect(resolveGroupActionConfig({ type: 'create_product', reportMissing: true }).reportMissing).toBe(false);
    expect(c.extraFormIds).toEqual([fy]);
    expect(resolveGroupActionConfig({ type: 'create_product', extraFormIds: [fy] }).extraFormIds).toEqual([]);
    const many = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
    expect(resolveGroupActionConfig({ type: 'fill_form', formId: main, extraFormIds: many }).extraFormIds).toHaveLength(4);
  });
  it('keeps a valid config and de-duplicates members by phone', () => {
    const c = resolveGroupActionConfig({
      type: 'create_product',
      mode: 'auto',
      allowedMembers: [
        { jid: '919929933360@s.whatsapp.net', name: 'Mohsin' },
        { phone: '+91 99299 33360' },
        { phone: '917690893380', name: 'Manvendr' },
      ],
    });
    expect(c).toEqual({
      type: 'create_product',
      supportOrgId: null,
      botReview: null,
      itemUpdates: { enabled: false, templateIds: [], mode: 'auto', allowOnBehalf: true },
      formId: null,
      extraFormIds: [],
      templateId: null,
      packPiLink: 'none',
      packSendPdf: true,
      packSendCsv: false,
      packModel: null,
      mode: 'auto',
      waitSeconds: 40,
      instructions: '',
      aliases: [],
      shortMessages: true,
      reportMissing: false,
      showAnswers: false,
      sameEntryKeys: [],
      silent: false,
      replyLanguage: null,
      defaultAssigneeUserId: null,
      alsoTellUserIds: [],
      remindBeforeMinutes: 60,
      remindLateEveryHours: 24,
      remindNoDateEveryDays: 2,
      allowedMembers: [
        { jid: '919929933360@s.whatsapp.net', phone: '9929933360', name: 'Mohsin' },
        { phone: '7690893380', name: 'Manvendr' },
      ],
      listenToAll: false,
      senderIsVendor: false,
    });
  });

  it('listenToAll reads any sender, and nobody when the group does nothing', () => {
    const c = resolveGroupActionConfig({ type: 'vendor_intake', listenToAll: true });
    expect(c.listenToAll).toBe(true);
    expect(isAllowedGroupSender(c, { phone: '919440710168' })).toBe(true);
    expect(isAllowedGroupSender(c, { jid: '49284816892016@lid' })).toBe(true);
    expect(isAllowedGroupSender(resolveGroupActionConfig({ listenToAll: true }), { phone: '919440710168' })).toBe(false);
    expect(resolveGroupActionConfig({ listenToAll: 'yes' }).listenToAll).toBe(false);
  });

  it('senderCan: a listed member keeps its rights, others get both only with listenToAll', () => {
    const members = [{ phone: '9929933360', can: ['update'] }];
    const all = resolveGroupActionConfig({ type: 'create_product', listenToAll: true, allowedMembers: members });
    const listed = findGroupMember(all, { phone: '9929933360' });
    expect([senderCan(all, listed, 'start'), senderCan(all, listed, 'update')]).toEqual([false, true]);
    expect([senderCan(all, null, 'start'), senderCan(all, null, 'update')]).toEqual([true, true]);
    const list = resolveGroupActionConfig({ type: 'create_product', allowedMembers: members });
    expect([senderCan(list, null, 'start'), senderCan(list, null, 'update')]).toEqual([false, false]);
  });

  it('senderIsVendor is kept only for vendor_intake', () => {
    expect(resolveGroupActionConfig({ type: 'vendor_intake', senderIsVendor: true }).senderIsVendor).toBe(true);
    expect(resolveGroupActionConfig({ type: 'create_product', senderIsVendor: true }).senderIsVendor).toBe(false);
    expect(resolveGroupActionConfig({ type: 'vendor_intake' }).senderIsVendor).toBe(false);
  });

  it('a member saved with only a LID gets no phone from its digits', () => {
    const c = resolveGroupActionConfig({
      type: 'create_product',
      allowedMembers: [{ jid: '1119929933360@lid', name: 'Lid only' }],
    });
    expect(c.allowedMembers).toEqual([{ jid: '1119929933360@lid', name: 'Lid only' }]);
    // A real number with the same last 10 digits is someone else.
    expect(isAllowedGroupSender(c, { phone: '919929933360' })).toBe(false);
    expect(isAllowedGroupSender(c, { jid: '1119929933360@lid' })).toBe(true);
  });
  it('item updates: on only with chains; members can start / update', () => {
    const chain = '0a3c8d07-176f-44a3-9e21-e95ebd45417e';
    expect(resolveGroupActionConfig({ itemUpdates: { enabled: true } }).itemUpdates.enabled).toBe(false);
    const c = resolveGroupActionConfig({
      itemUpdates: { enabled: true, templateIds: [chain, 'bad', chain], mode: 'confirm' },
      allowedMembers: [
        { phone: '9929933360', can: ['update', 'nope'] },
        { phone: '7690893380' },
      ],
    });
    expect(c.itemUpdates).toEqual({ enabled: true, templateIds: [chain], mode: 'confirm', allowOnBehalf: true });
    // A group with only item updates still reads its members.
    expect(isAllowedGroupSender(c, { phone: '9929933360' })).toBe(true);
    const onlyUpdate = findGroupMember(c, { phone: '9929933360' });
    expect([memberCan(onlyUpdate, 'start'), memberCan(onlyUpdate, 'update')]).toEqual([false, true]);
    const both = findGroupMember(c, { phone: '7690893380' });
    expect([memberCan(both, 'start'), memberCan(both, 'update')]).toEqual([true, true]);
    expect(memberCan(null, 'update')).toBe(false);
  });
  it('shadow mode is off unless turned on and keeps the saved mode', () => {
    expect(resolveGroupActionConfig({}).silent).toBe(false);
    const cfg = resolveGroupActionConfig({ type: 'create_product', mode: 'confirm', silent: true });
    expect(cfg.silent).toBe(true);
    expect(cfg.mode).toBe('confirm');
    expect(resolveGroupActionConfig({ silent: 'yes' }).silent).toBe(false);
  });

  it('uses short bot messages unless turned off', () => {
    expect(resolveGroupActionConfig({}).shortMessages).toBe(true);
    expect(resolveGroupActionConfig({ shortMessages: false }).shortMessages).toBe(false);
    expect(resolveGroupActionConfig({ shortMessages: 'no' }).shortMessages).toBe(true);
  });
  it('keeps the group instructions, trimmed and capped', () => {
    expect(resolveGroupActionConfig({ instructions: '  rate per sqft hota hai  ' }).instructions).toBe('rate per sqft hota hai');
    expect(resolveGroupActionConfig({ instructions: 'x'.repeat(3000) }).instructions).toHaveLength(2000);
    expect(resolveGroupActionConfig({ instructions: 5 }).instructions).toBe('');
  });
  it('keeps the wait between 10 s and 5 min', () => {
    expect(resolveGroupActionConfig({ waitSeconds: 90 }).waitSeconds).toBe(90);
    expect(resolveGroupActionConfig({ waitSeconds: 2 }).waitSeconds).toBe(10);
    expect(resolveGroupActionConfig({ waitSeconds: 9999 }).waitSeconds).toBe(300);
    expect(resolveGroupActionConfig({ waitSeconds: 'x' }).waitSeconds).toBe(40);
  });

  it('only listens to allowlisted members', () => {
    const c = resolveGroupActionConfig({ type: 'create_product', allowedMembers: [{ phone: '919929933360' }] });
    expect(isAllowedGroupSender(c, { phone: '919929933360' })).toBe(true);
    expect(isAllowedGroupSender(c, { jid: '919929933360@s.whatsapp.net' })).toBe(true);
    expect(isAllowedGroupSender(c, { phone: '919999999999' })).toBe(false);
    // A LID sender: allowed once its number is known, never by the LID's own digits.
    expect(isAllowedGroupSender(c, { jid: '49284816892016@lid', phone: '919929933360' })).toBe(true);
    expect(isAllowedGroupSender(c, { jid: '1119929933360@lid' })).toBe(false);
    expect(isAllowedGroupSender(resolveGroupActionConfig({ type: 'create_product' }), { phone: '919929933360' })).toBe(false);
    expect(phoneKey('09929933360')).toBe('9929933360');
  });

  it('reads only photos / files / videos from the connected number, and only in Fill Form groups', () => {
    expect(ownNumberPostCounts('fill_form', 'image')).toBe(true);
    expect(ownNumberPostCounts('fill_form', 'document')).toBe(true);
    expect(ownNumberPostCounts('fill_form', 'video')).toBe(true);
    expect(ownNumberPostCounts('fill_form', 'text')).toBe(false); // the bot's own replies are text
    expect(ownNumberPostCounts('fill_form', 'audio')).toBe(false);
    expect(ownNumberPostCounts('create_task', 'image')).toBe(false);
    expect(ownNumberPostCounts(undefined, 'image')).toBe(false);
  });
});
