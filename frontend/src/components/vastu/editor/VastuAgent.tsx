'use client';

import { useEffect, useRef, useState } from 'react';
import { ActionIcon, CloseButton, FileButton, Loader, Textarea, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconCheck, IconChevronDown, IconMicrophone, IconPhotoPlus, IconPlayerStopFilled, IconSend, IconSparkles, IconX } from '@tabler/icons-react';
import { base64Of, thumbnailOf } from './plan-file';
import { useT } from '@/i18n/app';
import { VastuService, type VastuAgentMessage } from '@/services/vastu.service';
import '../vastu-screens.css';

type Tool = { kind: 'tool'; name: string; args: Record<string, unknown>; status: 'run' | 'ok' | 'fail'; note: string };
type Step = { kind: 'user' | 'agent'; text: string; photo?: string } | Tool;
/** What the log shows: messages, and each run of back-to-back tool calls as one block (keyed by its first step). */
type Row = { kind: 'user' | 'agent'; text: string; photo?: string; at: number } | { kind: 'tools'; tools: Tool[]; at: number };

function rows(steps: Step[]): Row[] {
  const out: Row[] = [];
  steps.forEach((st, i) => {
    const last = out[out.length - 1];
    if (st.kind !== 'tool') out.push({ kind: st.kind, text: st.text, photo: st.photo, at: i });
    else if (last?.kind === 'tools') last.tools.push(st);
    else out.push({ kind: 'tools', tools: [st], at: i });
  });
  return out;
}

const argText = (args: Record<string, unknown>) =>
  Object.values(args).map(v => (Array.isArray(v) ? v.join(', ') : typeof v === 'object' && v ? JSON.stringify(v) : String(v))).join(', ');

type Props = {
  /** The live project, summarised for the model (lib/agent.ts agentContext). */
  context: () => string;
  /** Runs one tool on the project; resolves to what happened (sent back to the model). */
  runTool: (name: string, args: Record<string, unknown>, extra?: { photo?: string }) => Promise<{ ok: boolean; note: string; data?: unknown }>;
  onUndo: () => void;
  onClose: () => void;
};

const MAX_ROUNDS = 6;
type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null };

/**
 * Vastu AI: a chat that works on the project. The model plans and calls tools (move rooms, stones, front design,
 * road, plot, furnishing, estimates…); each tool runs here on the live project and shows as a card; the loop goes on
 * until the model answers. Voice input in Hindi / Hinglish / English.
 */
export function VastuAgent({ context, runTool, onUndo, onClose }: Props) {
  const { t } = useT();
  const [steps, setSteps] = useState<Step[]>([]);
  const [history, setHistory] = useState<VastuAgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<SpeechRec | null>(null);
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    end.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'end' });
  }, [steps, busy]);
  const toggle = (at: number) => setOpen(o => { const n = new Set(o); if (n.has(at)) n.delete(at); else n.add(at); return n; });

  // A photo to send with the next message (JPEG data URL), and the last one sent (its base64, for tools that use it).
  const [photo, setPhoto] = useState<string | null>(null);
  const lastPhoto = useRef<string | null>(null);
  const attach = async (f: File | null) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    try { setPhoto(await thumbnailOf(url, 1600)); } finally { URL.revokeObjectURL(url); }
  };

  const send = async (text: string) => {
    const pic = photo;
    const said = text.trim() || (pic ? t('webVastu.ag.photoDefault') : '');
    if (!said || busy) return;
    setInput('');
    setPhoto(null);
    setBusy(true);
    setSteps(s => [...s, { kind: 'user', text: said, ...(pic ? { photo: pic } : {}) }]);
    let msgs: VastuAgentMessage[] = history;
    try {
      // The model reads the photo once; the agent gets what it shows as text, and tools get the photo itself.
      let content = said;
      if (pic) {
        setReading(true);
        const read = await VastuService.agentPhoto(base64Of(pic)).finally(() => setReading(false));
        content = `${said}\n\n${read.note}`;
        lastPhoto.current = base64Of(pic);
      }
      msgs = [...history, { role: 'user', content }];
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const res = await VastuService.agent(msgs, context());
        if (!res.toolCalls.length) {
          msgs = [...msgs, { role: 'assistant', content: res.text }];
          setSteps(s => [...s, { kind: 'agent', text: res.text || t('webVastu.ag.done') }]);
          break;
        }
        msgs = [...msgs, { role: 'assistant', content: res.text || null, tool_calls: res.toolCalls }];
        if (res.text) setSteps(s => [...s, { kind: 'agent', text: res.text }]);
        for (const call of res.toolCalls) {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* the model sent no usable arguments */ }
          const name = call.function.name;
          setSteps(s => [...s, { kind: 'tool', name, args, status: 'run', note: '' }]);
          const out = await runTool(name, args, { photo: lastPhoto.current ?? undefined }).catch((e: Error) => ({ ok: false, note: e.message || 'failed', data: undefined }));
          setSteps(s => s.map((st, i) => (i === s.length - 1 && st.kind === 'tool' ? { ...st, status: out.ok ? 'ok' : 'fail', note: out.note } : st)));
          msgs = [...msgs, { role: 'tool', name, tool_call_id: call.id, content: JSON.stringify({ ok: out.ok, note: out.note, data: out.data }).slice(0, 5000) }];
        }
        if (round === MAX_ROUNDS - 1) setSteps(s => [...s, { kind: 'agent', text: t('webVastu.ag.tooLong') }]);
      }
    } catch (e) {
      setSteps(s => [...s, { kind: 'agent', text: (e as Error).message || t('webVastu.ag.failed') }]);
    } finally {
      setHistory(msgs);
      setBusy(false);
    }
  };

  const listen = () => {
    const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Rec = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Rec) return;
    if (listening) { rec.current?.stop(); return; }
    const r = new Rec();
    r.lang = 'hi-IN'; r.interimResults = false; r.continuous = false;
    r.onresult = e => { const said = Array.from(e.results).map(x => x[0].transcript).join(' '); setInput(said); void send(said); };
    r.onend = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };

  const ideas = ['ag.idea_score', 'ag.idea_kitchen', 'ag.idea_marble', 'ag.idea_villa', 'ag.idea_cost', 'ag.idea_furnish'];
  const toolName = (n: string) => t(`webVastu.ag.tool_${n}` as never);
  return (
    <section className="vastu-agent vs-chat" aria-label={t('webVastu.ag.title')} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <header className="vs-chat-head">
        <span className="vs-chat-avatar"><IconSparkles size={18} /></span>
        <div style={{ minWidth: 0 }}>
          <div className="vs-chat-title">{t('webVastu.ag.title')}</div>
          <div className="vs-chat-sub">{t('webVastu.ag.sub')}</div>
        </div>
        <div className="vs-chat-head-actions">
          <Tooltip label={t('webVastu.ag.undo')}>
            <ActionIcon variant="subtle" color="gray" size="lg" onClick={onUndo} aria-label={t('webVastu.ag.undo')}><IconArrowBackUp size={18} /></ActionIcon>
          </Tooltip>
          <CloseButton size="lg" onClick={onClose} aria-label={t('webVastu.ag.close')} />
        </div>
      </header>

      <div className="vs-chat-log" role="log" aria-live="polite">
        {!steps.length && (
          <>
            <p className="vs-chat-hello">{t('webVastu.ag.hello')}</p>
            <div className="vs-chips">
              {ideas.map(k => <button key={k} type="button" className="vs-chip" onClick={() => void send(t(`webVastu.${k}` as never))}>{t(`webVastu.${k}` as never)}</button>)}
            </div>
          </>
        )}
        {rows(steps).map(row => {
          if (row.kind !== 'tools') return (
            <div key={row.at} className={`vs-bubble is-${row.kind}`}>
              {row.photo && <img className="vs-bubble-photo" src={row.photo} alt={t('webVastu.ag.photoAlt')} />}
              {row.text}
            </div>
          );
          const running = row.tools.find(x => x.status === 'run');
          const failed = row.tools.filter(x => x.status === 'fail').length;
          const shown = open.has(row.at);
          const listId = `vs-steps-${row.at}`;
          return (
            <div key={row.at} className="vs-steps">
              <button type="button" className="vs-steps-head" aria-expanded={shown} aria-controls={listId} onClick={() => toggle(row.at)}>
                {running ? <Loader size={14} /> : failed ? <IconX size={16} className="vs-step-icon is-fail" /> : <IconCheck size={16} className="vs-step-icon is-ok" />}
                <span className="vs-steps-sum">
                  {running
                    ? <><b>{toolName(running.name)}</b> {argText(running.args)}</>
                    : <><b>{t('webVastu.ag.stepsDone', { n: row.tools.length })}</b>{failed > 0 && ` ${t('webVastu.ag.stepsFailed', { n: failed })}`}</>}
                </span>
                <IconChevronDown size={16} aria-hidden />
              </button>
              {shown && (
                <ol className="vs-steps-list" id={listId}>
                  {row.tools.map((st, i) => (
                    <li key={i} className="vs-step">
                      <span className={`vs-step-icon is-${st.status}`}>{st.status === 'run' ? <Loader size={12} /> : st.status === 'ok' ? <IconCheck size={14} /> : <IconX size={14} />}</span>
                      <div style={{ minWidth: 0 }}>
                        <div className="vs-step-name">{toolName(st.name)}</div>
                        {Object.keys(st.args).length > 0 && <div className="vs-step-args">{argText(st.args)}</div>}
                        {st.note && <div className={`vs-step-note${st.status === 'fail' ? ' is-fail' : ''}`}>{st.note}</div>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          );
        })}
        {busy && <div className="vs-typing"><Loader size="xs" type="dots" />{reading ? t('webVastu.ag.photoReading') : t('webVastu.ag.working')}</div>}
        <div ref={end} />
      </div>

      <div className="vs-chat-compose">
        {photo && (
          <div className="vs-chat-attach">
            <img src={photo} alt={t('webVastu.ag.photoAlt')} />
            <CloseButton size="sm" onClick={() => setPhoto(null)} aria-label={t('webVastu.ag.photoRemove')} />
          </div>
        )}
        <div className="vs-chat-box">
          <FileButton onChange={f => void attach(f)} accept="image/*">
            {props => (
              <Tooltip label={t('webVastu.ag.attach')}>
                <ActionIcon {...props} size={36} radius="xl" variant="subtle" color="gray" disabled={busy} aria-label={t('webVastu.ag.attach')}><IconPhotoPlus size={18} /></ActionIcon>
              </Tooltip>
            )}
          </FileButton>
          <Textarea size="sm" autosize minRows={1} maxRows={5} value={input} placeholder={t('webVastu.ag.placeholder')} disabled={busy}
            aria-label={t('webVastu.ag.placeholder')}
            onChange={e => setInput(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); } }}
            onPaste={e => { const f = Array.from(e.clipboardData.files).find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); void attach(f); } }} />
          <Tooltip label={t('webVastu.ag.voice')}>
            <ActionIcon size={36} radius="xl" variant={listening ? 'filled' : 'subtle'} color={listening ? 'red' : 'gray'} onClick={listen} aria-label={t('webVastu.ag.voice')} aria-pressed={listening}>
              {listening ? <IconPlayerStopFilled size={16} /> : <IconMicrophone size={18} />}
            </ActionIcon>
          </Tooltip>
          <ActionIcon size={36} radius="xl" onClick={() => void send(input)} loading={busy} disabled={!input.trim() && !photo} aria-label={t('webVastu.ag.send')}><IconSend size={16} /></ActionIcon>
        </div>
      </div>
    </section>
  );
}
