import {
  PROCESS_END,
  PROCESS_STOP,
  type ProcessNextRule,
} from '../../../core/database/schema/task_engine.js';
import { evaluateNextRules } from './rules.util.js';

/**
 * Go-live planner (plan §6 slice 4): where is every block standing today?
 * Pure — the service loads rows, this decides, the owner reviews, then apply.
 */

export interface PlanStep {
  key: string;
  seq: number;
  formIds: string[];
  nextRules: ProcessNextRule[];
  active: boolean;
}

export interface PlanBlock {
  id: string;
  /** Normalised block number, or null when the slip has none. */
  key: string | null;
  blockNumber: string;
  createdAt: Date;
  linkedSubmissionIds: string[] | null;
}

export interface PlanSlip {
  id: string;
  formId: string;
  createdAt: Date;
  payload: Record<string, unknown>;
  refs: { submissionIds: string[]; keys: string[] };
}

export type PlanStatus =
  | 'start' // only the block slip — first step opens
  | 'continue' // somewhere in the chain — next step opens
  | 'done' // dispatched
  | 'stopped' // went to another factory
  | 'split' // cut into pieces; the pieces carry on
  | 'stale' // nothing for longer than staleDays — left out
  | 'no_next' // the last step's rules give no next step
  | 'has_chain'; // already followed by the engine

export interface PlanRow {
  blockSubmissionId: string;
  blockNumber: string;
  parentBlockId: string | null;
  status: PlanStatus;
  lastStepKey: string | null;
  lastSlipId: string | null;
  lastActivityAt: Date;
  nextStepKey: string | null;
}

export interface PlanInput {
  steps: PlanStep[];
  blocks: PlanBlock[];
  slips: PlanSlip[];
  /** Block slip ids the engine already has a chain for. */
  existing: Set<string>;
  now: Date;
  /** Leave out blocks with no slip for this many days (null = keep all). */
  staleDays: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Follow default rules past inactive steps, as the engine does. */
function landOnActive(steps: PlanStep[], go: string | null): string | null {
  const seen = new Set<string>();
  let current = go;
  while (current && current !== PROCESS_END && current !== PROCESS_STOP) {
    const step = steps.find((s) => s.key === current);
    if (!step || seen.has(current)) return null;
    if (step.active) return current;
    seen.add(current);
    current = evaluateNextRules(step.nextRules, {
      formId: null,
      payload: null,
    });
  }
  return current;
}

export function planGoLive(input: PlanInput): PlanRow[] {
  const { steps, blocks, slips, existing, now, staleDays } = input;
  const stepByForm = new Map<string, PlanStep>();
  for (const s of [...steps].sort((a, b) => a.seq - b.seq)) {
    for (const f of s.formIds) if (!stepByForm.has(f)) stepByForm.set(f, s);
  }
  const blockIds = new Set(blocks.map((b) => b.id));
  const byKey = new Map<string, string[]>();
  for (const b of blocks) {
    if (!b.key) continue;
    byKey.set(b.key, [...(byKey.get(b.key) ?? []), b.id]);
  }

  // Which blocks each work slip is about (by slip link first, block number second).
  const slipsByBlock = new Map<string, PlanSlip[]>();
  const slipById = new Map(slips.map((s) => [s.id, s]));
  for (const slip of slips) {
    if (!stepByForm.has(slip.formId)) continue;
    const hit = new Set(
      slip.refs.submissionIds.filter((id) => blockIds.has(id)),
    );
    if (!hit.size) {
      for (const key of slip.refs.keys) {
        const ids = byKey.get(key) ?? [];
        // A block number shared by several slips (re-entered block) is ambiguous: skip.
        if (ids.length === 1) hit.add(ids[0]);
      }
    }
    for (const id of hit)
      slipsByBlock.set(id, [...(slipsByBlock.get(id) ?? []), slip]);
  }

  // Pieces: a block slip linked to another block slip (Dressing split) — linked
  // = [parent block, dressing slip].
  const parentOf = new Map<string, string>();
  const spawnSlipOf = new Map<string, string>();
  for (const b of blocks) {
    const links = b.linkedSubmissionIds ?? [];
    const parent = links.find((id) => blockIds.has(id) && id !== b.id);
    if (!parent) continue;
    parentOf.set(b.id, parent);
    const spawn = links.find((id) => slipById.has(id));
    if (spawn) spawnSlipOf.set(b.id, spawn);
  }
  const hasChildren = new Set(parentOf.values());

  const rows: PlanRow[] = [];
  for (const block of blocks) {
    const base = {
      blockSubmissionId: block.id,
      blockNumber: block.blockNumber,
      parentBlockId: parentOf.get(block.id) ?? null,
    };
    const own = [...(slipsByBlock.get(block.id) ?? [])];
    // A piece with no slip of its own stands where the split left it.
    const spawnId = spawnSlipOf.get(block.id);
    if (!own.length && spawnId) own.push(slipById.get(spawnId)!);

    const last = own.sort((a, b) => {
      const sa = stepByForm.get(a.formId)!.seq;
      const sb = stepByForm.get(b.formId)!.seq;
      return sa !== sb
        ? sb - sa
        : b.createdAt.getTime() - a.createdAt.getTime();
    })[0];
    const lastStep = last ? stepByForm.get(last.formId)! : null;
    const lastActivityAt = own.reduce(
      (max, s) => (s.createdAt > max ? s.createdAt : max),
      block.createdAt,
    );
    const row = (status: PlanStatus, nextStepKey: string | null): PlanRow => ({
      ...base,
      status,
      lastStepKey: lastStep?.key ?? null,
      lastSlipId: last?.id ?? null,
      lastActivityAt,
      nextStepKey,
    });

    if (existing.has(block.id)) {
      rows.push(row('has_chain', null));
      continue;
    }
    if (hasChildren.has(block.id)) {
      rows.push(row('split', null));
      continue;
    }

    let go: string | null;
    if (!last || !lastStep) {
      go =
        [...steps].sort((a, b) => a.seq - b.seq).find((s) => s.active)?.key ??
        null;
    } else {
      go = landOnActive(
        steps,
        evaluateNextRules(lastStep.nextRules, {
          formId: last.formId,
          payload: last.payload,
        }),
      );
    }

    if (go === PROCESS_END) {
      rows.push(row('done', null));
      continue;
    }
    if (go === PROCESS_STOP) {
      rows.push(row('stopped', null));
      continue;
    }
    if (
      staleDays != null &&
      now.getTime() - lastActivityAt.getTime() > staleDays * DAY_MS
    ) {
      rows.push(row('stale', go));
      continue;
    }
    if (!go) {
      rows.push(row('no_next', null));
      continue;
    }
    rows.push(row(last ? 'continue' : 'start', go));
  }
  return rows;
}
