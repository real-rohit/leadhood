import type { OpsStageDefinition } from '@/components/operations/ops-field-types';

/** Display helper — matches backend slug used for routing/filters. Do not use for storage. */
export function opsDepartmentSlug(raw?: string | null): string | null {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  return v || null;
}

export function opsStageLabel(
  stageId: string | null | undefined,
  templateId: string | null | undefined,
  templates: { id: string; stages?: OpsStageDefinition[] }[] | undefined,
): string {
  if (!stageId) return '—';
  const tpl = templates?.find((t) => t.id === templateId);
  const fromOwn = (tpl?.stages ?? []).find((s) => s.id === stageId);
  if (fromOwn?.label?.trim()) return fromOwn.label.trim();
  for (const t of templates ?? []) {
    const s = (t.stages ?? []).find((st) => st.id === stageId);
    if (s?.label?.trim()) return s.label.trim();
  }
  return stageId;
}

export function opsDepartmentLabel(
  slug: string | null | undefined,
  templates: { stages?: OpsStageDefinition[] }[] | undefined,
  departments?: { departmentKey: string; displayLabel?: string }[],
): string {
  if (!slug) return '—';
  const fromApi = departments?.find((d) => d.departmentKey === slug)?.displayLabel;
  if (fromApi && fromApi !== slug) return fromApi;
  for (const t of templates ?? []) {
    for (const s of t.stages ?? []) {
      if (opsDepartmentSlug(s.department) === slug) {
        const typed = String(s.department ?? '').trim();
        if (typed) return typed;
      }
    }
  }
  return fromApi || slug;
}

export function unusedUntitledFlowName(existing: { name: string }[]): string {
  const used = new Set(existing.map((t) => t.name));
  const base = 'Untitled Operations Flow';
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} (${n})`)) n += 1;
  return `${base} (${n})`;
}
