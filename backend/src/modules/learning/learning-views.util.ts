import type { PlaybookItemView, PlaybookWhen } from './contracts.js';
import { AUTHORITY } from './learning-rules.util.js';

const iso = (d: unknown) => (d ? new Date(d as any).toISOString() : null);

export function itemWhen(r: any): PlaybookWhen {
  return {
    customerType: r.whenCustomerType ?? null,
    productFamily: r.whenProductFamily ?? null,
    stage: r.whenStage ?? null,
    objection: r.whenObjection ?? null,
    channel: r.whenChannel ?? null,
  };
}

export function whenColumns(w: PlaybookWhen) {
  return {
    whenCustomerType: w.customerType ?? null,
    whenProductFamily: w.productFamily ?? null,
    whenStage: w.stage ?? null,
    whenObjection: w.objection ?? null,
    whenChannel: w.channel ?? null,
  };
}

export function toItemView(r: any): PlaybookItemView {
  return {
    id: r.id,
    kind: r.kind,
    when: itemWhen(r),
    doText: r.doText,
    exampleRef: r.exampleRef ?? null,
    scope: r.scope,
    scopeRef: r.scopeRef ?? null,
    source: r.source,
    authority: r.authority,
    riskTier: r.riskTier,
    status: r.status,
    version: r.version,
    supersedesId: r.supersedesId ?? null,
    helpedCount: r.helpedCount ?? 0,
    hurtCount: r.hurtCount ?? 0,
    lastUsedAt: iso(r.lastUsedAt),
    expiresAt: iso(r.expiresAt),
    reviewAt: iso(r.reviewAt),
    standing: r.authority <= AUTHORITY.policy ? 'authorized' : 'approved',
  };
}

export function toVersionView(v: any) {
  return {
    id: v.id,
    versionNo: v.versionNo,
    status: v.status,
    rolloutPercent: v.rolloutPercent,
    fallbackVersionId: v.fallbackVersionId ?? null,
    parentVersionId: v.parentVersionId ?? null,
    model: v.model,
    effort: v.effort,
    activeItemCount: (v.activeItemIds ?? []).length,
    exampleCount: (v.exampleItemIds ?? []).length,
    policyVersionIds: v.policyVersionIds ?? [],
    handbookTopics: (v.handbook ?? []).length,
    businessFactCount: (v.businessFacts ?? []).length,
    briefingChars: String(v.briefing ?? '').length,
    changeSummary: v.changeSummary ?? null,
    changeCandidateId: v.changeCandidateId ?? null,
    authorKind: v.authorKind,
    authorId: v.authorId ?? null,
    approverId: v.approverId ?? null,
    evaluationId: v.evaluationId ?? null,
    evalScore: v.evalScore == null ? null : Number(v.evalScore),
    createdAt: iso(v.createdAt),
    wentLiveAt: iso(v.wentLiveAt),
    retiredAt: iso(v.retiredAt),
  };
}
