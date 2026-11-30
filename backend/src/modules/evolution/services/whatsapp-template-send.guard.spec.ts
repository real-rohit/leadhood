jest.mock('../../inbox/inbox.service.js', () => ({ InboxService: class {} }));
import { BadRequestException } from '@nestjs/common';
import { WhatsappTemplateSendService } from './whatsapp-template-send.service.js';

const CALLBACK = {
  id: 'tpl-1',
  name: 'fu_callback_assigned',
  status: 'APPROVED',
  language: 'hi',
  purpose: 'enquiry_followup',
  whatsappInstanceId: 'wa-1',
  headerFormat: null,
  headerText: null,
  footerText: null,
  bodyText:
    'Namaste {{customer_name}} ji,\nAapki {{product}} requirement {{agent_name}} ko di gayi hai, wo aapse jaldi sampark karenge.',
  bodyVariables: ['customer_name', 'product', 'agent_name'],
  variableMap: { customer_name: 'customer_name', product: 'product', agent_name: 'agent_name' },
};

const VISIT = {
  ...CALLBACK,
  id: 'tpl-2',
  name: 'visit_reminder',
  purpose: 'visit_reminder',
  bodyText: 'Hi {{1}}, a reminder of your visit at Stone Expert on {{2}}.',
  bodyVariables: ['1', '2'],
  variableMap: {},
};

function build(ctx: Record<string, string | null>, template: Record<string, unknown> = CALLBACK) {
  const db = {
    db: {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ providerInstanceId: 'pid' }] }) }) }),
    },
  };
  const templates = {
    get: jest.fn().mockResolvedValue(template),
    getProductFallback: jest.fn().mockResolvedValue({ productFallback: 'Marble / Granite', custom: false }),
  };
  const inbox = { sendMessage: jest.fn().mockResolvedValue({ id: 'msg-1' }) };
  const svc = new WhatsappTemplateSendService(db as any, templates as any, inbox as any);
  jest.spyOn(svc, 'variableContext').mockResolvedValue(ctx as any);
  return { svc, inbox };
}

const input = { organizationId: 'org', userId: 'system', conversationId: 'conv', templateId: 'tpl-1', isFollowup: true };

describe('WhatsappTemplateSendService fallback + guard (31 Oct 2026)', () => {
  it('no name and no product: sends "Namaste ji, Aapki requirement Priya ko di gayi"', async () => {
    const { svc, inbox } = build({ customer_name: null, product: null, agent_name: 'Priya' });
    const out = await svc.send(input);
    expect(out.text).toContain('Namaste ji,');
    expect(out.text).toContain('Aapki requirement Priya ko di gayi hai');
    const [, , , content, meta] = inbox.sendMessage.mock.calls[0];
    expect(content).toBe(out.text);
    // Meta gets non-empty (zero-width) params for the dropped values.
    expect(meta.templateBodyVars).toEqual(['​', '​', 'Priya']);
  });

  it('skips the recipient when a typed value would put "your requirement" in the text', async () => {
    const { svc, inbox } = build({ customer_name: 'Rahul', product: null, agent_name: 'Priya' });
    await expect(svc.send({ ...input, values: { product: 'your requirement' } })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(inbox.sendMessage).not.toHaveBeenCalled();
  });

  it('preview reports why a send would be skipped', async () => {
    const { svc } = build({ customer_name: 'Rahul', product: 'Granite', agent_name: 'Priya' });
    const ok = await svc.preview('org', 'conv', CALLBACK as any);
    expect(ok.blockedReason).toBeNull();
    const bad = await svc.preview('org', 'conv', CALLBACK as any, { customer_name: '[Name]' });
    expect(bad.blockedReason).toBe('[Name]');
  });

  it('never sends "you" for an unmapped date slot: refuses until it is typed', async () => {
    const { svc, inbox } = build({ customer_name: 'Rahul', product: null, agent_name: 'Priya' }, VISIT);
    const preview = await svc.preview('org', 'conv', VISIT as any);
    expect(preview.text).toBe('Hi Rahul, a reminder of your visit at Stone Expert on {{2}}.');
    expect(preview.missing).toEqual(['2']);
    await expect(svc.send({ ...input, templateId: 'tpl-2' })).rejects.toThrow(/needs a value for \{\{2\}\}/);
    expect(inbox.sendMessage).not.toHaveBeenCalled();
    const out = await svc.send({ ...input, templateId: 'tpl-2', values: { '2': '14 Nov, 11 am' } });
    expect(out.text).toBe('Hi Rahul, a reminder of your visit at Stone Expert on 14 Nov, 11 am.');
  });
});
