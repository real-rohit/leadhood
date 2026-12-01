import type { GroupBotJobPayload } from './block-bot.types.js';

const WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
  'editedMessage',
];

function unwrapMessageContent(msgContent: any): any {
  if (!msgContent || typeof msgContent !== 'object') return msgContent;
  let current = msgContent;
  for (let i = 0; i < 5; i++) {
    const key = WRAPPER_KEYS.find((k) => current?.[k]?.message);
    if (!key) break;
    current = current[key].message;
  }
  return current;
}

/**
 * A WhatsApp edit: protocolMessage type MESSAGE_EDIT (14) carrying the new message and the key of
 * the message it replaces. null for anything else.
 */
export function editedContent(msgContent: any): { content: any; originalId: string } | null {
  const p = msgContent?.protocolMessage;
  if (!p || typeof p !== 'object') return null;
  const isEdit = p.type === 14 || p.type === 'MESSAGE_EDIT' || !!p.editedMessage;
  const originalId = String(p.key?.id || '').trim();
  if (!isEdit || !originalId || !p.editedMessage) return null;
  const inner = unwrapMessageContent(p.editedMessage.message ?? p.editedMessage);
  return inner ? { content: inner, originalId } : null;
}

/**
 * The sender's phone digits. WhatsApp now often sends the sender as "…@lid" (no number in it) with
 * the real number beside it (participantAlt / participantPn). A LID's digits are never a phone:
 * '' when the number is not in the message (the caller resolves it from the group).
 */
export function groupSenderPhone(msg: any, participantJid: string): string {
  const candidates = [
    msg?.key?.participantAlt,
    msg?.key?.participantPn,
    msg?.participantAlt,
    msg?.participantPn,
    participantJid,
  ];
  for (const c of candidates) {
    const jid = String(c || '')
      .trim()
      .toLowerCase();
    if (!jid || jid.endsWith('@lid') || jid.endsWith('@g.us')) continue;
    const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits) return digits;
  }
  return '';
}

/** A pushName that is really a WhatsApp id: "236377887264959", "…@lid" or "…@s.whatsapp.net". */
const ID_AS_PUSHNAME = /^(\d{6,20})(@lid|@s\.whatsapp\.net)?$/i;

/**
 * Who posted a group message. Evolution sometimes leaves `key.participant` out of a group message
 * and puts the sender's id in `pushName` instead (incident 2026-11-17: SRS stock posts with photos
 * were dropped, so no product was made). Bare digits there are a LID, never a phone number.
 */
export function groupSenderJid(msg: any): { jid: string; fromPushName: boolean } {
  const jid = String(
    msg?.key?.participant || msg?.participant || msg?.key?.participantAlt || '',
  ).trim();
  if (jid) return { jid, fromPushName: false };
  const m = ID_AS_PUSHNAME.exec(String(msg?.pushName || '').trim());
  if (!m) return { jid: '', fromPushName: false };
  return { jid: `${m[1]}${(m[2] || '@lid').toLowerCase()}`, fromPushName: true };
}

/**
 * Extract inbound WhatsApp *group* messages for the block bot.
 * Does not create CRM conversations — separate from MessageNormalizer.
 */
export function extractGroupBotMessages(
  payload: any,
  meta: {
    organizationId: string;
    instanceDbId: string;
    providerInstanceId: string;
  },
): GroupBotJobPayload[] {
  const eventType = payload?.event;
  const isUpsert =
    eventType === 'messages.upsert' || eventType === 'MESSAGES_UPSERT';
  if (!isUpsert) return [];

  const data = payload?.data;
  const messages = Array.isArray(data?.message) ? data.message : [data];
  const out: GroupBotJobPayload[] = [];

  for (const msg of messages) {
    if (!msg?.message || !msg?.key) continue;
    const remoteJid = String(msg.key.remoteJid || '').trim();
    if (!remoteJid.toLowerCase().endsWith('@g.us')) continue;

    const fromMe = Boolean(msg.key.fromMe);
    const participantJid = groupSenderJid(msg).jid;
    if (!fromMe && !participantJid) continue;

    let msgContent = unwrapMessageContent(msg.message);
    if (!msgContent) continue;
    // An edited message comes as a protocol message holding the new text and the original's id.
    const edit = editedContent(msgContent);
    if (edit) msgContent = edit.content;

    let type: GroupBotJobPayload['type'] = 'other';
    let content = '';
    let mimeType: string | undefined;
    let fileName: string | undefined;

    if (msgContent.conversation) {
      type = 'text';
      content = msgContent.conversation;
    } else if (msgContent.extendedTextMessage) {
      type = 'text';
      content = msgContent.extendedTextMessage.text || '';
    } else if (msgContent.imageMessage) {
      type = 'image';
      content = msgContent.imageMessage.caption || '';
      mimeType = msgContent.imageMessage.mimetype;
      fileName = msgContent.imageMessage.fileName;
    } else if (msgContent.videoMessage) {
      type = 'video';
      content = msgContent.videoMessage.caption || '';
      mimeType = msgContent.videoMessage.mimetype;
      fileName = msgContent.videoMessage.fileName;
    } else if (msgContent.documentMessage) {
      type = 'document';
      content =
        msgContent.documentMessage.caption ||
        msgContent.documentMessage.fileName ||
        '';
      mimeType = msgContent.documentMessage.mimetype;
      fileName = msgContent.documentMessage.fileName;
    } else if (msgContent.audioMessage) {
      type = 'audio';
      mimeType = msgContent.audioMessage.mimetype;
    } else if (msgContent.albumMessage) {
      type = 'text';
      content = msgContent.albumMessage.caption || '';
    }
    // F3: a tapped reply button (shown only on some phones) reads as its text, quoting the button message.
    else if (msgContent.buttonsResponseMessage || msgContent.templateButtonReplyMessage) {
      const b = msgContent.buttonsResponseMessage || msgContent.templateButtonReplyMessage;
      type = 'text';
      content = String(b.selectedDisplayText || b.selectedButtonId || b.selectedId || '');
    }
    // F3: a poll vote (Evolution decrypts it: vote.selectedOptions are the option texts).
    let pollVote: GroupBotJobPayload['pollVote'];
    const pu = msgContent.pollUpdateMessage;
    if (pu?.pollCreationMessageKey?.id) {
      const sel = Array.isArray(pu.vote?.selectedOptions) ? pu.vote.selectedOptions : [];
      pollVote = {
        pollMessageId: String(pu.pollCreationMessageKey.id),
        selected: sel.filter((x: unknown) => typeof x === 'string').map(String).slice(0, 12),
      };
    }

    const participantPhone = groupSenderPhone(msg, participantJid);
    if (edit && !content.trim()) continue;

    out.push({
      organizationId: meta.organizationId,
      instanceDbId: meta.instanceDbId,
      providerInstanceId: meta.providerInstanceId,
      groupJid: remoteJid,
      participantJid: participantJid || remoteJid,
      participantPhone,
      messageId: String(msg.key.id || `${Date.now()}`),
      fromMe,
      type,
      content,
      mimeType,
      fileName,
      rawMessage: msg,
      ...(edit ? { editOf: edit.originalId } : {}),
      ...(pollVote ? { pollVote } : {}),
    });
  }

  return out;
}
