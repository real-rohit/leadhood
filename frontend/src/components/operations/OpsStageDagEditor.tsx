'use client';

import React, { useCallback, useEffect, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { IconLayoutDistributeVertical, IconPlus } from '@tabler/icons-react';
import { OpsStageNode } from './OpsStageNode';
import {
  applyDagreLayout,
  connectStages,
  disconnectStages,
  stagesToFlowGraph,
  type OpsStageNodeData,
} from './ops-stage-dag.util';
import { newCid, type OpsStageDefinition } from './ops-field-types';
import { useT } from '@/i18n/app';

const nodeTypes = { opsStage: OpsStageNode };

interface OpsStageDagEditorProps {
  stages: OpsStageDefinition[];
  onChange: (stages: OpsStageDefinition[]) => void;
  onSelectStage?: (stageId: string) => void;
  selectedStageId?: string | null;
  readOnly?: boolean;
}

export function OpsStageDagEditor({
  stages,
  onChange,
  onSelectStage,
  selectedStageId,
  readOnly = false,
}: OpsStageDagEditorProps) {
  const graph = useMemo(() => stagesToFlowGraph(stages), [stages]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<OpsStageNodeData>>(graph.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(graph.edges);

  const { t } = useT();

  useEffect(() => {
    setNodes(
      graph.nodes.map((n) => ({
        ...n,
        selected: n.id === selectedStageId,
      })),
    );
    setEdges(graph.edges);
  }, [graph.nodes, graph.edges, selectedStageId, setNodes, setEdges]);

  const relayout = useCallback(() => {
    const { nodes: laidOut } = applyDagreLayout(nodes, edges);
    setNodes(laidOut);
  }, [nodes, edges, setNodes]);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (readOnly || !connection.source || !connection.target) return;
      onChange(connectStages(stages, connection.source, connection.target));
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            id: `e_${connection.source}_${connection.target}_${Date.now().toString(36).slice(2, 4)}`,
            animated: true,
            label: 'Go here',
          },
          eds,
        ),
      );
    },
    [readOnly, stages, onChange, setEdges],
  );

  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      if (readOnly) return;
      let next = stages;
      for (const edge of deleted) {
        next = disconnectStages(next, edge.id, edge.source, edge.target);
      }
      onChange(next);
    },
    [readOnly, stages, onChange],
  );

  const addStageFromCanvas = () => {
    const order = stages.length + 1;
    const id = `stage_${order}`;
    onChange([
      ...stages,
      {
        cid: newCid('s'),
        id,
        label: `Stage ${order}`,
        order,
        department: '',
        fields: [],
        parentStageId: null,
        transitions: [],
        assignment: { mode: 'department_pool' },
      },
    ]);
  };

  if (stages.length === 0) {
    return (
      <Box ta="center" py="xl">
        <Text c="dimmed" mb="md">
          {t('webWork.opsUi.dagEmpty')}
        </Text>
        {!readOnly && (
          <Button leftSection={<IconPlus size={16} />} onClick={addStageFromCanvas}>
            {t('webWork.opsUi.addFirstStage')}
          </Button>
        )}
      </Box>
    );
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {t('webWork.opsUi.dagHint')}
        </Text>
        {!readOnly && (
          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              leftSection={<IconLayoutDistributeVertical size={14} />}
              onClick={relayout}
            >
              {t('webWork.opsUi.autoLayout')}
            </Button>
            <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={addStageFromCanvas}>
              {t('webWork.opsUi.addStage')}
            </Button>
          </Group>
        )}
      </Group>
      <Box style={{ height: 560, width: '100%' }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={readOnly ? undefined : onNodesChange}
          onEdgesChange={readOnly ? undefined : onEdgesChange}
          onConnect={readOnly ? undefined : onConnect}
          onEdgesDelete={readOnly ? undefined : onEdgesDelete}
          onNodeClick={(_, node) => onSelectStage?.(node.id)}
          nodeTypes={nodeTypes}
          fitView
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          elementsSelectable
          deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
          colorMode="light"
          style={{
            border: '1px solid var(--mantine-color-default-border)',
            borderRadius: 8,
          }}
        >
          <Controls />
          <MiniMap zoomable pannable />
          <Background gap={16} size={1} />
        </ReactFlow>
      </Box>
    </Stack>
  );
}
