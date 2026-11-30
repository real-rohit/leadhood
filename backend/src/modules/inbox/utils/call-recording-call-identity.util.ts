import { phoneTail10 } from './call-recording-phone.util.js';

type Identity = { sourceFingerprint?: string | null; startedAt?: string | null; phone?: string | null };
function parsed(identity: Identity) {
  const match = /^calllog:[12]:(\d+):(\d+)$/.exec(identity.sourceFingerprint || '');
  const time = match ? Number(match[2]) : Date.parse(identity.startedAt || '');
  const phone = phoneTail10(match?.[1] || identity.phone);
  return { time, phone };
}

/** Filename equality alone never proves two recordings belong to one call. */
export function sameRecordingCall(a: Identity, b: Identity): boolean {
  const af = a.sourceFingerprint?.trim();
  const bf = b.sourceFingerprint?.trim();
  if (af && bf && af === bf) return true;
  if (af?.startsWith('calllog:') && bf?.startsWith('calllog:')) return false;
  const aa = parsed(a), bb = parsed(b);
  return aa.phone.length >= 8 && aa.phone === bb.phone &&
    Number.isFinite(aa.time) && Number.isFinite(bb.time) && aa.time === bb.time;
}
