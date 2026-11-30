export interface AIProviderConfig {
  apiKey: string;
  model: string;
  baseUrl?: string;
  systemPrompt?: string;
  /** Claude: how much the model thinks before answering (output_config.effort). */
  effort?: 'low' | 'medium' | 'high';
}

export interface AITool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface AIToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string; // JSON string
  };
  providerMetadata?: Record<string, any>;
}

export interface AIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: AIToolCall[];
  providerMetadata?: Record<string, any>;
  /**
   * The user turn is the staff member themself (AI Agent), not a customer: send the text
   * as is, without the [CUSTOMER_MESSAGE] wrap. Never sent to a provider API.
   */
  raw?: boolean;
}

export interface AIGenerateResponse {
  text: string;
  toolCalls?: AIToolCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens?: number;
    /** Tokens written to a new explicit context cache during this call (§10ai), billed once. */
    cacheCreatedTokens?: number;
    /** Lifetime of that new cache, for its storage cost. */
    cacheTtlSeconds?: number;
    /** Why the model stopped: Claude stop_reason / Gemini finishReason ("length" = cut off). */
    finishReason?: string;
    /** Audio part of promptTokens (Gemini bills audio input at its own rate). */
    audioPromptTokens?: number;
    /** Extra cache storage (token-hours) bought by extending a live Gemini context cache's TTL. */
    cacheStorageTokenHours?: number;
    /** USD cost the server reported itself (OpenRouter usage.cost); wins over the price table. */
    costUsd?: number;
  };
}

export interface IAIProvider {
  /**
   * Generates text response based on system prompt and user input
   */
  generateText(
    prompt: string | AIMessage[],
    systemPrompt?: string,
    tools?: AITool[],
    forceJson?: boolean,
    /** 'none': keep the tools in the request (prompt-cache prefix) but allow text only (R1). */
    toolChoice?: 'auto' | 'none',
  ): Promise<AIGenerateResponse>;

  /**
   * Generates a structured JSON output based on the provided schema
   */
  generateStructured<T>(
    prompt: string,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }>;

  /**
   * Generates vector embeddings for a given input text
   */
  generateEmbedding(text: string, model?: string): Promise<number[]>;

  /**
   * Optional: the same call as generateText, with the reply text streamed to `handlers.onText`
   * as it is written (AI Agent SSE, spec §3.8). Providers without it are called whole.
   * Callers buffer the deltas per response and drop them when the response ends in tool_use.
   */
  generateTextStream?(
    prompt: string | AIMessage[],
    systemPrompt: string | undefined,
    tools: AITool[] | undefined,
    handlers: AIStreamHandlers,
  ): Promise<AIGenerateResponse & { stopReason?: string | null }>;
}

export interface AIStreamHandlers {
  /** One piece of reply text, in order. */
  onText?: (delta: string) => void;
}
