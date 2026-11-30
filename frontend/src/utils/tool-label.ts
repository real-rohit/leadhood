/**
 * An MCP tool name for people: `list_buylead_decisions` → `List buylead decisions`.
 * Screens keep the raw name in a tooltip (title) for anyone who needs it.
 */
export function toolLabel(name: string | null | undefined): string {
  if (!name) return '—';
  const words = name.replace(/[_.]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
