import {
  detectReplyLanguage,
  isCancelText,
  isConfirmText,
  parseStudioAgentIntent,
  refreshPartsFor,
  studioAgentRecipe,
  type StudioAgentProjectFacts,
} from './studio-agent-intent.util.js';

const faceless: StudioAgentProjectFacts = {
  pipeline: 'faceless',
  hasScript: true,
  hasTimeline: true,
  hasFinalVideo: false,
  language: 'en',
  busy: false,
};

describe('studio agent: intent → tool mapping', () => {
  describe('language change ("Hindi mein kar do")', () => {
    it.each([
      ['Hindi mein kar do', 'hi'],
      ['hindi me kardo', 'hi'],
      ['हिंदी में कर दो', 'hi'],
      ['make it English', 'en'],
      ['English mein bana do', 'en'],
      ['translate to Gujarati', 'gu'],
      ['isko Hinglish mein karo', 'hinglish'],
      ['captions bhi Hindi mein', 'hi'],
    ])('%s → language %s', (text, code) => {
      const intent = parseStudioAgentIntent(text);
      expect(intent).toMatchObject({ kind: 'language', language: code });
    });

    it('faceless: translate script + Hindi voice now, re-make + render wait for a yes', () => {
      const intent = parseStudioAgentIntent('Hindi mein kar do');
      const recipe = studioAgentRecipe(intent, faceless)!;
      expect(recipe.now.map((s) => s.tool)).toEqual(['agent_edit_script', 'agent_match_voice']);
      expect(recipe.now[0].args).toMatchObject({ language: 'hi' });
      expect(recipe.now.every((s) => !s.costly)).toBe(true);
      expect(recipe.plan.map((s) => s.tool)).toEqual(['studio_process_project', 'studio_render_project']);
      expect(recipe.plan[0].args).toMatchObject({ fromStep: 'narrate' });
      expect(recipe.plan.every((s) => s.costly)).toBe(true);
    });

    it('rendered on-camera video: priced dub copy, the dub itself waits for a yes', () => {
      const recipe = studioAgentRecipe(parseStudioAgentIntent('make it English'), {
        ...faceless,
        pipeline: 'on_camera',
        hasFinalVideo: true,
      })!;
      expect(recipe.now.map((s) => s.tool)).toEqual(['studio_translate_quote']);
      expect(recipe.plan).toEqual([
        expect.objectContaining({ tool: 'studio_translate_video', costly: true, args: { targets: ['en'], confirm: true } }),
      ]);
    });

    it('avatar video: the avatar clip is re-made after the yes', () => {
      const recipe = studioAgentRecipe(parseStudioAgentIntent('Hindi mein kar do'), { ...faceless, pipeline: 'avatar' })!;
      expect(recipe.plan.map((s) => s.tool)).toEqual(['studio_make_avatar_clip', 'studio_render_project']);
    });

    it('asking for a voice in a language is a voice change, not a translation', () => {
      expect(parseStudioAgentIntent('Hindi voice lagao').kind).toBe('change_voice');
    });
  });

  it.each([
    ['shorten it to 20 seconds', 'shorten'],
    ['thoda chhota karo', 'shorten'],
    ['make it longer', 'lengthen'],
    ['change the hook', 'hook'],
    ['CTA badlo', 'cta'],
    ['make it more funny', 'tone'],
    ['tone professional kar do', 'tone'],
    ['swap scene 3', 'swap_broll'],
    ['scene 2 badal do', 'swap_broll'],
    ['why does scene 3 look bad', 'explain_scene'],
    ['seen 4 kharab kyun hai', 'explain_scene'],
    ['change the voice', 'change_voice'],
    ['awaaz badlo', 'change_voice'],
    ['use another avatar', 'change_avatar'],
    ['music change karo', 'change_music'],
    ["fix the caption: change 'helo' to 'hello'", 'fix_caption'],
    ['make a new version', 'new_version'],
    ['undo last change', 'undo'],
    ['pehle jaisa kar do', 'undo'],
    ['render the final', 'render_final'],
    ['yes', 'confirm'],
    ['haan kar do', 'confirm'],
    ['nahi', 'cancel'],
    ['what can you do?', 'unknown'],
  ])('%s → %s', (text, kind) => {
    expect(parseStudioAgentIntent(text).kind).toBe(kind);
  });

  it('reads the scene number and the target length', () => {
    expect(parseStudioAgentIntent('why does scene 3 look bad')).toEqual({ kind: 'explain_scene', scene: 3 });
    expect(parseStudioAgentIntent('shorten it to 20 seconds')).toEqual({ kind: 'shorten', targetSeconds: 20 });
    expect(parseStudioAgentIntent("change 'helo' to 'hello' in the captions")).toEqual({
      kind: 'fix_caption',
      from: 'helo',
      to: 'hello',
    });
  });

  it('final render is a costly plan, only once there is an edit', () => {
    const intent = parseStudioAgentIntent('render the final');
    expect(studioAgentRecipe(intent, faceless)!.plan).toEqual([
      expect.objectContaining({ tool: 'studio_render_project', costly: true, args: { quality: 'final' } }),
    ]);
    expect(studioAgentRecipe(intent, { ...faceless, hasTimeline: false })).toBeNull();
  });

  it('asks the model for scene swaps, voice, avatar, music and unknown asks', () => {
    for (const t of ['swap scene 3', 'change the voice', 'use another avatar', 'music change karo', 'hello']) {
      expect(studioAgentRecipe(parseStudioAgentIntent(t), faceless)).toBeNull();
    }
  });

  it('confirm / cancel words in all three languages', () => {
    for (const t of ['yes', 'Go ahead', 'haan', 'theek hai', 'हाँ', 'kar do']) expect(isConfirmText(t)).toBe(true);
    for (const t of ['no', 'cancel', 'rehne do', 'नहीं']) expect(isCancelText(t)).toBe(true);
    expect(isConfirmText('yes but make it Hindi')).toBe(false);
  });

  it('answers in the language the person wrote in', () => {
    expect(detectReplyLanguage('make it shorter please')).toBe('english');
    expect(detectReplyLanguage('Hindi mein kar do')).toBe('hinglish');
    expect(detectReplyLanguage('हिंदी में कर दो')).toBe('hindi');
  });

  it('tells the UI what to refetch', () => {
    expect(refreshPartsFor('agent_edit_script')).toEqual(['script', 'scenes']);
    expect(refreshPartsFor('studio_render_project')).toContain('preview');
    expect(refreshPartsFor('agent_undo')).toContain('timeline');
  });
});
