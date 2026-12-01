import { of } from 'rxjs';
import { InstagramGraphService } from './instagram-graph.service.js';

// One org, two Instagram accounts: a send must use the account the chat belongs to.
const ROWS: Record<string, any> = {
  'inst-a': { id: 'inst-a', organizationId: 'org1', instagramAccountId: '111', pageAccessToken: 'EAAGtokenA' },
  'inst-b': { id: 'inst-b', organizationId: 'org1', instagramAccountId: '222', pageAccessToken: 'EAAGtokenB' },
};

function build(tokens?: { tokenOr: jest.Mock }) {
  const post = jest.fn().mockReturnValue(of({ data: { message_id: 'm1' } }));
  // The service looks an instance up by id only: hand back the row for the id it asked for.
  let askedFor: string | null = null;
  const findFirst = jest.fn().mockImplementation(async () => (askedFor ? ROWS[askedFor] : undefined));
  const db = { db: { query: { instagramInstances: { findFirst } } } };
  const svc = new InstagramGraphService({ post } as any, db as any, tokens as any);
  const load = (svc as any).loadInstance.bind(svc);
  (svc as any).loadInstance = (id: string) => {
    askedFor = id;
    return load(id);
  };
  return { svc, post };
}

describe('InstagramGraphService send (several accounts in one org)', () => {
  // CI runs with WHATSAPP_SEND_DISABLED=true (the local-dev send guard); these tests check routing.
  const sendDisabled = process.env.WHATSAPP_SEND_DISABLED;
  beforeEach(() => {
    delete process.env.WHATSAPP_SEND_DISABLED;
  });
  afterAll(() => {
    if (sendDisabled === undefined) delete process.env.WHATSAPP_SEND_DISABLED;
    else process.env.WHATSAPP_SEND_DISABLED = sendDisabled;
  });

  it('sends with the token of the account named by the instance id, not the first one', async () => {
    const { svc, post } = build();
    await svc.sendText('inst-b', '555', 'hello');
    expect(post.mock.calls[0][2].params.access_token).toBe('EAAGtokenB');
    await svc.sendText('inst-a', '555', 'hello');
    expect(post.mock.calls[1][2].params.access_token).toBe('EAAGtokenA');
  });

  it('keeps the saved inbox token; asks "Connect Meta" only for an account with none saved', async () => {
    const tokenOr = jest.fn().mockResolvedValue('EAAGunified');
    const { svc, post } = build({ tokenOr });
    await svc.sendMedia('inst-b', '555', 'https://x.test/a.jpg', 'image');
    expect(tokenOr).not.toHaveBeenCalled();
    expect(post.mock.calls[0][2].params.access_token).toBe('EAAGtokenB');
    ROWS['inst-c'] = { id: 'inst-c', organizationId: 'org1', instagramAccountId: '333', pageAccessToken: null };
    await svc.sendText('inst-c', '555', 'hello');
    expect(tokenOr).toHaveBeenLastCalledWith('org1', { ig: '333' }, null);
    expect(post.mock.calls[1][2].params.access_token).toBe('EAAGunified');
    delete ROWS['inst-c'];
  });

  it('refuses to send for an unknown instance', async () => {
    const { svc, post } = build();
    await expect(svc.sendText('gone', '555', 'hello')).rejects.toThrow('Invalid Instagram instance');
    expect(post).not.toHaveBeenCalled();
  });
});
