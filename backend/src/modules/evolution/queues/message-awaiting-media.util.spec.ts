import {
  messageAwaitingInbound,
  messageAwaitingInboundMedia,
  messageAwaitingTranscript,
} from './message-awaiting-media.util';

describe('messageAwaitingInbound (wait for photo storage / voice transcript before the AI runs)', () => {
  it('a photo without durable storage waits; with storage it does not', () => {
    expect(messageAwaitingInboundMedia({ mediaType: 'image' })).toBe(true);
    expect(messageAwaitingInboundMedia({ mediaType: 'image', storageKey: 'k' })).toBe(false);
    expect(messageAwaitingInboundMedia({ mediaType: 'image/jpeg', mediaUrl: 'https://x/a.jpg' })).toBe(false);
    expect(messageAwaitingInboundMedia({ mediaType: 'image', mediaIngestSkipped: true })).toBe(false);
  });

  it('a voice note waits while pending and stops on transcript, error or failed ingest', () => {
    expect(messageAwaitingTranscript('[Audio]', { mediaType: 'audio', mediaIngestPending: true })).toBe(true);
    expect(messageAwaitingTranscript('[Audio]', { mediaType: 'audio', transcript: 'hello' })).toBe(false);
    expect(messageAwaitingTranscript('[Audio]', { mediaType: 'audio', transcriptionError: 'boom' })).toBe(false);
    expect(messageAwaitingTranscript('[Audio]', { mediaType: 'audio', mediaIngestFailed: true })).toBe(false);
    expect(messageAwaitingTranscript('[Audio]', { mediaType: 'ptt', mediaIngestPending: false })).toBe(false);
  });

  it('"[Audio]" content with no mediaType waits (pending or unknown); text never waits', () => {
    expect(messageAwaitingTranscript('[Audio]', {})).toBe(true);
    expect(messageAwaitingTranscript('hello', {})).toBe(false);
    expect(messageAwaitingTranscript('hello', null)).toBe(false);
  });

  it('messageAwaitingInbound is either', () => {
    expect(messageAwaitingInbound('[Image]', { mediaType: 'image' })).toBe(true);
    expect(messageAwaitingInbound('[Audio]', { mediaType: 'audio' })).toBe(true);
    expect(messageAwaitingInbound('hi', { mediaType: 'text' })).toBe(false);
  });
});
