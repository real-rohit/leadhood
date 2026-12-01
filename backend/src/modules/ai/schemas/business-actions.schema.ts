import { z } from 'zod';

export enum ActionExecutionMode {
  SYNC = 'SYNC',
  ASYNC = 'ASYNC',
}

// Runtime Business Action interface (loose payload)
export const BusinessActionSchema = z.object({
  type: z.string(),
  version: z.number().int().positive(),
  payload: z.any(),
});

export type BusinessAction = z.infer<typeof BusinessActionSchema>;

export const AssetSnapshotSchema = z.object({
  type: z.string(),
  id: z.string(),
  name: z.string(),
});

// Snapshot stored in the ProcessGoalNode after publish
export const BusinessActionSnapshotSchema = z.object({
  type: z.string(),
  version: z.number().int().positive(),
  module: z.string(),
  executionMode: z.nativeEnum(ActionExecutionMode),
  description: z.string(),
  payloadSchemaSnapshot: z.any(), // JSON representation of the Zod schema
  payload: z.any(),
  assetSnapshot: z.array(AssetSnapshotSchema).optional(),
});

export type BusinessActionSnapshot = z.infer<
  typeof BusinessActionSnapshotSchema
>;
