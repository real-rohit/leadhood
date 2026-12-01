/**
 * The words the studio agent's API sends (step labels, plan titles, system lines, the default
 * persona) shown in the reader's language from `webStudioAgentApi.*` (contract v1.1 in
 * studio-agent.md). Unknown tools / kinds fall back to the server's English text.
 */
import { APP_MESSAGES, type AppKey, type AppT } from '@/i18n/app';
import type { StudioAgentMessage, StudioAgentPersona, StudioAgentPlan, StudioAgentStep } from './studio-agent.types';

const has = (key: string): key is AppKey => key in APP_MESSAGES;

type Params = Record<string, string | number> | undefined;

/** `params.language` is a code (hi, en, gu…): the reader's name for it. */
function withLanguageName(params: Params, locale: string): Params {
  if (!params || typeof params.language !== 'string') return params;
  let name = params.language;
  try {
    name = new Intl.DisplayNames([locale], { type: 'language' }).of(params.language) ?? params.language;
  } catch {
    /* unknown code: keep it */
  }
  return { ...params, language: name };
}

export function agentStepLabel(t: AppT, locale: string, step: StudioAgentStep): string {
  if (step.status === 'skipped' && !step.label) return t('webStudioAgentApi.step.waiting');
  const params = withLanguageName(step.params, locale);
  const translate = `webStudioAgentApi.step.${step.tool}.translate`;
  if (step.params?.language && has(translate)) return t(translate, params);
  const key = `webStudioAgentApi.step.${step.tool}`;
  return has(key) ? t(key, params) : step.label || t('webStudioAgentApi.step.working');
}

export function agentPlanTitle(t: AppT, locale: string, plan: StudioAgentPlan): string {
  const key = `webStudioAgentApi.plan.${plan.kind}`;
  if (!plan.kind || plan.kind === 'custom' || !has(key)) return plan.summary;
  return t(key, withLanguageName(plan.params, locale));
}

export function agentSystemText(t: AppT, m: StudioAgentMessage): string {
  const key = `webStudioAgentApi.system.${m.kind ?? ''}`;
  return m.kind && has(key) ? t(key, m.params) : m.text;
}

/** The default persona's role / greeting in the reader's language; a customised one as written. */
export function agentPersonaText(t: AppT, p: StudioAgentPersona): { role: string; bio: string; greeting: string } {
  if (!p.isDefault) return { role: p.role, bio: p.bio, greeting: p.greeting };
  return {
    role: t('webStudioAgentApi.persona.role'),
    bio: t('webStudioAgentApi.persona.bio'),
    greeting: t('webStudioAgentApi.persona.greeting', { name: p.name }),
  };
}
