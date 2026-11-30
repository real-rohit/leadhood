import { splitReplayChat } from './brain-v3-replay.util.js';

const at = (min: number) =>
  new Date(Date.UTC(2026, 10, 24, 8, min)).toISOString();
const staff = { sentBy: '0a09a221-c04f-4b6a-9d1e-2f6f1a2b3c4d' };
const ai = { sentBy: 'system_agent', client: 'system_agent' };

describe('splitReplayChat', () => {
  const chat = {
    conversationId: 'c1',
    replyId: 'r1',
    lead: { name: 'Rahul' },
    messages: [
      {
        id: 'm1',
        senderType: 'customer',
        content: 'Namaste',
        createdAt: at(0),
      },
      {
        id: 'm2',
        senderType: 'user',
        content: 'Namaste ji',
        createdAt: at(1),
        metadata: ai,
      },
      {
        id: 'm3',
        senderType: 'customer',
        content: 'Alaska rate?',
        createdAt: at(2),
      },
      {
        id: 'm4',
        senderType: 'customer',
        content: 'photo',
        createdAt: at(3),
        metadata: { mediaType: 'image' },
      },
      {
        id: 'r1',
        senderType: 'user',
        content: 'Alaska 145 hai',
        createdAt: at(4),
        metadata: ai,
      },
      {
        id: 'r2',
        senderType: 'user',
        content: 'Photos bhej rahi hoon',
        createdAt: at(4),
        metadata: ai,
      },
      {
        id: 'm5',
        senderType: 'user',
        content: 'Main call karta hoon',
        createdAt: at(5),
        metadata: staff,
      },
    ],
  };

  it('v3 reads only up to the burst; the old reply is the AI messages after it', () => {
    const r = splitReplayChat(chat)!;
    expect(r.rows.map((x) => x.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(r.customerText).toBe('Alaska rate?\n[Photo] photo');
    expect(r.oldReply).toBe('Alaska 145 hai\nPhotos bhej rahi hoon');
    expect(r.customerMessageId).toBe('m4');
    expect(r.hadPhoto).toBe(true);
    expect(r.context).toEqual([
      { role: 'customer', text: 'Namaste' },
      { role: 'ai', text: 'Namaste ji' },
    ]);
  });

  it('skips a reply sent by a person or without a customer burst', () => {
    expect(splitReplayChat({ ...chat, replyId: 'm5' })).toBeNull();
    expect(splitReplayChat({ ...chat, replyId: 'r2' })).toBeNull();
    expect(splitReplayChat({ ...chat, replyId: 'nope' })).toBeNull();
  });
});
