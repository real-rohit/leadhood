import type { Edge, Node } from '@xyflow/react';
import dagre from 'dagre';
import {
  isFolderStage,
  type OpsFieldShowIf,
  type OpsStageDefinition,
  type OpsStageTransition,
} from './ops-field-types';

export type OpsStageNodeData = {
  label: string;
  stageId: string;
  department?: string;
  fieldCount: number;
  isFolder: boolean;
  order: number;
  hasFanOut: boolean;
  slaHours?: number;
};

const NODE_W = 260;
const NODE_H = 96;

function workStages(stages: OpsStageDefinition[]): OpsStageDefinition[] {
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  return sorted.filter((s) => !isFolderStage(s, sorted));
}

function defaultNextId(
  stage: OpsStageDefinition,
  work: OpsStageDefinition[],
): string | null {
  const idx = work.findIndex((s) => s.id === stage.id);
  return idx >= 0 && work[idx + 1] ? work[idx + 1].id : null;
}

function edgeLabel(when?: OpsFieldShowIf, custom?: string): string {
  if (custom) return custom;
  if (!when?.field) return 'default';
  const op = when.op ?? 'eq';
  const val = Array.isArray(when.value)
    ? when.value.join(',')
    : String(when.value ?? '');
  return `${when.field} ${op} ${val}`.trim();
}

/** Build React Flow graph from ops stages (transitions + linear fallbacks). */
export function stagesToFlowGraph(stages: OpsStageDefinition[]): {
  nodes: Node<OpsStageNodeData>[];
  edges: Edge[];
} {
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  const work = workStages(sorted);
  const byId = new Map(sorted.map((s) => [s.id, s]));

  const nodes: Node<OpsStageNodeData>[] = sorted.map((stage) => ({
    id: stage.id,
    type: 'opsStage',
    position: { x: 0, y: 0 },
    data: {
      label: stage.label || stage.id,
      stageId: stage.id,
      department: stage.department,
      fieldCount: stage.fields?.length ?? 0,
      isFolder: isFolderStage(stage, sorted),
      order: stage.order,
      hasFanOut: Boolean(stage.fanOut?.countFieldKey),
      slaHours: stage.slaHours,
    },
  }));

  const edges: Edge[] = [];
  const edgeKeys = new Set<string>();

  const pushEdge = (
    sourceId: string,
    targetId: string,
    transition?: OpsStageTransition,
  ) => {
    if (!byId.has(sourceId) || !byId.has(targetId)) return;
    const key = `${sourceId}->${targetId}:${transition?.id ?? 'linear'}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      id: transition?.id ?? `e_${sourceId}_${targetId}`,
      source: sourceId,
      target: targetId,
      label: edgeLabel(transition?.when, transition?.label),
      animated: !transition?.when?.field,
      style: transition?.when?.field
        ? { stroke: 'var(--mantine-color-warning-5)' }
        : undefined,
      data: { transitionId: transition?.id, when: transition?.when },
    });
  };

  for (const stage of sorted) {
    if (isFolderStage(stage, sorted)) continue;
    const transitions = stage.transitions ?? [];
    if (transitions.length > 0) {
      for (const t of transitions) {
        if (t.toStageId) pushEdge(stage.id, t.toStageId, t);
      }
    } else {
      const next = defaultNextId(stage, work);
      if (next) pushEdge(stage.id, next);
    }
  }

  return applyDagreLayout(nodes, edges);
}

export function applyDagreLayout(
  nodes: Node<OpsStageNodeData>[],
  edges: Edge[],
): { nodes: Node<OpsStageNodeData>[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'TB', ranksep: 72, nodesep: 48 });

  for (const node of nodes) {
    g.setNode(node.id, { width: NODE_W, height: NODE_H });
  }
  for (const edge of edges) {
    g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  const laidOut = nodes.map((node) => {
    const pos = g.node(node.id);
    if (!pos) return node;
    return {
      ...node,
      position: {
        x: pos.x - NODE_W / 2,
        y: pos.y - NODE_H / 2,
      },
    };
  });

  return { nodes: laidOut, edges };
}

/** Apply a new connection as a transition on the source stage. */
export function connectStages(
  stages: OpsStageDefinition[],
  sourceId: string,
  targetId: string,
): OpsStageDefinition[] {
  if (sourceId === targetId) return stages;
  return stages.map((s) => {
    if (s.id !== sourceId) return s;
    const existing = s.transitions ?? [];
    if (existing.some((t) => t.toStageId === targetId)) return s;
    const edge: OpsStageTransition = {
      id: `t_${sourceId}_${targetId}_${Date.now().toString(36).slice(2, 6)}`,
      toStageId: targetId,
      label: 'Go here',
    };
    return { ...s, transitions: [...existing, edge] };
  });
}

/** Remove transition matching an edge id or source→target pair. */
export function disconnectStages(
  stages: OpsStageDefinition[],
  edgeId: string,
  sourceId: string,
  targetId: string,
): OpsStageDefinition[] {
  return stages.map((s) => {
    if (s.id !== sourceId) return s;
    const next = (s.transitions ?? []).filter(
      (t) =>
        t.id !== edgeId &&
        !(t.toStageId === targetId && edgeId.startsWith('e_')),
    );
    return { ...s, transitions: next };
  });
}
