import { MessengerWebhookService } from './messenger-webhook.service.js';
import { META_LEADGEN_RECEIVED } from '../../../shared/utils/meta-webhook-messaging.util.js';

describe('Messenger webhook: leadgen changes', () => {
  const build = (instance: unknown) => {
    const emit = jest.fn();
    const db = {
      insert: () => ({ values: async () => undefined }),
      // WS5: the webhook reads every row of the Page and picks one.
      query: { messengerInstances: { findMany: async () => (instance ? [instance] : []) } },
    };
    const svc = new MessengerWebhookService({ db } as any, {} as any, { add: jest.fn() } as any, { emit } as any);
    return { svc, emit };
  };
  const payload = {
    object: 'page',
    entry: [
      {
        id: '111111111111',
        time: 1794391200,
        changes: [
          { field: 'leadgen', value: { leadgen_id: '444444444444', page_id: '111111111111', form_id: '222222222222', ad_id: '333333333333', created_time: 1794391200 } },
          { field: 'leadgen', value: { form_id: '222222222222' } },
        ],
      },
    ],
  };

  it('raises one event per lead, even when the Page has no Messenger instance', async () => {
    const { svc, emit } = build(undefined);
    await svc.processWebhook(payload);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(META_LEADGEN_RECEIVED, {
      leadgenId: '444444444444',
      source: 'webhook',
      pageId: '111111111111',
      formId: '222222222222',
    });
  });

  it('does not treat a leadgen change as a Page comment', async () => {
    const { svc, emit } = build({ id: 'i1', organizationId: 'o1', pageId: '111111111111', status: 'CONNECTED' });
    await svc.processWebhook(payload);
    expect(emit.mock.calls.map((c) => c[0])).toEqual([META_LEADGEN_RECEIVED]);
  });

  it('ignores webhooks that are not for a Page', async () => {
    const { svc, emit } = build(undefined);
    await svc.processWebhook({ ...payload, object: 'instagram' });
    expect(emit).not.toHaveBeenCalled();
  });
});
