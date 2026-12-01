'use client';

/**
 * Small editors the onboarding flow builder shares: a condition builder (rules joined by all / any,
 * with a JSON view for nested groups), a text field with optional translations for the 12 app
 * languages, and a JSON object field (tool arguments).
 */
import { useEffect, useState } from 'react';
import { ActionIcon, Button, Group, Modal, Paper, SegmentedControl, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconLanguage, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { CONDITION_FACTS, CONDITION_OPS, UI_LANGUAGES, type Condition, type LocalText } from './api';

/* ---------- condition builder ---------- */

type Rule = { fact: string; op: string; value?: unknown };
const isRule = (c: Condition): c is Rule => 'fact' in c;

/** A flat rule list joined by all / any, or null when the condition is nested (JSON view). */
function flat(c: Condition | null): { mode: 'all' | 'any'; rules: Rule[] } | null {
  if (!c) return { mode: 'all', rules: [] };
  if (isRule(c)) return { mode: 'all', rules: [c] };
  if ('all' in c && c.all.every(isRule)) return { mode: 'all', rules: c.all as Rule[] };
  if ('any' in c && c.any.every(isRule)) return { mode: 'any', rules: c.any as Rule[] };
  return null;
}

const NO_VALUE = new Set(['exists', 'missing']);
const LIST_OPS = new Set(['in', 'nin']);

function parseValue(op: string, raw: string): unknown {
  const one = (s: string): unknown => {
    const t = s.trim();
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t !== '' && Number.isFinite(Number(t))) return Number(t);
    return t;
  };
  if (LIST_OPS.has(op)) return raw.split(',').map(one).filter((v) => v !== '');
  return one(raw);
}
const showValue = (v: unknown) => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v));

export function ConditionEditor({ value, onChange, label }: { value: Condition | null; onChange: (c: Condition | null) => void; label: string }) {
  const { t } = useT();
  const f = flat(value);
  const [json, setJson] = useState(f ? null : JSON.stringify(value, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const facts = CONDITION_FACTS.map((x) => ({ value: x, label: t(`webOnboardingFlow.fact.${x.replace(/\.$/, '').replace('.', '_')}` as AppKey) }));
  const ops = CONDITION_OPS.map((x) => ({ value: x, label: t(`webOnboardingFlow.op.${x}` as AppKey) }));

  const emit = (mode: 'all' | 'any', rules: Rule[]) => onChange(rules.length ? (rules.length === 1 && mode === 'all' ? rules[0] : { [mode]: rules } as Condition) : null);

  if (json !== null)
    return (
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {label}
        </Text>
        <Textarea
          autosize
          minRows={3}
          value={json}
          error={jsonError}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setJson(v);
            if (!v.trim()) {
              setJsonError(null);
              onChange(null);
              return;
            }
            try {
              onChange(JSON.parse(v) as Condition);
              setJsonError(null);
            } catch {
              setJsonError(t('webOnboardingFlow.json.invalid'));
            }
          }}
        />
        {flat(value) && (
          <Button size="compact-xs" variant="subtle" onClick={() => setJson(null)}>
            {t('webOnboardingFlow.cond.simple')}
          </Button>
        )}
      </Stack>
    );

  const { mode, rules } = f!;
  const setRule = (i: number, patch: Partial<Rule>) => emit(mode, rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const prefixOf = (fact: string) => CONDITION_FACTS.find((p) => p.endsWith('.') && fact.startsWith(p)) ?? null;

  return (
    <Stack gap={6}>
      <Group justify="space-between" gap="xs">
        <Text size="sm" fw={500}>
          {label}
        </Text>
        <Group gap={4}>
          {rules.length > 1 && (
            <SegmentedControl
              size="xs"
              value={mode}
              onChange={(m) => emit(m as 'all' | 'any', rules)}
              data={[
                { value: 'all', label: t('webOnboardingFlow.cond.all') },
                { value: 'any', label: t('webOnboardingFlow.cond.any') },
              ]}
            />
          )}
          <Button size="compact-xs" variant="subtle" onClick={() => setJson(JSON.stringify(value ?? { all: [] }, null, 2))}>
            {t('webOnboardingFlow.cond.json')}
          </Button>
        </Group>
      </Group>
      {!rules.length && (
        <Text size="xs" c="dimmed">
          {t('webOnboardingFlow.cond.always')}
        </Text>
      )}
      {rules.map((r, i) => {
        const prefix = prefixOf(r.fact);
        return (
          <Group key={i} gap={6} wrap="nowrap" align="flex-start">
            <Select size="xs" w={150} data={facts} value={prefix ?? r.fact} allowDeselect={false} onChange={(v) => v && setRule(i, { fact: v.endsWith('.') ? `${v}` : v })} aria-label={t('webOnboardingFlow.cond.fact')} />
            {prefix && (
              <TextInput
                size="xs"
                w={130}
                placeholder={t('webOnboardingFlow.cond.idPlaceholder')}
                value={r.fact.slice(prefix.length)}
                onChange={(e) => setRule(i, { fact: `${prefix}${e.currentTarget.value.trim()}` })}
                aria-label={t('webOnboardingFlow.cond.id')}
              />
            )}
            <Select size="xs" w={130} data={ops} value={r.op} allowDeselect={false} onChange={(v) => v && setRule(i, { op: v, ...(NO_VALUE.has(v) ? { value: undefined } : {}) })} aria-label={t('webOnboardingFlow.cond.op')} />
            {!NO_VALUE.has(r.op) && (
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                placeholder={LIST_OPS.has(r.op) ? t('webOnboardingFlow.cond.listPlaceholder') : t('webOnboardingFlow.cond.valuePlaceholder')}
                defaultValue={showValue(r.value)}
                onBlur={(e) => setRule(i, { value: parseValue(r.op, e.currentTarget.value) })}
                aria-label={t('webOnboardingFlow.cond.value')}
              />
            )}
            <ActionIcon variant="subtle" color="red" aria-label={t('webOnboardingFlow.cond.remove')} onClick={() => emit(mode, rules.filter((_, j) => j !== i))}>
              <IconTrash size={14} />
            </ActionIcon>
          </Group>
        );
      })}
      <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} w="fit-content" onClick={() => emit(mode, [...rules, { fact: 'industry', op: 'contains', value: '' }])}>
        {t('webOnboardingFlow.cond.add')}
      </Button>
    </Stack>
  );
}

/* ---------- text with translations ---------- */

export function LocalTextInput({ label, value, onChange, long, maxLength }: { label: string; value: LocalText; onChange: (v: LocalText) => void; long?: boolean; maxLength: number }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const obj: Partial<Record<string, string>> = typeof value === 'string' ? { english: value } : { ...value };
  const others = UI_LANGUAGES.filter((l) => l !== 'english' && obj[l]).length;
  const set = (lang: string, v: string) => {
    const next = { ...obj, [lang]: v };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    const keys = Object.keys(next);
    onChange(keys.length === 1 && keys[0] === 'english' ? next.english! : keys.length ? (next as LocalText) : '');
  };
  const Field = long ? Textarea : TextInput;
  return (
    <>
      <Field
        label={label}
        maxLength={maxLength}
        value={obj.english ?? ''}
        onChange={(e) => set('english', e.currentTarget.value)}
        {...(long ? { autosize: true, minRows: 2 } : {})}
        rightSection={
          <ActionIcon variant="subtle" size="sm" aria-label={t('webOnboardingFlow.lang.edit')} onClick={() => setOpen(true)}>
            <IconLanguage size={14} />
          </ActionIcon>
        }
        description={others ? t('webOnboardingFlow.lang.count', { n: String(others) }) : t('webOnboardingFlow.lang.englishOnly')}
      />
      <Modal opened={open} onClose={() => setOpen(false)} title={t('webOnboardingFlow.lang.title', { label })} size="lg">
        <Stack gap="xs">
          <Text size="xs" c="dimmed">
            {t('webOnboardingFlow.lang.help')}
          </Text>
          {UI_LANGUAGES.map((l) => (
            <TextInput key={l} label={t(`webOnboardingFlow.lang.${l}` as AppKey)} maxLength={maxLength} value={obj[l] ?? ''} onChange={(e) => set(l, e.currentTarget.value)} dir={l === 'arabic' ? 'rtl' : undefined} />
          ))}
        </Stack>
      </Modal>
    </>
  );
}

/* ---------- JSON object field ---------- */

export function JsonField({ label, description, value, onChange }: { label: string; description?: string; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const { t } = useT();
  const [text, setText] = useState(JSON.stringify(value ?? {}, null, 2));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText((cur) => {
      try {
        return JSON.stringify(JSON.parse(cur)) === JSON.stringify(value ?? {}) ? cur : JSON.stringify(value ?? {}, null, 2);
      } catch {
        return cur;
      }
    });
  }, [value]);
  return (
    <Textarea
      label={label}
      description={description}
      autosize
      minRows={2}
      value={text}
      error={error}
      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }}
      onChange={(e) => {
        const v = e.currentTarget.value;
        setText(v);
        try {
          const parsed = v.trim() ? JSON.parse(v) : {};
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
          setError(null);
          onChange(parsed as Record<string, unknown>);
        } catch {
          setError(t('webOnboardingFlow.json.invalidObject'));
        }
      }}
    />
  );
}

/** A bordered sub-card with a title row. */
export function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Paper withBorder radius="md" p="sm">
      <Group justify="space-between" mb="xs">
        <Text size="sm" fw={600}>
          {title}
        </Text>
        {right}
      </Group>
      <Stack gap="xs">{children}</Stack>
    </Paper>
  );
}
