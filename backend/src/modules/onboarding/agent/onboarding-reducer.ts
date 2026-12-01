/**
 * Agent-led onboarding: the pure reducer. One turn (a tapped action, or the model's parse of what the
 * person wrote) → the next session state, the writes to run, and the reply. The model never writes:
 * it only proposes {intent, step, patches, confidence}; this code decides what happens.
 *
 * Rules (PLAN §4):
 * - A new value saves straight away. A change to a saved value (or a sensitive field) waits for a yes
 *   (pendingConfirm with before → after). One pending change at a time.
 * - "Go back to X" only moves currentStep; nothing is lost.
 * - An edit of another step's field keeps the person where they were (returnTo).
 * - Under ONBOARDING_MIN_CONFIDENCE: one short question with 2–3 options, no write.
 * - Keys and passwords are never read from chat: the turn opens the key step instead.
 */
import {
  ONBOARDING_MIN_CONFIDENCE,
  type OnboardingTurnParse,
} from '../../memory/contracts.js';
import { fieldFor, nodeFor } from './onboarding-graph.js';
import {
  line,
  option,
  type AgentOption,
  type AgentReply,
} from './onboarding-lines.js';

export type PendingConfirm = {
  step: string;
  field: string;
  before: string | null;
  after: string;
  /** Where the person was when they asked for the change. */
  returnTo: string | null;
};

export type ReducerStep = { id: string; title: string; done: boolean };

export type ReducerState = {
  currentStep: string | null;
  /** The steps this viewer sees (getStatus order). */
  steps: ReducerStep[];
  /** Saved values, `step.field` → value (null = never set). */
  saved: Record<string, string | null>;
  pendingConfirm: PendingConfirm | null;
  /** Owner / admin: may write setup answers. */
  canEdit: boolean;
};

export type AgentAction = {
  type: 'goto_step' | 'confirm' | 'cancel' | 'undo' | 'skip';
  step?: string;
  changeId?: string;
};

/** What the model returned, plus its optional reply text in the writer's language. */
export type ModelParse = OnboardingTurnParse & {
  reply?: string | null;
  question?: string | null;
};

export type ReducerInput =
  | { kind: 'action'; action: AgentAction }
  | { kind: 'parse'; parse: ModelParse }
  | { kind: 'secret' };

export type ReducerEffect =
  | {
      kind: 'write';
      step: string;
      field: string;
      before: string | null;
      after: string;
      confirmed: boolean;
    }
  | { kind: 'undo'; changeId?: string }
  | { kind: 'skip'; step: string };

export type WriteEffect = Extract<ReducerEffect, { kind: 'write' }>;

export type ReducerOutput = {
  currentStep: string | null;
  pendingConfirm: PendingConfirm | null;
  effects: ReducerEffect[];
  /** null: the service writes the reply after running the effects (undo). */
  reply: AgentReply | null;
  /** Move to the next open step once the writes are in (when the current one is now done). */
  advance?: boolean;
};

const MAX_PATCHES = 6;

export const slot = (step: string, field: string) => `${step}.${field}`;

function titleOf(state: ReducerState, step: string | null | undefined): string {
  if (!step) return '';
  return state.steps.find((s) => s.id === step)?.title ?? step;
}

function labelOf(step: string, field: string): string {
  return fieldFor(step, field)?.label ?? field;
}

function known(
  state: ReducerState,
  step: string | null | undefined,
): step is string {
  return !!step && state.steps.some((s) => s.id === step);
}

/** The first open step after `from` (wrapping), or null when everything is done. */
export function nextOpenStep(
  steps: ReducerStep[],
  from: string | null,
): string | null {
  if (!steps.length) return null;
  const at = steps.findIndex((s) => s.id === from);
  // Unknown / no step: look from the top, the first step included.
  const start = at < 0 ? -1 : at;
  for (let i = 1; i <= steps.length; i++) {
    const s = steps[(start + i + steps.length) % steps.length];
    if (!s.done && s.id !== from) return s.id;
  }
  return null;
}

function reviewList(state: ReducerState, step: string, field: string): string {
  const affects = fieldFor(step, field)?.affects ?? [];
  return affects
    .filter((id) => known(state, id))
    .map((id) => titleOf(state, id))
    .join(', ');
}

function clarify(
  state: ReducerState,
  parse?: ModelParse | null,
): ReducerOutput {
  const options: AgentOption[] = [];
  const cur = state.currentStep;
  const guess =
    parse?.step && known(state, parse.step) && parse.step !== cur
      ? parse.step
      : null;
  if (guess)
    options.push(
      option(
        'option.goto',
        { type: 'goto_step', step: guess },
        { step: titleOf(state, guess) },
      ),
    );
  if (cur && known(state, cur)) {
    options.push(
      option(
        'option.continue',
        { type: 'goto_step', step: cur },
        { step: titleOf(state, cur) },
      ),
    );
    options.push(
      option(
        'option.skip',
        { type: 'skip', step: cur },
        { step: titleOf(state, cur) },
      ),
    );
  } else {
    const next = nextOpenStep(state.steps, null);
    if (next)
      options.push(
        option(
          'option.goto',
          { type: 'goto_step', step: next },
          { step: titleOf(state, next) },
        ),
      );
  }
  const reply = line('clarify', {}, options.slice(0, 3));
  const question = parse?.question?.trim();
  return {
    currentStep: state.currentStep,
    pendingConfirm: state.pendingConfirm,
    effects: [],
    // The model's own question follows the writer's language; the options stay fixed lines.
    reply: question
      ? { text: question.slice(0, 300), options: reply.options }
      : reply,
  };
}

function keep(
  state: ReducerState,
  reply: AgentReply | null,
  extra: Partial<ReducerOutput> = {},
): ReducerOutput {
  return {
    currentStep: state.currentStep,
    pendingConfirm: state.pendingConfirm,
    effects: [],
    reply,
    ...extra,
  };
}

function confirmPending(state: ReducerState): ReducerOutput {
  const p = state.pendingConfirm;
  if (!p) return keep(state, line('nothingToConfirm'));
  const steps = reviewList(state, p.step, p.field);
  const params = {
    field: labelOf(p.step, p.field),
    value: p.after,
    ...(steps ? { steps } : {}),
  };
  return {
    currentStep:
      p.returnTo && known(state, p.returnTo) ? p.returnTo : state.currentStep,
    pendingConfirm: null,
    effects: [
      {
        kind: 'write',
        step: p.step,
        field: p.field,
        before: p.before,
        after: p.after,
        confirmed: true,
      },
    ],
    reply: line(steps ? 'changedReview' : 'changed', params),
  };
}

function cancelPending(state: ReducerState): ReducerOutput {
  const p = state.pendingConfirm;
  if (!p) return keep(state, line('nothingToConfirm'));
  return {
    currentStep:
      p.returnTo && known(state, p.returnTo) ? p.returnTo : state.currentStep,
    pendingConfirm: null,
    effects: [],
    reply: line('cancelled'),
  };
}

function gotoStep(
  state: ReducerState,
  step: string | null | undefined,
): ReducerOutput {
  if (!known(state, step)) return keep(state, line('unknownStep'));
  return keep(state, line('movedTo', { step: titleOf(state, step) }), {
    currentStep: step,
  });
}

function skipStep(
  state: ReducerState,
  step: string | null | undefined,
): ReducerOutput {
  const id = step || state.currentStep;
  if (!known(state, id)) return keep(state, line('unknownStep'));
  return {
    currentStep: id,
    pendingConfirm: state.pendingConfirm,
    effects: [{ kind: 'skip', step: id }],
    reply: line('skipped', { step: titleOf(state, id) }),
    advance: true,
  };
}

function status(state: ReducerState): ReducerOutput {
  const done = state.steps.filter((s) => s.done).length;
  const open =
    state.steps.find((s) => s.id === state.currentStep && !s.done)?.id ??
    nextOpenStep(state.steps, state.currentStep);
  if (!open) return keep(state, line('allDone'));
  return keep(
    state,
    line(
      'status',
      {
        done: String(done),
        total: String(state.steps.length),
        next: titleOf(state, open),
      },
      [
        option(
          'option.goto',
          { type: 'goto_step', step: open },
          { step: titleOf(state, open) },
        ),
      ],
    ),
  );
}

function answer(state: ReducerState, parse: ModelParse): ReducerOutput {
  const patches = (parse.patches || [])
    .filter(
      (p) =>
        p && p.step && p.field && typeof p.value === 'string' && p.value.trim(),
    )
    .slice(0, MAX_PATCHES);
  if (!patches.length) {
    if (parse.reply?.trim())
      return keep(state, { text: parse.reply.trim().slice(0, 600) });
    return clarify(state, parse);
  }
  if (!state.canEdit) return keep(state, line('ownerOnly'));

  const writes: WriteEffect[] = [];
  let pending: PendingConfirm | null = state.pendingConfirm;
  let pendingNew = false;
  let firstNote: AgentReply | null = null;
  let extraConfirm = false;
  const note = (r: AgentReply) => {
    if (!firstNote) firstNote = r;
  };

  for (const p of patches) {
    const def = fieldFor(p.step, p.field);
    if (!def) {
      if (nodeFor(p.step) && known(state, p.step)) {
        note(
          line('notEditableHere', { step: titleOf(state, p.step) }, [
            option(
              'option.goto',
              { type: 'goto_step', step: p.step },
              { step: titleOf(state, p.step) },
            ),
            option(
              'option.skip',
              { type: 'skip', step: p.step },
              { step: titleOf(state, p.step) },
            ),
          ]),
        );
      }
      continue;
    }
    if (!known(state, p.step)) continue;
    const value = p.value.trim();
    const label = def.label;
    if (value.length > def.maxLen) {
      note(
        line('invalidValue', {
          field: label,
          error: `Keep it under ${def.maxLen} characters`,
        }),
      );
      continue;
    }
    const err = def.validate?.(value) ?? null;
    if (err) {
      note(line('invalidValue', { field: label, error: err }));
      continue;
    }
    const before = state.saved[slot(p.step, p.field)] ?? null;
    if ((before ?? '').trim() === value) {
      note(line('alreadySaved', { field: label, value }));
      continue;
    }
    if ((before && before.trim()) || def.sensitive) {
      if (pending) {
        extraConfirm = true;
        continue;
      }
      pending = {
        step: p.step,
        field: p.field,
        before,
        after: value,
        returnTo: state.currentStep,
      };
      pendingNew = true;
      continue;
    }
    writes.push({
      kind: 'write',
      step: p.step,
      field: p.field,
      before,
      after: value,
      confirmed: false,
    });
  }

  // "answer" works on the step it answers; "edit_field" keeps the person where they were.
  const target = patches[0].step;
  const currentStep =
    parse.intent === 'answer' && known(state, target) && !pendingNew
      ? target
      : state.currentStep;

  let reply: AgentReply | null;
  if (pendingNew && pending) {
    reply = line(
      'confirmChange',
      {
        field: labelOf(pending.step, pending.field),
        before: pending.before ?? '',
        after: pending.after,
      },
      [
        option('option.confirm', { type: 'confirm' }),
        option('option.cancel', { type: 'cancel' }),
      ],
    );
  } else if (writes.length === 1) {
    const w = writes[0];
    const steps = reviewList(state, w.step, w.field);
    reply = line(steps ? 'savedReview' : 'saved', {
      field: labelOf(w.step, w.field),
      value: w.after,
      ...(steps ? { steps } : {}),
    });
  } else if (writes.length > 1) {
    reply = line('savedMany', {
      count: String(writes.length),
      fields: writes.map((w) => labelOf(w.step, w.field)).join(', '),
    });
  } else if (extraConfirm && state.pendingConfirm) {
    reply = line('oneAtATime', {}, [
      option('option.confirm', { type: 'confirm' }),
      option('option.cancel', { type: 'cancel' }),
    ]);
  } else {
    reply = firstNote ?? clarify(state, parse).reply;
  }

  return {
    currentStep,
    pendingConfirm: pending,
    effects: writes,
    reply,
    advance: writes.length > 0 && !pendingNew,
  };
}

export function reduceTurn(
  state: ReducerState,
  input: ReducerInput,
): ReducerOutput {
  if (input.kind === 'secret') {
    const step = known(state, 'ai_key') ? 'ai_key' : state.currentStep;
    return keep(state, line('noKeysInChat'), { currentStep: step });
  }

  if (input.kind === 'action') {
    const a = input.action;
    switch (a.type) {
      case 'goto_step':
        return gotoStep(state, a.step);
      case 'confirm':
        return confirmPending(state);
      case 'cancel':
        return cancelPending(state);
      case 'undo':
        return keep(state, null, {
          effects: [
            { kind: 'undo', ...(a.changeId ? { changeId: a.changeId } : {}) },
          ],
        });
      case 'skip':
        return skipStep(state, a.step);
      default:
        return keep(state, line('clarify'));
    }
  }

  const parse = input.parse;
  const confidence = Number.isFinite(parse.confidence) ? parse.confidence : 0;
  // A yes / no to a waiting change needs no high confidence when the model is sure of the intent.
  if (
    parse.intent === 'confirm' &&
    state.pendingConfirm &&
    confidence >= ONBOARDING_MIN_CONFIDENCE
  )
    return confirmPending(state);
  if (
    parse.intent === 'cancel' &&
    state.pendingConfirm &&
    confidence >= ONBOARDING_MIN_CONFIDENCE
  )
    return cancelPending(state);
  if (parse.intent === 'help')
    return keep(
      state,
      parse.reply?.trim()
        ? { text: parse.reply.trim().slice(0, 600) }
        : line('help'),
    );
  if (parse.intent === 'status') return status(state);
  if (confidence < ONBOARDING_MIN_CONFIDENCE) return clarify(state, parse);

  switch (parse.intent) {
    case 'goto_step':
      return known(state, parse.step)
        ? gotoStep(state, parse.step)
        : clarify(state, parse);
    case 'skip':
      return skipStep(state, parse.step);
    case 'undo':
      return keep(state, null, { effects: [{ kind: 'undo' }] });
    case 'answer':
    case 'edit_field':
      return answer(state, parse);
    case 'confirm':
    case 'cancel':
      return keep(state, line('nothingToConfirm'));
    default:
      return clarify(state, parse);
  }
}
