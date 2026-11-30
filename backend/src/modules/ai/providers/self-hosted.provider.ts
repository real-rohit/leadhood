import {
  IAIProvider,
  AIProviderConfig,
  AIGenerateResponse,
  AIMessage,
  AITool,
} from './ai-provider.interface.js';
import { OpenAIProvider } from './openai.provider.js';
import { abortSignalContext } from '../services/abort-context.js';

/**
 * SelfHostedProvider wraps the OpenAI adapter but points to a custom Base URL.
 * Assumes vLLM, Ollama, or LiteLLM which are OpenAI-API compatible.
 */
export class SelfHostedProvider implements IAIProvider {
  private openAiProvider: OpenAIProvider;

  constructor(private readonly config: AIProviderConfig) {
    if (!config.baseUrl) {
      throw new Error('Self-hosted provider requires a baseUrl');
    }

    // We reuse the OpenAI provider but override the base URL via fetch monkey patching or
    // simply implementing a similar fetch call.
    this.openAiProvider = new OpenAIProvider(config);
  }

  async generateText(
    prompt: string | AIMessage[],
    systemPrompt?: string,
    tools?: AITool[],
  ): Promise<AIGenerateResponse> {
    let finalPrompt = '';
    if (Array.isArray(prompt)) {
      finalPrompt = prompt[prompt.length - 1]?.content || '';
    } else {
      finalPrompt = prompt;
    }
    const abortSignal = abortSignalContext.getStore();
    const signals = [AbortSignal.timeout(180000)];
    if (abortSignal) signals.push(abortSignal);
    const combinedSignal = AbortSignal.any(signals);

    const response = await fetch(`${this.config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey || 'dummy_key'}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: finalPrompt },
        ],
      }),
      signal: combinedSignal,
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Self-Hosted AI Error: ${err}`);
    }

    const data = await response.json();
    return {
      text: data.choices[0].message.content,
      usage: {
        promptTokens: data.usage?.prompt_tokens || 0,
        completionTokens: data.usage?.completion_tokens || 0,
        totalTokens: data.usage?.total_tokens || 0,
      },
    };
  }

  async generateStructured<T>(
    prompt: string,
    schema: Record<string, any>,
    systemPrompt?: string,
  ): Promise<{ data: T; usage: AIGenerateResponse['usage'] }> {
    const messages = [];
    const sysPrompt = systemPrompt || this.config.systemPrompt;
    if (sysPrompt) {
      messages.push({
        role: 'system',
        content: sysPrompt,
      });
    }
    messages.push({ role: 'user', content: prompt });

    const abortSignal = abortSignalContext.getStore();
    const signals = [AbortSignal.timeout(180000)];
    if (abortSignal) signals.push(abortSignal);
    const combinedSignal = AbortSignal.any(signals);

    const response = await fetch(`${this.config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey || 'dummy_key'}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'structured_output',
            schema: schema,
            strict: true,
          },
        },
      }),
      signal: combinedSignal,
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Self-Hosted AI Error: ${err}`);
    }

    const data = await response.json();
    const content = data.choices[0].message.content;

    return {
      data: JSON.parse(content) as T,
      usage: {
        promptTokens: data.usage?.prompt_tokens || 0,
        completionTokens: data.usage?.completion_tokens || 0,
        totalTokens: data.usage?.total_tokens || 0,
      },
    };
  }

  async generateEmbedding(text: string, model?: string): Promise<number[]> {
    throw new Error(
      'SelfHostedProvider does not support embeddings generation.',
    );
  }
}
