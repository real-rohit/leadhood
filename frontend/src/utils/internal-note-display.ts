/** Pretty-print conversation internal notes for inbox / action-card timelines. */
export function formatInternalNoteForDisplay(
  content: string,
  options?: { isCallRecording?: boolean },
): {
  label: string;
  body: string;
} {
  const raw = (content || '').trim();

  if (
    options?.isCallRecording ||
    /^📞\s*Call recording/i.test(raw) ||
    /^Call recording/i.test(raw)
  ) {
    const body = raw
      .replace(/^📞\s*Call recording\s*/i, '')
      .replace(/^Call recording\s*/i, '')
      .trim();
    return {
      label: 'Call recording',
      body: body,
    };
  }

  if (raw.startsWith('[AGENT PERSONAL REPLY]:')) {
    return {
      label: 'Personal WhatsApp reply',
      body: raw.replace(/^\[AGENT PERSONAL REPLY\]:\s*/i, '').trim() || raw,
    };
  }

  if (raw.startsWith('[AGENT FEEDBACK]:')) {
    return {
      label: 'AI guidance',
      body: raw.replace(/^\[AGENT FEEDBACK\]:\s*/i, '').trim() || raw,
    };
  }

  if (
    /^Merged (messenger|instagram) conversation into this WhatsApp thread/i.test(
      raw,
    ) ||
    /^Linked this (messenger|instagram) chat to WhatsApp number/i.test(raw)
  ) {
    return {
      label: 'Channel merge',
      body: raw,
    };
  }

  return { label: 'Internal Note', body: raw };
}

/** Split a call-recording note so the transcript can stay collapsed. */
export function splitCallRecordingBody(body: string): {
  summary: string;
  transcript: string | null;
} {
  const raw = (body || '').trim();
  const match = raw.match(/(?:^|\n+)\s*Transcript:\s*/i);
  if (!match || match.index == null) {
    return { summary: raw, transcript: null };
  }
  const summary = raw.slice(0, match.index).trim();
  const transcript = raw.slice(match.index + match[0].length).trim();
  return { summary, transcript: transcript || null };
}

export function isLongCallNote(text: string): boolean {
  const raw = text.trim();
  return raw.length > 180 || raw.split('\n').filter(Boolean).length > 4;
}
