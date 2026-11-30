const PREFIX = 'aicrm-inbox-draft:';

export type InboxTextDraft = {
  text: string;
  fileCount: number;
  updatedAt: number;
};

const pendingFiles = new Map<string, File[]>();

function key(conversationId: string) {
  return `${PREFIX}${conversationId}`;
}

export function loadInboxDraft(conversationId: string): InboxTextDraft | null {
  try {
    const raw = localStorage.getItem(key(conversationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as InboxTextDraft;
    if (!parsed || typeof parsed.text !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveInboxDraft(
  conversationId: string,
  text: string,
  fileCount: number,
) {
  if (!conversationId) return;
  if (!text.trim() && fileCount <= 0) {
    localStorage.removeItem(key(conversationId));
    return;
  }
  const payload: InboxTextDraft = {
    text,
    fileCount,
    updatedAt: Date.now(),
  };
  localStorage.setItem(key(conversationId), JSON.stringify(payload));
}

export function clearInboxDraft(conversationId: string) {
  if (!conversationId) return;
  localStorage.removeItem(key(conversationId));
  pendingFiles.delete(conversationId);
}

export function listInboxDrafts(): Record<string, InboxTextDraft> {
  const out: Record<string, InboxTextDraft> = {};
  if (typeof window === 'undefined') return out;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(PREFIX)) continue;
    const id = k.slice(PREFIX.length);
    const draft = loadInboxDraft(id);
    if (!draft) continue;
    if (!draft.text.trim() && (draft.fileCount || 0) <= 0) continue;
    out[id] = draft;
  }
  return out;
}

export function getPendingFiles(conversationId: string): File[] {
  return pendingFiles.get(conversationId) ?? [];
}

export function setPendingFiles(conversationId: string, files: File[]) {
  if (!conversationId) return;
  if (files.length === 0) pendingFiles.delete(conversationId);
  else pendingFiles.set(conversationId, files);
}

export function draftPreview(draft: InboxTextDraft | null | undefined): string {
  if (!draft) return '';
  const t = draft.text.trim();
  if (t) return t;
  if ((draft.fileCount || 0) > 0) {
    return draft.fileCount === 1 ? 'Attachment' : `${draft.fileCount} attachments`;
  }
  return '';
}
