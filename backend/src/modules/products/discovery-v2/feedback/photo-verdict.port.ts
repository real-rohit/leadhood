/**
 * Photo-verdict hook for package D4 (photo, voice, video). Teach product search (D5) calls every
 * registered listener when a person's verdict concerns a search made with a customer photo, so D4
 * can learn from it (for example: add the photo as one more image of the right product, or keep a
 * labelled pair for its image-model comparison). D5 never reads or changes D4's data itself.
 *
 * phase: given (feedback saved; `applied` says whether it applies at once), approved (an owner /
 * admin approved it in the corrections queue), undone (the giver undid it, or it was rejected).
 * Listeners must be quick and must not throw (errors are logged and ignored).
 */
export interface PhotoVerdictEvent {
  organizationId: string;
  phase: 'given' | 'approved' | 'undone';
  searchId: string;
  feedbackId: string | null;
  conversationId: string | null;
  photo: {
    storageKey?: string;
    url?: string;
    mimeType?: string;
    mediaId?: string;
  };
  verdict: 'right' | 'wrong' | 'not_have' | 'not_request';
  /** right / wrong: the lot a person says the photo shows. */
  correctProductId: string | null;
  /** The shown lots a person says the photo does not show. */
  wrongProductIds: string[];
  /** true = the verdict counts now (auto-apply role, or approved). */
  applied: boolean;
  role: string | null;
}

export type PhotoVerdictListener = (
  e: PhotoVerdictEvent,
) => void | Promise<void>;

const listeners = new Set<PhotoVerdictListener>();

export const photoVerdictPort = {
  /** Returns a function that removes the listener. */
  register(fn: PhotoVerdictListener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  async emit(
    e: PhotoVerdictEvent,
    onError?: (err: unknown) => void,
  ): Promise<void> {
    for (const fn of [...listeners]) {
      try {
        await fn(e);
      } catch (err) {
        onError?.(err);
      }
    }
  },
  size(): number {
    return listeners.size;
  },
};
