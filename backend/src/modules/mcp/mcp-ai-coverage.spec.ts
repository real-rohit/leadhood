import 'reflect-metadata';
import { McpCoverageExecutor } from './mcp-coverage.executor.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';

const owner = { organizationId: 'org', userId: 'owner-1', role: 'owner', scopes: ['*'], apiKeyId: 'key' };
const agent = { ...owner, userId: 'agent-1', role: 'agent' };
const SECRET = 'AIza-THIS-MUST-NOT-LEAK';

function executor(deps: Record<string, unknown>) {
  const ex = Object.create(McpCoverageExecutor.prototype) as McpCoverageExecutor;
  // The real save rules (build patch, test keys, save) run on the mocked settings store.
  const aiCore = deps.aiCore as Record<string, unknown> | undefined;
  if (aiCore) {
    aiCore.applyModelSettings = AiCoreService.prototype.applyModelSettings;
    aiCore.applyModelPatch = (AiCoreService.prototype as any).applyModelPatch;
    aiCore.verifyMediaKey = (AiCoreService.prototype as any).verifyMediaKey;
  }
  Object.assign(ex as any, deps);
  return ex;
}

describe('MCP AI settings tools', () => {
  it('saves a key only after the provider accepts it, and never returns it', async () => {
    const updateSettings = jest.fn(async (_org: string, patch: any) => ({ provider: 'gemini', apiKey: SECRET, ...patch }));
    const ex = executor({
      aiCore: {
        getSettings: jest.fn().mockResolvedValue({ provider: 'gemini' }),
        verifyApiKey: jest.fn().mockResolvedValue('ok'),
        updateSettings,
      },
    });
    const out = await ex.dispatch(owner, 'update_ai_model_settings', { apiKey: SECRET, model: 'gemini-3.5-flash' });
    expect(updateSettings).toHaveBeenCalledWith('org', expect.objectContaining({ apiKey: SECRET }));
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out).toMatchObject({ keyChecks: { apiKey: 'key works' }, settings: { hasApiKey: true } });
  });

  it('refuses a key the provider rejects and saves nothing', async () => {
    const updateSettings = jest.fn();
    const ex = executor({
      aiCore: {
        getSettings: jest.fn().mockResolvedValue({ provider: 'openai' }),
        verifyApiKey: jest.fn().mockResolvedValue('failed'),
        updateSettings,
      },
    });
    await expect(ex.dispatch(owner, 'update_ai_model_settings', { apiKey: SECRET })).rejects.toThrow(/rejected/);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('needs confirmEmbeddingChange to switch the embedding model', async () => {
    const ex = executor({
      aiCore: {
        getSettings: jest.fn().mockResolvedValue({ embeddingModel: 'gemini-embedding-001' }),
        updateSettings: jest.fn(async (_o: string, p: any) => p),
      },
    });
    await expect(ex.dispatch(owner, 'update_ai_model_settings', { embeddingModel: 'gemini-embedding-2' })).rejects.toThrow(/confirmEmbeddingChange/);
    await expect(
      ex.dispatch(owner, 'update_ai_model_settings', { embeddingModel: 'gemini-embedding-2', confirmEmbeddingChange: true }),
    ).resolves.toMatchObject({ nextStep: expect.stringContaining('Re-embed') });
  });

  it('agents cannot read or change AI settings', async () => {
    const ex = executor({ aiCore: { getSettings: jest.fn() } });
    await expect(ex.dispatch(agent, 'get_ai_model_settings', {})).rejects.toThrow();
    await expect(ex.dispatch(agent, 'update_ai_model_settings', { model: 'x' })).rejects.toThrow();
  });
});

describe('MCP transcription + lead AI state tools', () => {
  it('backfill needs confirm=true', async () => {
    const startBackfill = jest.fn().mockResolvedValue({ status: 'running' });
    const ex = executor({ transcriptionBackfill: { startBackfill } });
    await expect(ex.dispatch(owner, 'start_transcription_backfill', {})).rejects.toThrow(/confirm/);
    await ex.dispatch(owner, 'start_transcription_backfill', { confirm: true, type: 'calls', limit: 99999 });
    expect(startBackfill).toHaveBeenCalledWith('org', { type: 'calls', limit: 5000 });
  });

  it('lead AI state checks lead access first', async () => {
    const get = jest.fn();
    const ex = executor({
      leads: { findOne: jest.fn().mockRejectedValue(new Error('Lead not found')) },
      leadAiState: { get },
    });
    await expect(ex.dispatch(agent, 'get_lead_ai_state', { leadId: 'l1' })).rejects.toThrow('Lead not found');
    expect(get).not.toHaveBeenCalled();
  });

  it('transcribes with the access-checked note and saves only when asked', async () => {
    const saveRecordingTranscript = jest.fn();
    const getCallRecordingNote = jest.fn().mockResolvedValue({ storageKey: 'org/calls/a.m4a', fileName: 'a.m4a', mimeType: 'audio/mp4' });
    const ex = executor({
      inbox: { getCallRecordingNote },
      storage: { readObject: jest.fn().mockResolvedValue({ buffer: Buffer.from('audio') }) },
      aiCore: { transcribeAudio: jest.fn().mockResolvedValue({ text: 'namaste ji', provider: 'groq', model: 'whisper' }) },
      stt: {},
      callReport: { saveRecordingTranscript },
    });
    const out = await ex.dispatch(agent, 'transcribe_call_recording', { noteId: 'n1' });
    expect(getCallRecordingNote).toHaveBeenCalledWith('org', 'n1', { userId: 'agent-1', role: 'agent' });
    expect(out).toMatchObject({ text: 'namaste ji', saved: false });
    expect(saveRecordingTranscript).not.toHaveBeenCalled();
    await ex.dispatch(agent, 'transcribe_call_recording', { noteId: 'n1', save: true });
    expect(saveRecordingTranscript).toHaveBeenCalledWith('org', 'n1', 'namaste ji', { source: 'server' });
  });
});
