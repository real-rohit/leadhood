import { Injectable } from '@nestjs/common';
import type { PolicyActor, RunProfile, TextRef, Tier } from '../contracts.js';

/**
 * What the run engine needs from the rest of the app, given to it at boot by a module that already
 * depends on the model and the MCP executor (the assistant runner in AssistantModule registers them).
 * ai-employees/ never imports the assistant or MCP modules, so no import cycle can start here.
 */

/** One model message in the engine's transcript (the AIMessage shape of ai-core, kept local). */
export interface EngineMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: EngineToolCall[];
  raw?: boolean;
}

export interface EngineToolCall {
  id: string;
  type?: 'function';
  function: { name: string; arguments: string };
}

export interface EngineToolDef {
  type: 'function';
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

export interface EngineModelResult {
  text: string;
  toolCalls: EngineToolCall[];
  tokens: number;
  /** The call's prompt / written tokens, when the provider splits them (run caps use them). */
  promptTokens?: number;
  completionTokens?: number;
}

/** A tool call as the employee: the MCP executor (and the WS1 gate inside it) does the rest. */
export interface EngineToolCallInput {
  actor: PolicyActor;
  tool: string;
  args: Record<string, unknown>;
  /** Set only after `holds.markExecuted()` won: the call runs under the approved hold. */
  approvedHoldId?: string | null;
  /** The claimed step, for effect stamps (`clientId` style) and the nested-call rules. */
  step?: { runId: string; stepNo: number; callIdx: number; idemKey: string };
  signal?: AbortSignal;
}

export interface EngineToolResult {
  isError: boolean;
  /** The structured result (an MCP tool's structuredContent). A blocked call carries `policy`. */
  data: Record<string, unknown>;
}

export interface EnginePush {
  organizationId: string;
  userId: string;
  text: TextRef;
  /** T3 / T5 holds: an audible push; everything else goes on the quiet channel. */
  audible?: boolean;
  employeeId?: string | null;
  holdId?: string | null;
}

export interface EnginePorts {
  generate(input: {
    organizationId: string;
    system: string;
    messages: EngineMessage[];
    tools: EngineToolDef[];
    signal?: AbortSignal;
    /** Whose budget pays: the employee pool (default) or the AI Agent pool (panel runs). */
    pool?: 'employee' | 'agent';
  }): Promise<EngineModelResult>;
  callTool(input: EngineToolCallInput): Promise<EngineToolResult>;
  /** Model-facing definitions of these MCP tools (unknown names are left out). */
  toolDefs(names: readonly string[]): EngineToolDef[];
  /** The sponsor as an MCP actor (role, scopes) for an employee run. */
  actorFor(input: {
    organizationId: string;
    sponsorUserId: string;
    employeeId: string;
    runId: string;
    stepNo: number;
    /** Which call of the step (WS1 claims `runId:stepNo:callIdx`). */
    callIdx: number;
    depth: number;
    profile: RunProfile;
    /** The employee's template: `browser_panel` runs act as kind `extension` (the person themselves). */
    template?: string | null;
  }): Promise<PolicyActor | null>;
  push(push: EnginePush): Promise<void>;
  /**
   * True when the policy gate inside the executor claims the step row itself (WS1: it INSERTs
   * `ai_employee_run_steps` as claimed / held and denies a re-sent T1+ call). The engine then only
   * reads an earlier claim before calling and writes the result after. False/absent = the engine claims.
   */
  gateClaimsSteps?: boolean;
  /** The tool's tier (WS1's tier table), for the step row and the claim rules; null = unknown. */
  tierOf?(tool: string, args: Record<string, unknown>): Tier | null;
  /**
   * Did a claimed T1 / T2 call leave its effect (a row stamped with `runId:stepNo`)? true / false,
   * or null when it cannot be checked (the step becomes `unknown`).
   */
  effectExists?(input: { organizationId: string; tool: string; args: Record<string, unknown>; idemKey: string }): Promise<boolean | null>;
}

/** Filled by the module that owns the model and the executor; empty = the engine refuses to run. */
@Injectable()
export class EnginePortsRegistry {
  private ports: EnginePorts | null = null;
  register(ports: EnginePorts): void {
    this.ports = ports;
  }
  get(): EnginePorts | null {
    return this.ports;
  }
}
