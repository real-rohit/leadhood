import { bootEnvReady, compileAppModule } from './app-boot.helper.js';

// Needs a local DATABASE_URL, REDIS_URL and JWT_SECRET in the environment (see meta-360/TESTING.md).
// In CI (its own "Boot smoke" step) the variables always come from backend/.env.example, so a
// skip there would hide a broken setup: run it and let the check fail instead.
const describeBoot =
  bootEnvReady() || process.env.CI === 'true' ? describe : describe.skip;
jest.setTimeout(600_000);

describeBoot('Backend boot smoke: AppModule graph', () => {
  it('every module imports and every provider resolves', async () => {
    const reached: Record<string, boolean> = {};
    const graph = await compileAppModule((ref) => {
      // Memory v2 (docs/agent-memory): the adapters reach MemoryModule lazily through ModuleRef
      // (no module import, so no cycle). Prove every one of them finds it in the real graph.
      /* eslint-disable @typescript-eslint/no-require-imports */
      const { AssistantMemoryService } = require('../modules/assistant/assistant-memory.service.js');
      const { MemoryService } = require('../modules/ai-employees/memory/memory.service.js');
      const { AiAgentService } = require('../modules/ai/services/ai-agent.service.js');
      const { ErasureService } = require('../modules/ai-employees/erasure/erasure.service.js');
      /* eslint-enable @typescript-eslint/no-require-imports */
      const bridgeOf = (cls: any, field: string) => ref.get(cls, { strict: false })?.[field]?.services?.();
      reached.assistant = Boolean(bridgeOf(AssistantMemoryService, 'bridge'));
      reached.employees = Boolean(bridgeOf(MemoryService, 'bridge'));
      reached.reply = Boolean(bridgeOf(AiAgentService, 'memoryV2'));
      reached.erasure = Boolean(ref.get(ErasureService, { strict: false })?.memoryStore);
      // Video Studio registries hold providers that reach AiCoreService through forwardRef: each
      // must be found by its id in the real graph (a map built too early lost Veo, 2026-11-12).
      /* eslint-disable @typescript-eslint/no-require-imports */
      const { StudioVideoProviderRegistry } = require('../modules/video-studio/providers/video-provider.registry.js');
      const { StudioTtsRegistry } = require('../modules/video-studio/tts/tts.registry.js');
      /* eslint-enable @typescript-eslint/no-require-imports */
      const videos = ref.get(StudioVideoProviderRegistry, { strict: false });
      reached.videoProviders = ['veo', 'fal', 'replicate', 'runway', 'higgsfield', 'heygen', 'flow', 'mock'].every(
        (id) => videos.get(id)?.id === id,
      );
      const tts = ref.get(StudioTtsRegistry, { strict: false });
      reached.ttsProviders = ['gemini', 'elevenlabs', 'mock'].every((id) => tts.get(id)?.id === id);
    });
    expect(reached).toEqual({
      assistant: true,
      employees: true,
      reply: true,
      erasure: true,
      videoProviders: true,
      ttsProviders: true,
    });
    expect(graph.modules).toBeGreaterThan(50);
    expect(graph.providers).toBeGreaterThan(500);
  });
});
