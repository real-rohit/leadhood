/**
 * One way to say where a picked thing comes from, so every picker reads the same:
 *   item  → "B-2041 — Production › Gantry"
 *   step  → "3. Polish — Production"
 *   form  → "Cutting form — Production › Cutting" (or just the name)
 *   stock → "Resin (kg) — Main store"
 */
export const SEP = ' — ';

export function itemSource(it: { number?: string | null; title?: string | null; chainName?: string | null; stepName?: string | null }): string {
  const where = [it.chainName, it.stepName].filter(Boolean).join(' › ');
  return `${it.number || it.title || ''}${where ? SEP + where : ''}`;
}

export function stepSource(step: { name: string; seq?: number | null }, chainName?: string | null): string {
  const head = step.seq != null ? `${step.seq}. ${step.name}` : step.name;
  return chainName ? `${head}${SEP}${chainName}` : head;
}

export function formSource(form: { name: string }, used?: { chainName: string; stepName?: string | null }[]): string {
  if (!used?.length) return form.name;
  const u = used[0];
  const where = [u.chainName, u.stepName].filter(Boolean).join(' › ');
  return `${form.name}${SEP}${where}${used.length > 1 ? ` +${used.length - 1}` : ''}`;
}

export function stockSource(item: { name: string; unit?: string | null }, place?: string | null): string {
  const head = item.unit ? `${item.name} (${item.unit})` : item.name;
  return place ? `${head}${SEP}${place}` : head;
}

/** Which chain steps use each form: formId → [{ chainName, stepName }]. Start forms count as the first step. */
export function formUses(
  chains: { name: string; kind?: string; startFormId: string | null; steps: { name: string; seq: number; formIds?: string[] | null }[] }[] | undefined,
): Map<string, { chainName: string; stepName: string | null }[]> {
  const m = new Map<string, { chainName: string; stepName: string | null }[]>();
  const add = (id: string | null | undefined, v: { chainName: string; stepName: string | null }) => {
    if (!id) return;
    const l = m.get(id) ?? [];
    if (!l.some((x) => x.chainName === v.chainName && x.stepName === v.stepName)) l.push(v);
    m.set(id, l);
  };
  for (const c of chains ?? []) {
    add(c.startFormId, { chainName: c.name, stepName: null });
    for (const s of [...c.steps].sort((a, b) => a.seq - b.seq)) for (const f of s.formIds ?? []) add(f, { chainName: c.name, stepName: s.name });
  }
  return m;
}
