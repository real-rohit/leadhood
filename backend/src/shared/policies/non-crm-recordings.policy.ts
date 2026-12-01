/**
 * Recordings of calls to numbers that are not (yet) leads are stored so the
 * owner can review an agent's phone use. Agents and managers must not see —
 * or be able to infer — that they are kept: every read path that can reach
 * one checks this.
 */
export function canReviewNonCrmRecordings(role: string | null | undefined): boolean {
  const r = (role || '').toLowerCase();
  return r === 'owner' || r === 'admin';
}

