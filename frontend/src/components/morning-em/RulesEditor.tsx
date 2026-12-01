'use client';

import { ActionIcon, Badge, Button, NumberInput, Switch, Text, TextInput, Textarea, Title } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useT, type AppT } from '@/i18n/app';
import css from './MorningEm.module.css';
import {
  EM_STEPS,
  LIMITS,
  SCORE_PARTS,
  type EmRules,
  type RuleKey,
  type RuleSection,
  type RulesDraft,
} from './types';

/** Set when the editors show one member's rules: which rules are the member's own, and how to drop one. */
export interface MemberMode {
  isOwn: (key: RuleKey) => boolean;
  reset: (key: RuleKey) => void;
  busy: boolean;
}

/** A card of the page: heading, one line of help, the fields, and its own save row. */
export function Section({ title, help, aside, footer, children }: {
  title: string;
  help?: string;
  aside?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={css.section}>
      <div className={css.sectionHead}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <Title order={4}>{title}</Title>
          {help ? <Text size="sm" c="dimmed">{help}</Text> : null}
        </div>
        {aside}
      </div>
      {children}
      {footer ? <div className={css.sectionFoot}>{footer}</div> : null}
    </section>
  );
}

/** Save row of a card: says when something is not saved yet. */
export function SaveRow({ dirty, saving, onSave, onDiscard, t }: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  t: AppT;
}) {
  return (
    <>
      {dirty ? <Text size="xs" c="dimmed" style={{ marginRight: 'auto' }}>{t('webMorningEm.unsaved')}</Text> : null}
      {dirty ? <Button variant="subtle" color="gray" size="sm" disabled={saving} onClick={onDiscard}>{t('webMorningEm.discard')}</Button> : null}
      <Button size="sm" disabled={!dirty} loading={saving} onClick={onSave}>{t('webMorningEm.save')}</Button>
    </>
  );
}

function RuleMark({ rule, member, t }: { rule: RuleKey; member?: MemberMode; t: AppT }) {
  if (!member) return null;
  const own = member.isOwn(rule);
  return (
    <div className={css.mark}>
      <Badge size="xs" variant="light" color={own ? 'primary' : 'gray'}>
        {own ? t('webMorningEm.own') : t('webMorningEm.shared')}
      </Badge>
      {own ? (
        <button type="button" className={css.resetLink} disabled={member.busy} onClick={() => member.reset(rule)}>
          {t('webMorningEm.useShared')}
        </button>
      ) : null}
    </div>
  );
}

/** Whole number field that can be cleared while typing; `nullable` = empty means "automatic". */
function IntInput({ value, onChange, min, max, nullable, label, description, placeholder }: {
  value: number | null;
  onChange: (v: number | null) => void;
  min: number;
  max: number;
  nullable?: boolean;
  label?: string;
  description?: string;
  placeholder?: string;
}) {
  const [text, setText] = useState<string | number>(value ?? '');
  useEffect(() => {
    setText((cur) => (cur !== '' && Number(cur) === value ? cur : value ?? ''));
  }, [value]);
  return (
    <NumberInput
      label={label}
      description={description}
      placeholder={placeholder}
      min={min}
      max={max}
      allowDecimal={false}
      allowNegative={false}
      clampBehavior="strict"
      inputMode="numeric"
      value={text}
      onChange={(v) => {
        setText(v);
        if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) onChange(v);
        else if (v === '' && nullable) onChange(null);
      }}
      onBlur={() => setText(value ?? '')}
    />
  );
}

function ListEditor<T extends object>({ title, help, emptyNote, addLabel, rows, max, blank, onChange, fieldsClass, renderRow, mark, t }: {
  title: string;
  help: string;
  emptyNote: string;
  addLabel: string;
  rows: T[];
  max: number;
  blank: T;
  onChange: (rows: T[]) => void;
  fieldsClass?: string;
  renderRow: (row: T, set: (change: Partial<T>) => void) => ReactNode;
  mark?: ReactNode;
  t: AppT;
}) {
  const move = (from: number, to: number) => {
    const next = [...rows];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };
  return (
    <div className={css.listBlock}>
      <div>
        <Text fw={600} size="sm">{title} <Text span size="xs" c="dimmed" fw={400}>{t('webMorningEm.listCount', { n: rows.length, max })}</Text></Text>
        <Text size="xs" c="dimmed">{help}</Text>
      </div>
      {mark}
      {rows.length === 0 ? <Text size="sm" c="dimmed">{emptyNote}</Text> : null}
      {rows.map((row, i) => (
        <div key={i} className={css.row}>
          <div className={`${css.rowFields} ${fieldsClass ?? ''}`}>
            {renderRow(row, (change) => onChange(rows.map((r, k) => (k === i ? { ...r, ...change } : r))))}
          </div>
          <div className={css.rowActions}>
            <ActionIcon variant="subtle" color="gray" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={t('webMorningEm.moveUp')}>
              <IconArrowUp size={16} />
            </ActionIcon>
            <ActionIcon variant="subtle" color="gray" disabled={i === rows.length - 1} onClick={() => move(i, i + 1)} aria-label={t('webMorningEm.moveDown')}>
              <IconArrowDown size={16} />
            </ActionIcon>
            <ActionIcon variant="subtle" color="danger" onClick={() => onChange(rows.filter((_, k) => k !== i))} aria-label={t('app.remove')}>
              <IconTrash size={16} />
            </ActionIcon>
          </div>
        </div>
      ))}
      <div>
        <Button variant="light" size="xs" leftSection={<IconPlus size={14} />} disabled={rows.length >= max} onClick={() => onChange([...rows, { ...blank }])}>
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * The fields of one card of rules. Used twice: for the shared setup, and (with `member`) for one
 * member's own rules, where every rule also says whether it is the member's own or the shared value.
 */
export function RulesEditor({ section, value, onChange, member, defaultCoachRules }: {
  section: RuleSection;
  value: EmRules;
  onChange: (change: RulesDraft) => void;
  member?: MemberMode;
  defaultCoachRules: string;
}) {
  const { t } = useT();
  const mark = (rule: RuleKey) => <RuleMark rule={rule} member={member} t={t} />;

  if (section === 'numbers') {
    return (
      <div className={css.grid}>
        <div className={css.rule}>
          <IntInput label={t('webMorningEm.minCalls')} description={t('webMorningEm.minCallsHelp')} min={1} max={500} value={value.minCalls} onChange={(v) => v != null && onChange({ minCalls: v })} />
          {mark('minCalls')}
        </div>
        <div className={css.rule}>
          <IntInput label={t('webMorningEm.warnings')} description={t('webMorningEm.warningsHelp')} min={0} max={5} value={value.warnings} onChange={(v) => v != null && onChange({ warnings: v })} />
          {mark('warnings')}
        </div>
        <div className={css.rule}>
          <IntInput label={t('webMorningEm.minVisits')} description={t('webMorningEm.minVisitsHelp')} min={0} max={100} value={value.minVisits} onChange={(v) => v != null && onChange({ minVisits: v })} />
          {mark('minVisits')}
        </div>
        <div className={css.rule}>
          <IntInput label={t('webMorningEm.lateTasks')} description={t('webMorningEm.lateTasksHelp')} min={0} max={500} value={value.lateTasksPerDay} onChange={(v) => v != null && onChange({ lateTasksPerDay: v })} />
          {mark('lateTasksPerDay')}
        </div>
        <div className={css.rule}>
          <TextInput type="time" label={t('webMorningEm.officeStart')} description={t('webMorningEm.officeHelp')} value={value.officeStart} onChange={(e) => onChange({ officeStart: e.currentTarget.value })} />
          {mark('officeStart')}
        </div>
        <div className={css.rule}>
          <TextInput type="time" label={t('webMorningEm.officeEnd')} description={t('webMorningEm.officeEndHelp')} value={value.officeEnd} onChange={(e) => onChange({ officeEnd: e.currentTarget.value })} />
          {mark('officeEnd')}
        </div>
      </div>
    );
  }

  if (section === 'steps') {
    return (
      <div>
        {mark('steps')}
        <div className={css.switchList}>
          {EM_STEPS.map((step) => (
            <div key={step} className={css.switchRow}>
              <Switch
                checked={value.steps[step]}
                onChange={(e) => onChange({ steps: { [step]: e.currentTarget.checked } })}
                label={t(`webMorningEm.step.${step}`)}
                description={t(`webMorningEm.stepHelp.${step}`)}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (section === 'lists') {
    return (
      <div>
        <ListEditor
          t={t}
          title={t('webMorningEm.list.questions')}
          help={t('webMorningEm.list.questionsHelp')}
          emptyNote={t('webMorningEm.list.none')}
          addLabel={t('webMorningEm.list.addQuestion')}
          rows={value.questions}
          max={LIMITS.questions}
          blank={{ text: '' }}
          onChange={(questions) => onChange({ questions })}
          mark={mark('questions')}
          renderRow={(row, set) => (
            <TextInput aria-label={t('webMorningEm.list.question')} placeholder={t('webMorningEm.list.question')} maxLength={300} value={row.text} onChange={(e) => set({ text: e.currentTarget.value })} />
          )}
        />
        <ListEditor
          t={t}
          title={t('webMorningEm.list.plan')}
          help={t('webMorningEm.list.planHelp')}
          emptyNote={t('webMorningEm.list.none')}
          addLabel={t('webMorningEm.list.addPlan')}
          rows={value.planQuestions}
          max={LIMITS.planQuestions}
          blank={{ text: '', min: 0 }}
          onChange={(planQuestions) => onChange({ planQuestions })}
          mark={mark('planQuestions')}
          fieldsClass={css.rowFieldsMin}
          renderRow={(row, set) => (
            <>
              <TextInput aria-label={t('webMorningEm.list.planQuestion')} placeholder={t('webMorningEm.list.planQuestion')} maxLength={300} value={row.text} onChange={(e) => set({ text: e.currentTarget.value })} />
              <IntInput placeholder={t('webMorningEm.list.planMin')} min={0} max={1000} value={row.min} onChange={(v) => v != null && set({ min: v })} />
            </>
          )}
        />
        <ListEditor
          t={t}
          title={t('webMorningEm.list.training')}
          help={t('webMorningEm.list.trainingHelp')}
          emptyNote={t('webMorningEm.list.none')}
          addLabel={t('webMorningEm.list.addTraining')}
          rows={value.training}
          max={LIMITS.training}
          blank={{ customerLine: '', modelAnswer: '' }}
          onChange={(training) => onChange({ training })}
          mark={mark('training')}
          fieldsClass={css.rowFieldsTwo}
          renderRow={(row, set) => (
            <>
              <Textarea autosize minRows={1} aria-label={t('webMorningEm.list.customerLine')} placeholder={t('webMorningEm.list.customerLine')} maxLength={300} value={row.customerLine} onChange={(e) => set({ customerLine: e.currentTarget.value })} />
              <Textarea autosize minRows={1} aria-label={t('webMorningEm.list.modelAnswer')} placeholder={t('webMorningEm.list.modelAnswer')} maxLength={400} value={row.modelAnswer} onChange={(e) => set({ modelAnswer: e.currentTarget.value })} />
            </>
          )}
        />
        <ListEditor
          t={t}
          title={t('webMorningEm.list.reasons')}
          help={t('webMorningEm.list.reasonsHelp')}
          emptyNote={t('webMorningEm.list.reasonsNone')}
          addLabel={t('webMorningEm.list.addReason')}
          rows={value.leadProblems}
          max={LIMITS.leadProblems}
          blank={{ text: '', tip: '' }}
          onChange={(leadProblems) => onChange({ leadProblems })}
          mark={mark('leadProblems')}
          fieldsClass={css.rowFieldsTwo}
          renderRow={(row, set) => (
            <>
              <TextInput aria-label={t('webMorningEm.list.reason')} placeholder={t('webMorningEm.list.reason')} maxLength={120} value={row.text} onChange={(e) => set({ text: e.currentTarget.value })} />
              <TextInput aria-label={t('webMorningEm.list.tip')} placeholder={t('webMorningEm.list.tip')} maxLength={300} value={row.tip} onChange={(e) => set({ tip: e.currentTarget.value })} />
            </>
          )}
        />
      </div>
    );
  }

  if (section === 'coach') {
    return (
      <div className={css.rule}>
        <Textarea
          autosize
          minRows={4}
          maxRows={14}
          maxLength={LIMITS.coachRules}
          aria-label={t('webMorningEm.coach.title')}
          placeholder={defaultCoachRules}
          value={value.coachRules}
          onChange={(e) => onChange({ coachRules: e.currentTarget.value })}
        />
        <Text size="xs" c="dimmed" ta="right">{t('webMorningEm.coach.count', { n: value.coachRules.length, max: LIMITS.coachRules })}</Text>
        {mark('coachRules')}
        <div className={css.subtle}>
          <Text size="xs" fw={600}>{t('webMorningEm.coach.defaultTitle')}</Text>
          <Text size="xs" c="dimmed">{defaultCoachRules}</Text>
        </div>
      </div>
    );
  }

  const total = SCORE_PARTS.reduce((sum, part) => sum + (value.scoreWeights[part] || 0), 0);
  return (
    <div>
      {mark('scoreWeights')}
      <div className={css.grid}>
        {SCORE_PARTS.map((part) => (
          <IntInput
            key={part}
            label={t(`webMorningEm.weight.${part}`)}
            description={t(`webMorningEm.weightHelp.${part}`)}
            min={0}
            max={100}
            value={value.scoreWeights[part]}
            onChange={(v) => v != null && onChange({ scoreWeights: { [part]: v } })}
          />
        ))}
      </div>
      <Text size="sm" c={total ? 'dimmed' : 'danger'} mt="sm">
        {total ? t('webMorningEm.weightsNote', { n: total }) : t('webMorningEm.weightsZero')}
      </Text>
      <div className={css.grid} style={{ marginTop: 'var(--mantine-spacing-md)' }}>
        <div className={css.rule}>
          <IntInput nullable label={t('webMorningEm.connectedGoal')} description={t('webMorningEm.connectedGoalHelp')} placeholder={t('webMorningEm.automatic')} min={1} max={2000} value={value.connectedGoal} onChange={(v) => onChange({ connectedGoal: v })} />
          {mark('connectedGoal')}
        </div>
        <div className={css.rule}>
          <IntInput nullable label={t('webMorningEm.longCallGoal')} description={t('webMorningEm.longCallGoalHelp')} placeholder={t('webMorningEm.automatic')} min={1} max={2000} value={value.longCallGoal} onChange={(v) => onChange({ longCallGoal: v })} />
          {mark('longCallGoal')}
        </div>
      </div>
    </div>
  );
}
