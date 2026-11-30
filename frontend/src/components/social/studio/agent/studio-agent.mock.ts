/**
 * Local fixture for the Studio agent while the server routes are not there (dev builds, or
 * `localStorage.studioAgentMock = '1'`). It streams the same frames the server does (turn, step,
 * plan, refresh, message) from a few keyword rules, so the chat, steps, plan cards and undo can be
 * built and tested. Nothing on the project changes. Dev-only text: English, outside i18n.
 */
import {
  DEFAULT_STUDIO_AGENT_PERSONA,
  type StudioAgentFrame,
  type StudioAgentMessage,
  type StudioAgentPlan,
  type StudioAgentSendInput,
  type StudioAgentThread,
  type StudioAgentTurnResult,
} from './studio-agent.types';

type Store = { messages: StudioAgentMessage[]; pendingPlan: StudioAgentPlan | null };
const KEY = (projectId: string) => `studioAgentMock:${projectId}`;
const mem = new Map<string, Store>();

function load(projectId: string): Store {
  const hit = mem.get(projectId);
  if (hit) return hit;
  let s: Store = { messages: [], pendingPlan: null };
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(KEY(projectId)) : null;
    if (raw) s = JSON.parse(raw);
  } catch {
    /* fresh */
  }
  mem.set(projectId, s);
  return s;
}
function save(projectId: string, s: Store) {
  const trimmed = { ...s, messages: s.messages.slice(-60) };
  mem.set(projectId, trimmed);
  try {
    window.localStorage.setItem(KEY(projectId), JSON.stringify(trimmed));
  } catch {
    /* private window */
  }
}

let seq = 0;
const nid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
const now = () => new Date().toISOString();

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

type Reply = {
  steps: { tool: string; label: string; detail: string }[];
  text: string;
  undoable?: boolean;
  plan?: Omit<StudioAgentPlan, 'id' | 'status'>;
};

function replyFor(text: string): Reply {
  const t = text.toLowerCase();
  const lang = /(hindi|english|hinglish|marathi|gujarati|tamil|arabic|spanish)/.exec(t)?.[1];
  if (lang || /language|bhasha/.test(t)) {
    const name = lang ? lang[0].toUpperCase() + lang.slice(1) : 'Hindi';
    return {
      steps: [
        { tool: 'studio_get_project', label: 'Reading the script', detail: '6 lines, 32 s' },
        { tool: 'studio_update_script', label: `Rewriting every line in ${name}`, detail: 'Hook, 4 lines and the call to action' },
        { tool: 'studio_set_project_voice', label: `Picking a ${name} voice`, detail: 'Same speed and tone' },
      ],
      text: `Done. The whole script is now in ${name}, and the narration voice speaks ${name} too. The scenes stay the same. Want a new preview?`,
      undoable: true,
    };
  }
  if (/(render|final|make the video|banao|export|preview)/.test(t)) {
    return {
      steps: [{ tool: 'studio_estimate_cost', label: 'Checking what it costs', detail: '3 AI clips, 1 voice-over' }],
      text: 'Here is the plan. I start only after you say yes.',
      plan: {
        summary: 'Make the final video',
        kind: 'render_final',
        steps: [
          { tool: 'studio_generate_broll', label: 'Make 3 AI scene clips', costly: true },
          { tool: 'studio_make_voiceover', label: 'Record the voice-over', costly: true },
          { tool: 'studio_update_timeline', label: 'Add captions and music', costly: false },
          { tool: 'studio_render_project', label: 'Render in 9:16', costly: false },
        ],
        costCredits: 42,
        dryRun: false,
      },
    };
  }
  if (/(short|chhota|seconds|trim|cut)/.test(t)) {
    return {
      steps: [
        { tool: 'studio_get_project', label: 'Reading the script', detail: '6 lines, 48 s' },
        { tool: 'studio_update_script', label: 'Tightening the lines', detail: '2 lines merged, 1 removed' },
      ],
      text: 'Shorter now: about 30 seconds. I kept the hook and the offer, merged the two middle lines and dropped the repeat.',
      undoable: true,
    };
  }
  const scene = /scene\s*(\d+)/.exec(t);
  if (scene) {
    return {
      steps: [{ tool: 'studio_swap_broll', label: `Finding a better picture for scene ${scene[1]}`, detail: 'Product photo, close-up' }],
      text: `Scene ${scene[1]} now shows a close-up of the product instead of the stock clip.`,
      undoable: true,
    };
  }
  if (/(hook|opening)/.test(t)) {
    return {
      steps: [{ tool: 'studio_update_script', label: 'Rewriting the hook', detail: '3 options, picked the punchiest' }],
      text: 'New hook: "Your floor decides how rich the room looks." Shorter, and it makes people look twice.',
      undoable: true,
    };
  }
  return {
    steps: [
      { tool: 'studio_get_project', label: 'Looking at the video', detail: 'Script ready, nothing recorded yet' },
      { tool: 'plan', label: 'Planning the edit', detail: '3 steps' },
    ],
    text: 'Got it. I will write the script from your brief, pick scenes from your product photos and add a voice. Say "make the video" when you want the final one.',
    undoable: true,
  };
}

async function turn(projectId: string, userText: string | null, reply: Reply, onFrame: (f: StudioAgentFrame) => void, signal?: AbortSignal) {
  const s = load(projectId);
  if (userText !== null) {
    const user: StudioAgentMessage = { id: nid('u'), role: 'user', text: userText, createdAt: now() };
    s.messages = [...s.messages, user];
    save(projectId, s);
    onFrame({ event: 'turn', data: { userMessage: user } });
  }
  await sleep(300, signal);
  const steps = [];
  for (const st of reply.steps) {
    const id = nid('s');
    onFrame({ event: 'step', data: { id, tool: st.tool, label: st.label, status: 'running' } });
    await sleep(650 + Math.random() * 500, signal);
    const done = { id, tool: st.tool, label: st.label, status: 'done' as const, detail: st.detail };
    steps.push(done);
    onFrame({ event: 'step', data: done });
  }
  let plan: StudioAgentPlan | undefined;
  if (reply.plan) {
    plan = { ...reply.plan, id: nid('p'), status: 'pending' };
    onFrame({ event: 'plan', data: plan });
  }
  if (reply.undoable) onFrame({ event: 'refresh', data: { parts: ['script'] } });
  const msg: StudioAgentMessage = { id: nid('a'), role: 'assistant', text: reply.text, createdAt: now(), steps, plan, undoable: reply.undoable };
  const after = load(projectId);
  after.messages = [...after.messages.map((m) => (reply.undoable ? { ...m, undoable: false } : m)), msg];
  after.pendingPlan = plan ?? null;
  save(projectId, after);
  onFrame({ event: 'message', data: { message: msg, pendingPlan: after.pendingPlan, canUndo: after.messages.some((m) => m.undoable && !m.undone) } });
}

export const mockStudioAgent = {
  thread(projectId: string): StudioAgentThread {
    const s = load(projectId);
    return {
      projectId,
      persona: DEFAULT_STUDIO_AGENT_PERSONA,
      messages: s.messages,
      pendingPlan: s.pendingPlan,
      canUndo: s.messages.some((m) => m.undoable && !m.undone),
      busy: false,
      hasMore: false,
    };
  },

  async send(projectId: string, body: StudioAgentSendInput, onFrame: (f: StudioAgentFrame) => void, signal?: AbortSignal) {
    const s = load(projectId);
    if (body.confirmPlanId || body.cancelPlanId) {
      const id = body.confirmPlanId ?? body.cancelPlanId;
      const ok = !!body.confirmPlanId;
      const plan = s.messages.find((m) => m.plan?.id === id)?.plan;
      s.messages = s.messages.map((m) => (m.plan?.id === id ? { ...m, plan: { ...m.plan!, status: ok ? 'confirmed' : 'cancelled' } } : m));
      s.pendingPlan = null;
      save(projectId, s);
      if (!ok) return turn(projectId, null, { steps: [], text: 'Okay, I left it as it is. Tell me what to change in the plan.' }, onFrame, signal);
      return turn(
        projectId,
        null,
        {
          steps: (plan?.steps ?? []).map((p) => ({ tool: p.tool, label: p.label, detail: 'Done' })),
          text: 'All done. The preview is in the panel. Tell me anything you want changed.',
          undoable: true,
        },
        onFrame,
        signal,
      );
    }
    if (body.kickoff) {
      const first = [...s.messages].reverse().find((m) => m.role === 'user');
      return turn(projectId, null, replyFor(first?.text ?? ''), onFrame, signal);
    }
    const reply = replyFor(`${body.focus?.type === 'scene' ? `scene ${body.focus.label.replace(/\D/g, '')} ` : ''}${body.text ?? ''}`);
    if (body.focus) reply.text = `${body.focus.label}: ${reply.text}`;
    return turn(projectId, body.text ?? '', reply, onFrame, signal);
  },

  async undo(projectId: string): Promise<StudioAgentTurnResult> {
    await sleep(300);
    const s = load(projectId);
    const last = [...s.messages].reverse().find((m) => m.undoable && !m.undone);
    s.messages = s.messages.map((m) => (m === last ? { ...m, undone: true, undoable: false } : m));
    const note: StudioAgentMessage = { id: nid('a'), role: 'assistant', text: last ? 'Undone: the video is back to how it was before that change.' : 'There is nothing to undo.', createdAt: now() };
    s.messages = [...s.messages, note];
    save(projectId, s);
    return { messages: [note], pendingPlan: s.pendingPlan, canUndo: s.messages.some((m) => m.undoable && !m.undone), refresh: ['script'] };
  },
};
