'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  FileButton,
  Group,
  Image,
  Modal,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconCheck, IconPhoto, IconUpload } from '@tabler/icons-react';
import './signup-brief.css';
import { OnboardingService } from '@/services/onboarding.service';
import { OrganizationsService } from '@/services/organizations.service';
import { useAuthStore } from '@/store/auth.store';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { appText, useT, type AppKey } from '@/i18n/app';
import { LanguageSwitch } from '@/components/task-engine/LanguageSwitch';
import { ConnectWhatsAppModal } from '@/components/whatsapp/ConnectWhatsAppModal';
import api from '@/utils/api';
import { productFileError, uploadProductFiles } from '@/utils/product-media';
import {
  BRIEF_INDUSTRIES,
  COMMON_QUESTIONS as C,
  EXAMPLES,
  INDUSTRY_ICON,
  INDUSTRY_LABEL,
  INDUSTRY_QUESTIONS,
  LEAD_QUALIFY,
  OBJECTIONS,
  PROBLEMS,
  UI,
  type BriefIndustry,
  type BriefQuestion,
} from './signup-brief-questions';
import {
  FEATURES,
  FEATURES_QUESTION,
  FEATURE_UI,
  DEFAULT_FEATURES,
  featureQuestions,
  type FeatureId,
} from './signup-brief-features';
import type { SignupBriefResult, SignupFeaturesPayload } from '@/services/onboarding.service';

const MAX_LOGO_BYTES = 10 * 1024 * 1024;
/** Options shown before "More options": the rest open on tap (a selected one always shows). */
const SHOWN_OPTIONS = 6;
const STORE_PREFIX = 'ventaiq.signupBrief.v1.';
/** Keys of the screens after the questions (products, sample chat). */
const K = {
  later: 'webSignupBrief.ui.later',
  prodTitle: 'webSignupBrief.ui.prodTitle',
  prodHint: 'webSignupBrief.ui.prodHint',
  prodName: 'webSignupBrief.ui.prodName',
  prodPrice: 'webSignupBrief.ui.prodPrice',
  prodPhotos: 'webSignupBrief.ui.prodPhotos',
  prodPhotosPicked: 'webSignupBrief.ui.prodPhotosPicked',
  prodAdd: 'webSignupBrief.ui.prodAdd',
  prodAdded: 'webSignupBrief.ui.prodAdded',
  prodLater: 'webSignupBrief.ui.prodLater',
  prodNeedName: 'webSignupBrief.ui.prodNeedName',
  prodFailed: 'webSignupBrief.ui.prodFailed',
  skipStep: 'webSignupBrief.ui.skipStep',
  chatTitle: 'webSignupBrief.ui.chatTitle',
  chatHint: 'webSignupBrief.ui.chatHint',
  chatCustomer: 'webSignupBrief.ui.chatCustomer',
  chatHello: 'webSignupBrief.ui.chatHello',
  chatProducts: 'webSignupBrief.ui.chatProducts',
  chatAbout: 'webSignupBrief.ui.chatAbout',
  chatPrice: 'webSignupBrief.ui.chatPrice',
  chatHours: 'webSignupBrief.ui.chatHours',
  chatAsk: 'webSignupBrief.ui.chatAsk',
  chatNote: 'webSignupBrief.ui.chatNote',
  connectWa: 'webSignupBrief.ui.connectWa',
  toDashboard: 'webSignupBrief.ui.toDashboard',
} as const satisfies Record<string, AppKey>;

type Choice = { sel: number[]; other: string };
type Answer = string | Choice;
type Draft = {
  basics: { name: string; companyName: string; website: string };
  answers: Record<string, Answer>;
  /** -1 = the first details screen, 0..n-1 = a question, n = the review. */
  idx: number;
};

const isChoiceKind = (q: BriefQuestion) =>
  q.kind === 'single' || q.kind === 'multi' || q.kind === 'industry' || q.kind === 'features';
/** Several may be ticked (tiles of the features screen too). */
const isMultiKind = (q: BriefQuestion) => q.kind === 'multi' || q.kind === 'features';
const asChoice = (v: Answer | undefined): Choice =>
  v && typeof v === 'object' ? { sel: Array.isArray(v.sel) ? v.sel : [], other: String(v.other ?? '') } : { sel: [], other: '' };
const asText = (v: Answer | undefined): string => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.other : '');

function optionsOf(q: BriefQuestion): AppKey[] {
  if (q.kind === 'features') return FEATURES.map((f) => f.title);
  return q.kind === 'industry' ? BRIEF_INDUSTRIES.map((i) => INDUSTRY_LABEL[i]) : q.opts || [];
}

function filled(q: BriefQuestion, v: Answer | undefined): boolean {
  if (!isChoiceKind(q)) return asText(v).trim().length > 0;
  const c = asChoice(v);
  return c.sel.length > 0 || c.other.trim().length > 0;
}

/** The answer as text in `lang` (English for the backend, the reader's language on the review). */
function answerText(q: BriefQuestion, v: Answer | undefined, label: (key: AppKey) => string): string {
  if (!isChoiceKind(q)) return asText(v).trim();
  const c = asChoice(v);
  const opts = optionsOf(q);
  const parts = c.sel.filter((i) => opts[i]).map((i) => label(opts[i]));
  if (c.other.trim()) parts.push(c.other.trim());
  return parts.join(q.ordered ? ' → ' : ', ');
}

/** The browser's time zone ("Asia/Kolkata"), if it can tell. */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** The picked features (the two defaults until the screen is answered). */
function chosenFeatures(v: Answer | undefined): FeatureId[] {
  const sel = v === undefined ? DEFAULT_FEATURES : asChoice(v).sel;
  return sel.filter((i) => FEATURES[i]).map((i) => FEATURES[i].id);
}

/** English labels of a choice, in tap order; typed extra items (comma separated) at the end. */
function englishList(q: BriefQuestion, v: Answer | undefined, english: (key: AppKey) => string): string[] {
  const c = asChoice(v);
  const opts = optionsOf(q);
  const extra = q.ordered ? c.other.split(/[,\n]+/) : [c.other];
  return [...c.sel.filter((i) => opts[i]).map((i) => english(opts[i])), ...extra.map((x) => x.trim()).filter(Boolean)];
}

/** The code of a single choice (vals), else undefined. */
function codeOf(q: BriefQuestion | undefined, v: Answer | undefined): string | undefined {
  if (!q?.vals) return undefined;
  const i = asChoice(v).sel[0];
  return typeof i === 'number' ? q.vals[i] : undefined;
}

/** The `features` body of the save (schema in the onb-p1 note). */
export function featuresPayload(
  questions: BriefQuestion[],
  answers: Record<string, Answer>,
  english: (key: AppKey) => string,
): SignupFeaturesPayload {
  const chosen = chosenFeatures(answers.features);
  const byId = (id: string) => questions.find((x) => x.id === id);
  const list = (id: string) => {
    const q = byId(id);
    return q ? englishList(q, answers[id], english) : [];
  };
  const code = (id: string) => codeOf(byId(id), answers[id]);
  const other = (id: string) => asChoice(answers[id]).other.trim();
  const out: SignupFeaturesPayload = { chosen };
  if (chosen.includes('leads')) {
    // Typed extra stages go before the closing "Lost".
    const stages = list('f.leads.stages');
    const lostAt = stages.findIndex((s) => /\blost\b/i.test(s));
    const extra = other('f.leads.stages') ? other('f.leads.stages').split(/[,\n]+/).map((x) => x.trim()).filter(Boolean) : [];
    const ordered = lostAt >= 0 && extra.length ? [...stages.filter((s) => !extra.includes(s) && !/\blost\b/i.test(s)), ...extra, ...stages.filter((s) => /\blost\b/i.test(s))] : stages;
    out.leads = {
      sources: list('f.leads.sources'),
      stages: ordered,
      gap: code('f.leads.gap'),
      handlers: code('f.leads.handlers'),
      handlerNames: other('f.leads.handlers').split(/[,\n/]+/).map((x) => x.trim()).filter(Boolean),
      lost: code('f.leads.lost'),
    };
  }
  if (chosen.includes('quotes')) {
    out.quotes = {
      catalog: code('f.quotes.catalog'),
      gst: code('f.quotes.gst'),
      gstin: other('f.quotes.gst') || undefined,
      quoteBy: code('f.quotes.quoteBy'),
    };
  }
  if (chosen.includes('work')) {
    out.work = {
      steps: list('f.work.steps'),
      stuck: list('f.work.stuck'),
      updaters: list('f.work.updaters'),
      now: list('f.work.now').join(', ') || undefined,
      reports: list('f.work.reports'),
      reportTime: code('f.work.reportTime'),
    };
  }
  return out;
}

/**
 * "Leadhood - Your Business": the first thing a new sign-up sees. Simple questions, one per screen, with
 * options and examples for their type of business, in their language. The AI salesperson learns the business
 * from the answers (organizations.settings.signupBrief → business profile + AI instructions). No close
 * button: it goes away once submitted (needsBusinessBrief in the onboarding summary).
 */
export function SignupBriefModal({ opened }: { opened: boolean }) {
  const { t } = useT();
  const english = useCallback((key: AppKey) => appText('english', key), []);
  const refreshProfile = useAuthStore((s) => s.refreshProfile);
  const userProfile = useAuthStore((s) => s.userProfile);
  const isMobile = useMediaQuery('(max-width: 48em)');
  const storeKey = `${STORE_PREFIX}${userProfile?.organizationId || 'org'}`;

  const [draft, setDraft] = useState<Draft>(() => ({
    basics: { name: '', companyName: '', website: '' },
    answers: {},
    idx: -1,
  }));
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [moreOpen, setMoreOpen] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  /** What the save did with the features: the work flow waits for the owner's yes on the work screen. */
  const [result, setResult] = useState<SignupBriefResult['features'] | null>(null);
  const [workState, setWorkState] = useState<'idle' | 'saving' | 'done' | 'later'>('idle');
  const [examplesOpen, setExamplesOpen] = useState<Record<string, boolean>>({});
  /**
   * form = the questions; work = the work-flow preview (only when the features made one); then the
   * optional products screen and the sample WhatsApp chat.
   */
  const [stage, setStage] = useState<'form' | 'work' | 'products' | 'chat'>('form');
  const done = stage !== 'form';
  const [prodName, setProdName] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodFiles, setProdFiles] = useState<File[]>([]);
  const [prodSaving, setProdSaving] = useState(false);
  const [added, setAdded] = useState<{ name: string; price: string }[]>([]);
  const [waOpen, setWaOpen] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUrl, setLogoUrl] = useState('');
  /** A single choice was tapped on this question: move on after a short pause (unless they moved first). */
  const [advanceFrom, setAdvanceFrom] = useState<number | null>(null);

  // Load the saved draft (a reload never loses answers); fill name and business name from sign-up.
  useEffect(() => {
    if (!opened || loaded) return;
    let saved: Draft | null = null;
    try {
      const raw = window.localStorage.getItem(storeKey);
      if (raw) saved = JSON.parse(raw) as Draft;
    } catch {
      saved = null;
    }
    setDraft((d) => ({
      basics: {
        name: saved?.basics?.name || userProfile?.name || d.basics.name,
        companyName: saved?.basics?.companyName || userProfile?.organizationName || d.basics.companyName,
        website: saved?.basics?.website || d.basics.website,
      },
      answers: saved?.answers && typeof saved.answers === 'object' ? saved.answers : {},
      idx: typeof saved?.idx === 'number' ? saved.idx : -1,
    }));
    setLoaded(true);
  }, [opened, loaded, storeKey, userProfile?.name, userProfile?.organizationName]);

  useEffect(() => {
    if (!loaded || done) return;
    try {
      window.localStorage.setItem(storeKey, JSON.stringify(draft));
    } catch {
      // private mode: the answers just live in this tab
    }
  }, [draft, loaded, done, storeKey]);


  const industry: BriefIndustry | null = useMemo(() => {
    const c = asChoice(draft.answers.industry);
    const i = c.sel[0];
    if (typeof i === 'number' && BRIEF_INDUSTRIES[i]) return BRIEF_INDUSTRIES[i];
    return c.other.trim() ? 'other' : null;
  }, [draft.answers.industry]);

  const features = draft.answers.features;
  // The question list follows the type of business picked first.
  const questions: BriefQuestion[] = useMemo(() => {
    const ind: BriefIndustry = industry || 'other';
    return [
      C.industry,
      C.city,
      { ...C.about, p: EXAMPLES[ind].about },
      C.usp,
      ...(industry ? INDUSTRY_QUESTIONS[industry] : []),
      C.customers,
      C.pricePolicy,
      C.payment,
      { ...C.faq, p: EXAMPLES[ind].faq },
      C.objections.quick ? { ...C.objections, quick: { ...C.objections.quick, items: [...OBJECTIONS.base, ...OBJECTIONS[ind]] } } : C.objections,
      C.leadBasic,
      { ...C.leadQualify, opts: LEAD_QUALIFY[ind] },
      C.hotLead,
      C.hours,
      { ...C.problem, opts: [...PROBLEMS[ind], ...PROBLEMS.base] },
      // "What should Leadhood do for you?", then only the setup questions of the ticked features.
      FEATURES_QUESTION,
      ...featureQuestions(chosenFeatures(features), ind),
    ];
  }, [industry, features]);

  const total = questions.length;
  const idx = Math.min(draft.idx, total);
  const q = idx >= 0 && idx < total ? questions[idx] : null;

  // Each new step starts at the top with focus on its question, so keyboard and screen-reader users
  // land on it and the Next/Back buttons (sticky at the bottom) are never left scrolled away.
  const mainRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!opened) return;
    const main = mainRef.current;
    if (!main) return;
    const scroller = main.closest('.sb-content');
    if (scroller) scroller.scrollTop = 0;
    const heading = main.querySelector<HTMLElement>('.sb-q');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }, [opened, idx, stage]);

  // Options ticked by default (lead details, when to hand over) count as the answer until changed.
  useEffect(() => {
    if (!q?.def || draft.answers[q.id] !== undefined) return;
    setDraft((d) => ({ ...d, answers: { ...d.answers, [q.id]: { sel: q.def!.slice(), other: '' } } }));
  }, [q, draft.answers]);

  const setAnswer = (id: string, value: Answer) => setDraft((d) => ({ ...d, answers: { ...d.answers, [id]: value } }));
  useEffect(() => {
    if (advanceFrom === null) return;
    const timer = setTimeout(() => {
      setDraft((d) => (d.idx === advanceFrom ? { ...d, idx: Math.min(advanceFrom + 1, total) } : d));
      setAdvanceFrom(null);
    }, 220);
    return () => clearTimeout(timer);
  }, [advanceFrom, total]);

  const goTo = (next: number) => {
    setAdvanceFrom(null);
    setError('');
    setDraft((d) => ({ ...d, idx: Math.max(-1, Math.min(next, total)) }));
  };

  const next = () => {
    if (idx === -1) {
      const { name, companyName } = draft.basics;
      if (!name.trim() || companyName.trim().length < 2) {
        setError(t('webOnboarding.brief.required'));
        return;
      }
      goTo(0);
      return;
    }
    if (q?.required && !filled(q, draft.answers[q.id])) {
      setError(t(UI.required));
      return;
    }
    goTo(idx + 1);
  };

  const pick = (question: BriefQuestion, i: number) => {
    const single = !isMultiKind(question);
    const c = asChoice(draft.answers[question.id]);
    const sel = single ? (c.sel.includes(i) ? [] : [i]) : c.sel.includes(i) ? c.sel.filter((x) => x !== i) : [...c.sel, i];
    if (question.kind === 'industry') {
      // Answers that depend on the type of business start fresh when it changes.
      setDraft((d) => {
        const answers: Record<string, Answer> = {};
        for (const [key, value] of Object.entries(d.answers)) {
          if (key.includes('.') || key === 'leadQualify' || key === 'problem' || key === 'objections') continue;
          answers[key] = value;
        }
        return { ...d, answers: { ...answers, industry: { sel, other: '' } } };
      });
    } else {
      setAnswer(question.id, { sel, other: c.other });
    }
    setError('');
    if (single && sel.length && !question.noAuto) setAdvanceFrom(idx);
  };

  const addQuickLine = (question: BriefQuestion, item: AppKey) => {
    const current = asText(draft.answers[question.id]).replace(/\s*$/, '');
    const line =
      question.quick?.tpl === 'obj'
        ? `${t(UI.custSays)}: "${t(item)}" — ${t(UI.weSay)}: `
        : `${t(UI.qPrefix)}: ${t(item)} — ${t(UI.aPrefix)}: `;
    setAnswer(question.id, current ? `${current}\n${line}` : line);
  };

  const uploadLogo = async (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > MAX_LOGO_BYTES) {
      notifications.show({ color: 'danger', title: t('webOnboarding.brief.logoBad'), message: t('webOnboarding.brief.logoBadMsg') });
      return;
    }
    setLogoUploading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      bytes.forEach((b) => {
        binary += String.fromCharCode(b);
      });
      const res = await OrganizationsService.uploadLogo({
        fileName: file.name,
        mimeType: file.type || 'image/png',
        base64Data: btoa(binary),
      });
      setLogoUrl(res.logoUrl || '');
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('webAi.identity.uploadFailed'), message: err?.message || t('webAi.identity.uploadFailedMsg') });
    } finally {
      setLogoUploading(false);
    }
  };

  /** later = "Finish later": name, business and type of business are enough; the rest becomes open items. */
  const submit = async (later = false) => {
    const missing = questions.findIndex(
      (x, i) => x.required && !filled(x, draft.answers[x.id]) && (!later || x.kind === 'industry' || i < idx),
    );
    if (missing >= 0) {
      goTo(missing);
      setError(t(UI.required));
      return;
    }
    // Left for later: the question on screen and every one after it not answered yet, plus any required one still empty.
    const skipped = later
      ? questions
          .filter((x, i) => !filled(x, draft.answers[x.id]) && (i >= idx || x.required))
          .map((x) => ({ key: x.id, question: english(x.q) }))
      : [];
    const byId = (id: string) => questions.find((x) => x.id === id)!;
    const industryChoice = asChoice(draft.answers.industry);
    const industryText = industryChoice.other.trim() || (industry ? english(INDUSTRY_LABEL[industry]) : '');
    // Feature answers go as `features` (the backend writes their answer lines itself).
    const skip = new Set(['industry', 'about', 'customers', 'problem', 'features']);
    const answers = questions
      .filter((x) => !skip.has(x.id) && !x.feature)
      .map((x) => ({ key: x.id, question: english(x.q), answer: answerText(x, draft.answers[x.id], english) }))
      .filter((a) => a.answer);
    setSaving(true);
    try {
      const res = await OnboardingService.saveSignupBrief({
        name: draft.basics.name.trim(),
        companyName: draft.basics.companyName.trim(),
        website: draft.basics.website.trim() || undefined,
        about: answerText(byId('about'), draft.answers.about, english) || undefined,
        customers: answerText(byId('customers'), draft.answers.customers, english) || undefined,
        problem: answerText(byId('problem'), draft.answers.problem, english) || undefined,
        industry: industryText || undefined,
        answers,
        features: featuresPayload(questions, draft.answers, english),
        ...(skipped.length ? { skipped } : {}),
        timezone: browserTimeZone(),
      });
      setResult(res?.features ?? null);
      try {
        window.localStorage.removeItem(storeKey);
      } catch {
        // nothing saved to clear
      }
      // The work-flow preview (and the marketing note) first, when the features made one.
      setStage(res?.features?.workPreview || chosenFeatures(features).includes('marketing') ? 'work' : 'products');
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('app.notSaved'), message: err?.message || '' });
    } finally {
      setSaving(false);
    }
  };

  /** Optional products screen: one product at a time (name, price, photos) with the normal product upload. */
  const addProduct = async (): Promise<boolean> => {
    const name = prodName.trim();
    if (!name) {
      setError(t(K.prodNeedName));
      return false;
    }
    const bad = prodFiles.map((f) => productFileError(f)).find(Boolean);
    if (bad) {
      setError(bad);
      return false;
    }
    setProdSaving(true);
    setError('');
    try {
      const price = Number(prodPrice.replace(/[^\d.]/g, '')) || 0;
      const created = await api.post<{ id?: string }>('/products', {
        type: 'product',
        name,
        description: '',
        basePrice: price,
        pricingType: 'fixed',
        currency: 'INR',
        images: [],
        metadata: {},
      });
      const id = (created as unknown as { id?: string })?.id;
      if (id && prodFiles.length) await uploadProductFiles(id, prodFiles);
      setAdded((list) => [...list, { name, price: price ? String(price) : '' }]);
      setProdName('');
      setProdPrice('');
      setProdFiles([]);
      return true;
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t(K.prodFailed), message: err?.message || '' });
      return false;
    } finally {
      setProdSaving(false);
    }
  };

  const productsNext = async () => {
    if (prodName.trim() && !(await addProduct())) return;
    setError('');
    setStage('chat');
  };

  /** The sample reply: their own answers, in the reader's language where they picked options. */
  const sampleReply = (): string[] => {
    const lines = [t(K.chatHello, { company: draft.basics.companyName.trim() || '…' })];
    if (added.length) {
      lines.push(t(K.chatProducts, { list: added.slice(0, 3).map((p) => (p.price ? `${p.name} – ₹${p.price}` : p.name)).join(', ') }));
    } else {
      const about = answerText(C.about, draft.answers.about, t);
      if (about) lines.push(t(K.chatAbout, { about: about.length > 140 ? `${about.slice(0, 140)}…` : about }));
    }
    const price = answerText(C.pricePolicy, draft.answers.pricePolicy, t);
    if (price) lines.push(t(K.chatPrice, { price }));
    const hours = answerText(C.hours, draft.answers.hours, t);
    if (hours) lines.push(t(K.chatHours, { hours }));
    const basic = asChoice(draft.answers.leadBasic);
    const first = basic.sel.map((i) => C.leadBasic.opts?.[i]).find(Boolean);
    if (first) lines.push(t(K.chatAsk, { detail: t(first) }));
    return lines;
  };

  // ---------- pieces ----------
  const writeBox = (question: BriefQuestion, value: string, onChange: (v: string) => void, label: AppKey) => (
    <TextInput
      className="sb-write"
      label={`✍️ ${t(label)}`}
      placeholder={question.p ? t(question.p) : undefined}
      value={value}
      size="md"
      onChange={(e) => onChange(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          next();
        }
      }}
    />
  );

  const choiceButtons = (question: BriefQuestion) => {
    const c = asChoice(draft.answers[question.id]);
    const opts = optionsOf(question);
    const multi = question.kind === 'multi';
    const showAll = moreOpen[question.id] || opts.length <= SHOWN_OPTIONS + 1;
    const visible = opts.map((key, i) => ({ key, i })).filter(({ i }) => showAll || i < SHOWN_OPTIONS || c.sel.includes(i));
    return (
      <div>
        <p className="sb-pick">{question.ordered ? `🔢 ${t(FEATURE_UI.pickOrder)}` : multi ? `☑ ${t(UI.pickMany)}` : `◉ ${t(UI.pickOne)}`}</p>
        <div className="sb-chips">
          {visible.map(({ key, i }) => {
            const on = c.sel.includes(i);
            return (
              <button
                key={key}
                type="button"
                className={`sb-chip${multi ? ' is-multi' : ''}${on ? ' is-on' : ''}`}
                aria-pressed={on}
                onClick={() => pick(question, i)}
              >
                {question.ordered && on ? (
                  <span className="sb-ord" aria-hidden>
                    {c.sel.indexOf(i) + 1}
                  </span>
                ) : multi && on ? (
                  '✓ '
                ) : (
                  ''
                )}
                {t(key)}
              </button>
            );
          })}
          {!showAll && (
            <button type="button" className="sb-chip is-more" onClick={() => setMoreOpen((m) => ({ ...m, [question.id]: true }))}>
              + {t(UI.more, { n: opts.length - SHOWN_OPTIONS })}
            </button>
          )}
        </div>
        {writeBox(question, c.other, (other) => setAnswer(question.id, { sel: asChoice(draft.answers[question.id]).sel, other }), question.write || UI.orWrite)}
      </div>
    );
  };

  const industryTiles = (question: BriefQuestion) => {
    const c = asChoice(draft.answers.industry);
    return (
      <div>
        <p className="sb-pick">◉ {t(UI.pickOne)}</p>
        <div className="sb-tiles">
          {BRIEF_INDUSTRIES.map((id, i) => {
            const on = c.sel.includes(i);
            return (
              <button key={id} type="button" className={`sb-tile${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => pick(question, i)}>
                <span className="sb-tile-icon" aria-hidden>
                  {INDUSTRY_ICON[id]}
                </span>
                <span>{t(INDUSTRY_LABEL[id])}</span>
              </button>
            );
          })}
        </div>
        {writeBox(
          question,
          c.other,
          // Writing a type of business that is not listed picks "Other".
          (other) =>
            setDraft((d) => ({
              ...d,
              answers: {
                ...d.answers,
                industry: { sel: other.trim() ? [BRIEF_INDUSTRIES.indexOf('other')] : asChoice(d.answers.industry).sel, other },
              },
            })),
          UI.orWrite,
        )}
      </div>
    );
  };

  const featureTiles = (question: BriefQuestion) => {
    const c = asChoice(draft.answers[question.id]);
    return (
      <div>
        <p className="sb-pick">☑ {t(UI.pickMany)}</p>
        <div className="sb-feats" data-testid="signup-features">
          {FEATURES.map((f, i) => {
            const on = c.sel.includes(i);
            const open = !!examplesOpen[f.id];
            return (
              <div key={f.id} className={`sb-feat${on ? ' is-on' : ''}`}>
                <button
                  type="button"
                  className="sb-feat-main"
                  aria-pressed={on}
                  data-testid={`signup-feature-${f.id}`}
                  onClick={() => pick(question, i)}
                >
                  <span className="sb-feat-box" aria-hidden>
                    {on ? '✓' : ''}
                  </span>
                  <span className="sb-feat-icon" aria-hidden>
                    {f.icon}
                  </span>
                  <span className="sb-feat-text">
                    <b>{t(f.title)}</b>
                    <small>{t(f.desc)}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="sb-feat-ex"
                  aria-expanded={open}
                  aria-controls={`sb-ex-${f.id}`}
                  data-testid={`signup-feature-examples-${f.id}`}
                  onClick={() => setExamplesOpen((m) => ({ ...m, [f.id]: !open }))}
                >
                  {t(open ? FEATURE_UI.hideExamples : FEATURE_UI.examples)} {open ? '▴' : '▾'}
                </button>
                {open && (
                  <ul className="sb-feat-list" id={`sb-ex-${f.id}`}>
                    {f.examples.map((x) => (
                      <li key={x}>{t(x)}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const confirmWork = async () => {
    setWorkState('saving');
    try {
      await OnboardingService.applySignupWorkFlow();
      setWorkState('done');
    } catch (err: any) {
      setWorkState('idle');
      notifications.show({ color: 'danger', title: t('app.notSaved'), message: err?.message || '' });
    }
  };

  const textField = (question: BriefQuestion) => {
    const value = asText(draft.answers[question.id]);
    return (
      <div>
        {question.quick && (
          <>
            <p className="sb-pick">{t(question.quick.label)}</p>
            <div className="sb-chips" style={{ marginBottom: 12 }}>
              {question.quick.items.map((item) => (
                <button key={item} type="button" className="sb-chip is-quick" onClick={() => addQuickLine(question, item)}>
                  + {t(item)}
                </button>
              ))}
            </div>
          </>
        )}
        {question.kind === 'text' ? (
          <TextInput
            data-autofocus
            size="md"
            value={value}
            placeholder={question.p ? t(question.p) : undefined}
            onChange={(e) => setAnswer(question.id, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                next();
              }
            }}
          />
        ) : (
          <Textarea
            data-autofocus
            size="md"
            autosize
            minRows={4}
            maxRows={10}
            value={value}
            placeholder={question.p ? t(question.p) : undefined}
            onChange={(e) => setAnswer(question.id, e.currentTarget.value)}
          />
        )}
      </div>
    );
  };

  const preview = resolvePublicMediaUrl(logoUrl || undefined);

  const workPending = Boolean(result?.workPreview) && workState !== 'done' && workState !== 'later';
  let body: React.ReactNode;
  if (stage === 'work') {
    body = (
      <div className="sb-done">
        <div className="sb-done-icon">
          <IconCheck size={34} />
        </div>
        <h3 className="sb-q">{t(UI.doneTitle)}</h3>
        <p className="sb-hint" style={{ textAlign: 'left' }}>
          {t(UI.doneText)}
        </p>
        {chosenFeatures(features).includes('marketing') && <p className="sb-hint" style={{ textAlign: 'left' }}>{t(FEATURE_UI.marketingNote)}</p>}
        {result?.workPreview && (
          <div className="sb-work" data-testid="signup-work-preview">
            <h4 className="sb-work-title">{t(FEATURE_UI.workTitle)}</h4>
            {workState === 'done' ? (
              <p className="sb-work-ok" role="status">✓ {t(FEATURE_UI.workDone)}</p>
            ) : workState === 'later' ? (
              <p className="sb-note">{t(FEATURE_UI.workLaterNote)}</p>
            ) : (
              <>
                <p className="sb-note">{t(FEATURE_UI.workText)}</p>
                <ol className="sb-work-steps">
                  {(result.workPreview.forms || []).map((f) => (
                    <li key={f.name}>{f.name}</li>
                  ))}
                </ol>
              </>
            )}
          </div>
        )}
        {/* Pinned to the bottom like the question bar, so the choice is never below the fold. */}
        <div className="sb-nav sb-done-nav">
          {workPending ? (
            <Group gap="xs">
              <Button variant="subtle" color="gray" radius="md" onClick={() => setWorkState('later')} data-testid="signup-work-later">
                {t(FEATURE_UI.workLater)}
              </Button>
              <Button radius="md" loading={workState === 'saving'} onClick={() => void confirmWork()} data-testid="signup-work-yes">
                {t(FEATURE_UI.workYes)}
              </Button>
            </Group>
          ) : (
            <span />
          )}
          <Button size="md" radius="md" variant={workPending ? 'light' : 'filled'} onClick={() => setStage('products')}>
            {t(UI.continue)} →
          </Button>
        </div>
      </div>
    );
  } else if (stage === 'products') {
    body = (
      <Stack gap="md">
        <div>
          <h3 className="sb-q">{t(K.prodTitle)}</h3>
          <p className="sb-hint">{t(K.prodHint)}</p>
        </div>
        {added.length > 0 && (
          <div className="sb-added">
            {added.map((p, i) => (
              <div key={`${p.name}-${i}`}>
                ✓ {p.name}
                {p.price ? ` – ₹${p.price}` : ''}
              </div>
            ))}
            <Text size="xs" c="dimmed">
              {t(K.prodAdded, { n: added.length })}
            </Text>
          </div>
        )}
        <TextInput size="md" label={t(K.prodName)} value={prodName} onChange={(e) => setProdName(e.currentTarget.value)} />
        <TextInput size="md" label={t(K.prodPrice)} inputMode="decimal" value={prodPrice} onChange={(e) => setProdPrice(e.currentTarget.value)} />
        <Group gap="sm">
          <FileButton multiple onChange={(files) => setProdFiles(files || [])} accept="image/png,image/jpeg,image/webp">
            {(props) => (
              <Button {...props} variant="light" leftSection={<IconPhoto size={16} />}>
                {t(K.prodPhotos)}
              </Button>
            )}
          </FileButton>
          {prodFiles.length > 0 && (
            <Text size="sm" c="dimmed">
              {t(K.prodPhotosPicked, { n: prodFiles.length })}
            </Text>
          )}
        </Group>
        <Button variant="outline" w="fit-content" loading={prodSaving} onClick={() => void addProduct()}>
          + {t(K.prodAdd)}
        </Button>
        <p className="sb-note">💡 {t(K.prodLater)}</p>
      </Stack>
    );
  } else if (stage === 'chat') {
    body = (
      <Stack gap="md">
        <div>
          <h3 className="sb-q">{t(K.chatTitle)}</h3>
          <p className="sb-hint">{t(K.chatHint)}</p>
        </div>
        <div className="sb-chat" aria-label={t(K.chatTitle)}>
          <div className="sb-bubble is-in">{t(K.chatCustomer)}</div>
          <div className="sb-bubble is-out">
            {sampleReply().map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        </div>
        <p className="sb-note">💡 {t(K.chatNote)}</p>
        <Group gap="sm">
          <Button size="md" radius="md" color="success" leftSection={<IconBrandWhatsapp size={18} />} onClick={() => setWaOpen(true)}>
            {t(K.connectWa)}
          </Button>
          <Button size="md" radius="md" variant="subtle" onClick={() => void refreshProfile()}>
            {t(K.toDashboard)} →
          </Button>
        </Group>
      </Stack>
    );
  } else if (idx === -1) {
    body = (
      <Stack gap="md">
        <div>
          <h3 className="sb-q">{t(UI.basicsTitle)}</h3>
          <p className="sb-intro">{t(UI.intro)}</p>
        </div>
        <TextInput
          size="md"
          label={t('webOnboarding.brief.name')}
          withAsterisk
          value={draft.basics.name}
          onChange={(e) => {
            const name = e.currentTarget.value;
            setDraft((d) => ({ ...d, basics: { ...d.basics, name } }));
          }}
        />
        <TextInput
          size="md"
          label={t('webOnboarding.brief.companyName')}
          withAsterisk
          value={draft.basics.companyName}
          onChange={(e) => {
            const companyName = e.currentTarget.value;
            setDraft((d) => ({ ...d, basics: { ...d.basics, companyName } }));
          }}
        />
        <TextInput
          size="md"
          label={t('webOnboarding.brief.website')}
          placeholder="https://"
          value={draft.basics.website}
          onChange={(e) => {
            const website = e.currentTarget.value;
            setDraft((d) => ({ ...d, basics: { ...d.basics, website } }));
          }}
        />
        <Stack gap={6}>
          <Text size="sm" fw={500}>
            {t('webOnboarding.brief.logo')}
          </Text>
          <Group gap="sm" wrap="nowrap">
            {preview && <Image src={preview} alt={t('webAi.identity.companyLogo')} w={56} h={56} fit="contain" radius="sm" />}
            <FileButton onChange={uploadLogo} accept="image/png,image/jpeg,image/webp">
              {(props) => (
                <Button {...props} loading={logoUploading} leftSection={<IconUpload size={16} />} variant="light">
                  {t('webAi.identity.uploadLogo')}
                </Button>
              )}
            </FileButton>
            <Text size="xs" c="dimmed">
              {t('webOnboarding.brief.logoHint')}
            </Text>
          </Group>
        </Stack>
      </Stack>
    );
  } else if (q) {
    body = (
      <div>
        <h3 className="sb-q">
          {t(q.q)}
          {q.required ? <span className="sb-req">*</span> : null}
        </h3>
        {q.h && <p className="sb-hint">{t(q.h)}</p>}
        {q.kind === 'features'
          ? featureTiles(q)
          : q.kind === 'industry'
            ? industryTiles(q)
            : isChoiceKind(q)
              ? choiceButtons(q)
              : textField(q)}
        {!q.required && <p className="sb-note">💡 {t(UI.skipNote)}</p>}
      </div>
    );
  } else {
    let lastSec: AppKey | null = null;
    body = (
      <div>
        <h3 className="sb-q">{t(UI.reviewTitle)}</h3>
        <p className="sb-hint">{t(UI.reviewText)}</p>
        {questions.map((x, i) => {
          const value = answerText(x, draft.answers[x.id], t);
          const header = x.sec !== lastSec ? <div className="sb-review-sec">{t(x.sec)}</div> : null;
          lastSec = x.sec;
          return (
            <div key={x.id}>
              {header}
              <div className="sb-row">
                <div>
                  <div className="sb-row-q">{t(x.q)}</div>
                  <div className={`sb-row-a${value ? '' : ' is-empty'}`}>{value || t(UI.skipped)}</div>
                </div>
                <Button size="compact-sm" variant="subtle" onClick={() => goTo(i)}>
                  {t(UI.edit)}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const progress = done ? 100 : idx < 0 ? 0 : (Math.min(idx, total) / total) * 100;
  const metaLeft = done || idx < 0 ? t(UI.title) : q ? t(q.sec) : `✓ ${t(UI.reviewTitle)}`;

  return (
    <Modal
      opened={opened}
      onClose={() => undefined}
      withCloseButton={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      centered
      fullScreen={Boolean(isMobile)}
      size={680}
      classNames={{ content: 'sb-content', header: 'sb-header', title: 'sb-title', body: 'sb-body' }}
      title={
        // Modal titles are already a heading (h2): styled spans, not another heading.
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <span className="sb-brand">
            <img src="/brand/leadhood-logo.svg" alt="" width={28} height={28} />
            <span>
              Lead<em>hood</em>
            </span>
          </span>
          <span className="sb-lang">
            {t(UI.language)}
            <LanguageSwitch size="xs" w={140} />
          </span>
        </Group>
      }
    >
      <div className="sb-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label={t(UI.title)}>
        <i style={{ width: `${progress}%` }} />
      </div>
      <div className="sb-main" ref={mainRef}>
        {stage === 'form' && (
          <div className="sb-meta">
            <span className="sb-section">{metaLeft}</span>
            {q && <span>{t(UI.step, { n: idx + 1, total })}</span>}
          </div>
        )}
        <Box mih={isMobile ? undefined : 340}>{body}</Box>
        {stage !== 'chat' && <div className="sb-error" role="alert">{error}</div>}
        {stage === 'products' && (
          <div className="sb-nav">
            <span />
            <Group gap="xs">
              <Button variant="subtle" color="gray" radius="md" onClick={() => setStage('chat')} disabled={prodSaving}>
                {t(K.skipStep)}
              </Button>
              <Button size="md" radius="md" loading={prodSaving} onClick={() => void productsNext()}>
                {t(UI.next)} →
              </Button>
            </Group>
          </div>
        )}
        {!done && (
          <div className="sb-nav">
            {idx >= 0 ? (
              <Button variant="subtle" color="gray" radius="md" onClick={() => goTo(idx - 1)}>
                ← {t(UI.back)}
              </Button>
            ) : (
              <span />
            )}
            <Group gap="xs">
              {q && idx >= 1 && industry && (
                <Button variant="subtle" color="gray" radius="md" loading={saving} onClick={() => void submit(true)}>
                  {t(K.later)}
                </Button>
              )}
              {q && !q.required && (
                <Button variant="subtle" color="gray" radius="md" onClick={() => goTo(idx + 1)}>
                  {t(UI.skip)}
                </Button>
              )}
              {idx >= total ? (
                <Button size="md" radius="md" loading={saving} disabled={logoUploading} onClick={() => void submit(false)}>
                  {t(UI.submit)} →
                </Button>
              ) : (
                <Button size="md" radius="md" onClick={next} disabled={idx === -1 && logoUploading}>
                  {t(UI.next)} →
                </Button>
              )}
            </Group>
          </div>
        )}
      </div>
      <ConnectWhatsAppModal opened={waOpen} onClose={() => setWaOpen(false)} />
    </Modal>
  );
}
