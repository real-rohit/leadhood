import { eq } from 'drizzle-orm';
import {
  nurtureSegments,
  nurtureIntents,
  nurtureEngagementStatuses,
  nurturePlaybooks,
} from '../../../core/database/schema/nurture.js';
import { genericRetail, genericB2b } from './templates.js';
import {
  buildDefaultPlaybookSteps,
  defaultPlaybookName,
} from '../utils/default-playbook-steps.util.js';

export type StarterTemplateId = 'generic_retail' | 'generic_b2b';

type NurtureTemplate = typeof genericRetail | typeof genericB2b;

/** Minimal Drizzle transaction / db surface used for starter seed. */
export type NurtureSeedTx = {
  delete: (...args: any[]) => any;
  insert: (...args: any[]) => any;
  select: (...args: any[]) => any;
};

export function resolveStarterTemplate(
  templateId: string = 'generic_retail',
): NurtureTemplate {
  if (templateId === 'generic_retail') return genericRetail;
  if (templateId === 'generic_b2b') return genericB2b;
  throw new Error(`Invalid starter template ID: ${templateId}`);
}

/**
 * Inserts starter nurture vocab + default playbooks for an org.
 * When `replace` is true, clears existing vocab rows first (import-starter behavior).
 * Safe to call inside an outer transaction on org create.
 */
export async function seedStarterNurtureVocab(
  tx: NurtureSeedTx,
  organizationId: string,
  opts?: {
    templateId?: StarterTemplateId | string;
    replace?: boolean;
    withPlaybooks?: boolean;
  },
): Promise<{ templateId: string }> {
  const templateId = opts?.templateId || 'generic_retail';
  const template = resolveStarterTemplate(templateId);
  const withPlaybooks = opts?.withPlaybooks !== false;

  if (opts?.replace) {
    await tx
      .delete(nurturePlaybooks)
      .where(eq(nurturePlaybooks.organizationId, organizationId));
    await tx
      .delete(nurtureSegments)
      .where(eq(nurtureSegments.organizationId, organizationId));
    await tx
      .delete(nurtureIntents)
      .where(eq(nurtureIntents.organizationId, organizationId));
    await tx
      .delete(nurtureEngagementStatuses)
      .where(eq(nurtureEngagementStatuses.organizationId, organizationId));
  }

  let insertedSegments: Array<{ id: string; slug: string; label: string }> = [];

  if (template.segments.length > 0) {
    insertedSegments = await tx
      .insert(nurtureSegments)
      .values(
        template.segments.map((s) => ({
          organizationId,
          slug: s.slug,
          label: s.label,
          description: s.description,
          sortOrder: s.sortOrder,
          isActive: true,
        })),
      )
      .returning({
        id: nurtureSegments.id,
        slug: nurtureSegments.slug,
        label: nurtureSegments.label,
      });
  }

  if (template.intents.length > 0) {
    await tx.insert(nurtureIntents).values(
      template.intents.map((i) => ({
        organizationId,
        slug: i.slug,
        label: i.label,
        description: i.description,
        sortOrder: i.sortOrder,
        isActive: true,
      })),
    );
  }

  if (template.statuses.length > 0) {
    await tx.insert(nurtureEngagementStatuses).values(
      template.statuses.map((st) => ({
        organizationId,
        slug: st.slug,
        label: st.label,
        description: st.description,
        isTerminal: (st as { isTerminal?: boolean }).isTerminal ?? false,
        sortOrder: st.sortOrder,
        isActive: true,
      })),
    );
  }

  if (withPlaybooks && insertedSegments.length > 0) {
    await tx.insert(nurturePlaybooks).values(
      insertedSegments.map((seg) => ({
        organizationId,
        segmentId: seg.id,
        name: defaultPlaybookName(seg.label),
        isActive: true,
        steps: buildDefaultPlaybookSteps(seg.slug, seg.label),
      })),
    );
  }

  return { templateId };
}
