/**
 * The onboarding turn parser's prompt and the strict read of what the model returns. One call per
 * typed message (operation `onboarding_agent_turn`, decisions route, forceJson). The model only
 * proposes {intent, step, patches, confidence}; onboarding-reducer.ts decides.
 */
import {
  ONBOARDING_INTENTS,
  type OnboardingIntent,
  type OnboardingPatch,
} from '../../memory/contracts.js';
import { editableFields, fieldFor } from './onboarding-graph.js';
import type { ModelParse, ReducerState } from './onboarding-reducer.js';
import { slot } from './onboarding-reducer.js';

export const TURN_SYSTEM_PROMPT = `You read one message from a business owner who is setting up Leadhood with an assistant.
Return ONLY a JSON object: {"intent": string, "step": string|null, "patches": [{"step": string, "field": string, "value": string}], "confidence": number, "reply": string|null, "question": string|null}.

intent is one of:
- "answer": they give values for the step they are on (or another step). Put each value in patches.
- "edit_field": they change an earlier answer ("my company name is actually X", "industry galat hai, granite karo"). Put the new value in patches.
- "goto_step": they want to go to a step ("go back to business details", "pichle step pe chalo", "व्यापार की जानकारी पर वापस जाओ"). Put its id in step.
- "skip": skip a step (step = its id, or null for the current one).
- "undo": undo the last change ("undo that", "wapas kar do", "पिछला बदलाव हटाओ").
- "confirm" / "cancel": yes / no to a change waiting for their answer.
- "status": where am I, what is left.
- "help": a question about setup. Put a short answer in reply, in the same language and script the owner wrote in.

Rules:
- Use only the step ids and field keys listed below. Never invent one. Values are short and in the owner's words; translate nothing.
- "back" / "previous" means the step listed just before the current one.
- Never put an API key, password or token in patches.
- confidence is 0..1: how sure you are about intent, step and every value. Below 0.6 write a short clarifying question in question (same language as the owner).
- No markdown, no extra keys.`;

export function buildTurnPrompt(
  state: ReducerState,
  text: string,
  recent: { role: string; text: string }[],
): string {
  const steps = state.steps
    .map((s, i) => `${i + 1}. ${s.id} — ${s.title}${s.done ? ' (done)' : ''}`)
    .join('\n');
  const fields = editableFields()
    .filter(({ step }) => state.steps.some((s) => s.id === step))
    .map(({ step, field }) => {
      const v = state.saved[slot(step, field.key)];
      return `- ${step}.${field.key} (${field.label})${v ? `: "${v.slice(0, 120)}"` : ': not set'}`;
    })
    .join('\n');
  const pending = state.pendingConfirm
    ? `Waiting for a yes/no: change ${state.pendingConfirm.step}.${state.pendingConfirm.field} from "${state.pendingConfirm.before ?? ''}" to "${state.pendingConfirm.after}".`
    : 'Nothing is waiting for a yes/no.';
  const history = recent
    .slice(-6)
    .map(
      (t) =>
        `${t.role === 'user' ? 'Owner' : 'Assistant'}: ${t.text.slice(0, 300)}`,
    )
    .join('\n');
  return `STEPS (in order):
${steps || '(none)'}

CURRENT STEP: ${state.currentStep ?? '(none)'}

EDITABLE FIELDS (step.field):
${fields || '(none: this person can only move between steps or skip)'}

${pending}

RECENT CHAT:
${history || '(none)'}

OWNER MESSAGE:
"""${text.slice(0, 1500)}"""`;
}

function stripFences(raw: string): string {
  const t = raw.trim();
  const fenced = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1];
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  return first >= 0 && last > first ? t.slice(first, last + 1) : t;
}

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

/**
 * The model's JSON → a ModelParse, dropping anything outside the graph. Unreadable output →
 * confidence 0 (the reducer asks a question; nothing is written).
 */
export function parseTurnJson(
  raw: string,
  knownSteps: Set<string>,
): ModelParse {
  let obj: Record<string, unknown>;
  try {
    const v = JSON.parse(stripFences(raw || ''));
    obj =
      v && typeof v === 'object' && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : {};
  } catch {
    return {
      intent: 'answer',
      step: null,
      patches: [],
      confidence: 0,
      reply: null,
      question: null,
    };
  }
  const intent = (ONBOARDING_INTENTS as readonly string[]).includes(
    String(obj.intent),
  )
    ? (obj.intent as OnboardingIntent)
    : 'answer';
  const step =
    typeof obj.step === 'string' && knownSteps.has(obj.step) ? obj.step : null;
  const patches: OnboardingPatch[] = [];
  if (Array.isArray(obj.patches)) {
    for (const p of obj.patches.slice(0, 10)) {
      if (!p || typeof p !== 'object') continue;
      const r = p as Record<string, unknown>;
      const s = typeof r.step === 'string' ? r.step : '';
      const f = typeof r.field === 'string' ? r.field : '';
      const value =
        typeof r.value === 'string'
          ? r.value
          : typeof r.value === 'number'
            ? String(r.value)
            : '';
      if (!knownSteps.has(s) || !value.trim()) continue;
      // Field keys outside the graph stay (the reducer answers "set up on its own page") only for
      // a known step; unknown keys on an editable step are dropped.
      if (fieldFor(s, f) || !editableFields().some((e) => e.step === s))
        patches.push({ step: s, field: f, value: value.trim() });
    }
  }
  const c = Number(obj.confidence);
  const confidence = Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0;
  // An intent that needs a step or values but has none is not a sure parse.
  const unsure =
    (intent === 'goto_step' && !step) ||
    ((intent === 'answer' || intent === 'edit_field') &&
      !patches.length &&
      !str(obj.reply, 10));
  return {
    intent,
    step,
    patches,
    confidence: unsure ? Math.min(confidence, 0.3) : confidence,
    reply: str(obj.reply, 600),
    question: str(obj.question, 300),
  };
}
