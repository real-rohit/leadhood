import {
  mergeServiceModels,
  providerApiKey,
  serviceForOperation,
  serviceRoute,
  AI_PROVIDERS,
  defaultMainModel,
  defaultLowEffortModel,
  isVideoKeyProvider,
  serviceOperations,
  VIDEO_KEY_PROVIDERS,
} from './ai-service-routing.util.js';
import { STUDIO_OPS } from '../../video-studio/studio.types.js';
import {
  buildAiModelPatch,
  publicAiSettings,
} from './ai-model-settings.util.js';

describe('serviceForOperation', () => {
  it('maps jobs to services, prefixes included', () => {
    expect(serviceForOperation('general_chat')).toBe('replies');
    expect(serviceForOperation('validate_reply')).toBe('checks');
    // The correction is the reply the customer gets.
    expect(serviceForOperation('validate_correction')).toBe('replies');
    expect(serviceForOperation('rule_replay_judge')).toBe('checks');
    expect(serviceForOperation('lead_nurture_classification')).toBe(
      'decisions',
    );
    expect(serviceForOperation('marketing_post_draft')).toBe('marketing');
    expect(serviceForOperation('something_new')).toBeNull();
  });

  it('sends every AI Agent job to the assistant service, photos excepted', () => {
    expect(serviceForOperation('staff_assistant')).toBe('assistant');
    expect(serviceForOperation('staff_assistant_draft')).toBe('assistant');
    expect(serviceForOperation('staff_assistant_autopilot')).toBe('assistant');
    expect(serviceForOperation('staff_assistant_memory')).toBe('assistant');
    expect(serviceForOperation('staff_assistant_restate')).toBe('assistant');
    // Photos are read on Gemini whatever the route says.
    expect(serviceForOperation('staff_assistant_photo')).toBeNull();
  });
});

describe('serviceRoute', () => {
  const ai = {
    serviceModels: {
      replies: { provider: 'claude', model: 'claude-haiku-5-5' },
    },
  };
  it('returns the chosen provider + model for the job, else null', () => {
    expect(serviceRoute(ai, 'general_chat')).toEqual({
      service: 'replies',
      provider: 'claude',
      model: 'claude-haiku-5-5',
    });
    expect(serviceRoute(ai, 'validate_reply')).toBeNull();
  });

  it('has no assistant route until the owner saves the "AI Agent (staff)" row', () => {
    expect(serviceRoute(ai, 'staff_assistant')).toBeNull();
    const withAgent = {
      serviceModels: {
        assistant: {
          provider: 'claude',
          model: 'claude-haiku-5-5',
          effort: 'low',
        },
      },
    };
    expect(serviceRoute(withAgent, 'staff_assistant')).toEqual({
      service: 'assistant',
      provider: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'low',
    });
    expect(serviceRoute(withAgent, 'staff_assistant_photo')).toBeNull();
  });

  it('sends a text job with no saved route to Claude Haiku when the org has a Claude key', () => {
    const withKey = {
      provider: 'gemini',
      providerKeys: { claude: 'sk-ant-x' },
      serviceModels: {},
    };
    expect(serviceRoute(withKey, 'indiamart_buylead_decision')).toEqual({
      service: 'web_capture',
      provider: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'medium',
    });
    expect(serviceRoute(withKey, 'general_chat')).toMatchObject({
      provider: 'claude',
      effort: 'low',
    });
    expect(serviceRoute(withKey, 'staff_assistant')).toMatchObject({
      provider: 'claude',
    });
    // A saved route still wins, and photos / audio / embeddings never route to Claude.
    expect(
      serviceRoute(
        {
          ...withKey,
          serviceModels: {
            replies: { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
          },
        },
        'general_chat',
      ),
    ).toMatchObject({ provider: 'gemini' });
    expect(serviceRoute(withKey, 'staff_assistant_photo')).toBeNull();
    expect(serviceRoute(withKey, 'transcription')).toBeNull();
    expect(serviceRoute(withKey, 'embedding')).toBeNull();
  });
});

describe('providerApiKey', () => {
  it('prefers the per-provider key, then the old main / fallback key of that provider', () => {
    const ai = {
      provider: 'gemini',
      apiKey: 'g-old',
      fallbackProvider: 'openai',
      fallbackApiKey: 'o-old',
      providerKeys: { claude: 'c-new' },
    };
    expect(providerApiKey(ai, 'claude')).toBe('c-new');
    expect(providerApiKey(ai, 'gemini')).toBe('g-old');
    expect(providerApiKey(ai, 'openai')).toBe('o-old');
    expect(providerApiKey(ai, 'groq')).toBe('');
  });
});

describe('mergeServiceModels', () => {
  it('merges by service and clears with null', () => {
    const cur = {
      replies: { provider: 'claude', model: 'a' },
      checks: { provider: 'claude', model: 'b' },
    };
    expect(
      mergeServiceModels(
        { checks: null, tasks: { provider: 'gemini', model: 'c' } },
        cur,
      ),
    ).toEqual({
      replies: { provider: 'claude', model: 'a' },
      tasks: { provider: 'gemini', model: 'c' },
    });
  });

  it('keeps a Claude effort and refuses a bad one', () => {
    expect(
      mergeServiceModels(
        { replies: { provider: 'claude', model: 'm', effort: 'medium' } },
        {},
      ),
    ).toEqual({
      replies: { provider: 'claude', model: 'm', effort: 'medium' },
    });
    expect(() =>
      mergeServiceModels(
        { replies: { provider: 'claude', model: 'm', effort: 'max' } },
        {},
      ),
    ).toThrow(/effort/);
  });

  it('refuses an unknown service or provider', () => {
    expect(() =>
      mergeServiceModels({ nope: { provider: 'claude', model: 'x' } }, {}),
    ).toThrow(/Unknown service/);
    expect(() =>
      mergeServiceModels({ replies: { provider: 'kimi', model: 'x' } }, {}),
    ).toThrow(/provider/);
  });
});

describe('Video Studio jobs', () => {
  it('every studio job belongs to the video_scripts service', () => {
    for (const op of Object.values(STUDIO_OPS))
      expect(serviceForOperation(op)).toBe('video_scripts');
    expect(serviceOperations('video_scripts')).toEqual(
      expect.arrayContaining(Object.values(STUDIO_OPS)),
    );
  });

  it('studio text jobs follow the marketing route until video scripts get their own', () => {
    const ai = {
      providerKeys: { openai: 'k' },
      serviceModels: {
        marketing: { provider: 'openai', model: 'gpt-4o-mini' },
      },
    };
    expect(serviceRoute(ai, STUDIO_OPS.script)).toMatchObject({
      service: 'video_scripts',
      provider: 'openai',
      model: 'gpt-4o-mini',
    });
  });

  it('video key providers are not chat providers', () => {
    for (const p of VIDEO_KEY_PROVIDERS) {
      expect((AI_PROVIDERS as readonly string[]).includes(p)).toBe(false);
      expect(isVideoKeyProvider(p)).toBe(true);
      expect(() =>
        mergeServiceModels({ replies: { provider: p, model: 'x' } }, {}),
      ).toThrow(/provider/);
    }
    expect(isVideoKeyProvider('gemini')).toBe(false);
  });
});

describe('buildAiModelPatch providerKeys', () => {
  it('adds a key to verify and merges onto saved keys', () => {
    const built = buildAiModelPatch(
      { providerKeys: { claude: ' sk-ant ' } },
      { providerKeys: { gemini: 'g' } },
    );
    expect(built.patch.providerKeys).toEqual({ gemini: 'g', claude: 'sk-ant' });
    expect(built.keysToVerify).toEqual([
      { field: 'providerKeys.claude', provider: 'claude', key: 'sk-ant' },
    ]);
  });

  it('removing a key also clears the old single-key field of that provider', () => {
    const built = buildAiModelPatch(
      { providerKeys: { gemini: null } },
      { provider: 'gemini', apiKey: 'g', providerKeys: { gemini: 'g2' } },
    );
    expect(built.patch.providerKeys).toEqual({});
    expect(built.patch.apiKey).toBeNull();
  });
});

describe('buildAiModelPatch serviceModels', () => {
  it('accepts serviceModels sent as a JSON string (older MCP client schema)', () => {
    const built = buildAiModelPatch(
      {
        serviceModels: JSON.stringify({
          replies: {
            provider: 'claude',
            model: 'claude-haiku-5-5',
            effort: 'low',
          },
        }),
      },
      { providerKeys: { claude: 'k' } },
    );
    expect(built.patch.serviceModels).toEqual({
      replies: { provider: 'claude', model: 'claude-haiku-5-5', effort: 'low' },
    });
  });

  it('refuses a service on a provider with no saved key', () => {
    expect(() =>
      buildAiModelPatch(
        {
          serviceModels: {
            replies: { provider: 'claude', model: 'claude-haiku-5-5' },
          },
        },
        { provider: 'gemini', apiKey: 'g' },
      ),
    ).toThrow(/no saved key/);
  });

  it('refuses removing a key that a service still uses', () => {
    const cur = {
      providerKeys: { claude: 'c' },
      serviceModels: { replies: { provider: 'claude', model: 'm' } },
    };
    expect(() =>
      buildAiModelPatch({ providerKeys: { claude: null } }, cur),
    ).toThrow(/replies/);
  });
});

describe('publicAiSettings', () => {
  it('never returns per-provider key values', () => {
    const out = publicAiSettings({
      providerKeys: { claude: 'sk-ant-SECRET-1234' },
    });
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(out.providerKeyStatus.claude).toEqual({
      saved: true,
      hint: '••••1234',
    });
  });
});

describe('default model ids (no retired ids)', () => {
  const RETIRED = /gemini-(1\.5|2\.0|2\.5)([.-]|$)|llama3-8b-8192/;
  it('main and low-effort defaults are current for every provider', () => {
    for (const p of AI_PROVIDERS) {
      expect(defaultMainModel(p)).not.toMatch(RETIRED);
      expect(defaultLowEffortModel(p)).not.toMatch(RETIRED);
    }
  });
  it('openai keeps gpt-4o as the main model and gpt-4o-mini for low effort', () => {
    expect(defaultMainModel('openai')).toBe('gpt-4o');
    expect(defaultLowEffortModel('openai')).toBe('gpt-4o-mini');
    expect(defaultMainModel('gemini')).toBe('gemini-3.1-flash-lite');
    expect(defaultLowEffortModel('groq')).toBe('llama-3.3-70b-versatile');
  });
});
