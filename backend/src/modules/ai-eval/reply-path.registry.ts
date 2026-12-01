import { Injectable, Optional } from '@nestjs/common';
import { RecordedReplyPath } from './core/recorded.reply-path.js';
import type { EvalReplyPath } from './core/eval.types.js';
import { ReplayDraftReplyPath } from './reply-paths/replay-draft.reply-path.js';

/**
 * The reply paths an eval run can score. Today's pipeline ships two; brain v3 (package P4) adds
 * its own with `register(...)` from its module's onModuleInit, without touching this module.
 */
@Injectable()
export class EvalReplyPathRegistry {
  private readonly paths = new Map<string, EvalReplyPath>();

  constructor(@Optional() replayDraft?: ReplayDraftReplyPath) {
    this.register(new RecordedReplyPath());
    if (replayDraft) this.register(replayDraft);
  }

  register(path: EvalReplyPath): void {
    this.paths.set(path.id, path);
  }

  get(id: string): EvalReplyPath | undefined {
    return this.paths.get(id);
  }

  list(): { id: string; label: string; deterministic: boolean }[] {
    return [...this.paths.values()].map((p) => ({
      id: p.id,
      label: p.label,
      deterministic: p.deterministic,
    }));
  }
}
