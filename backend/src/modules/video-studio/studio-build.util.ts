/**
 * How a Studio video is made, as independent choices: who is on screen (presenter), what is
 * heard (voice) and what each scene shows (scenes + a default "Generate with" tool). The three
 * old modes are fixed presets over these choices and keep their exact behaviour; "Pure AI" and
 * "Custom" are mode 'custom' projects whose choices live in studio_projects.settings.build.
 *
 * Pure: no database, no providers. Text is English; the apps translate the codes.
 */
import {
  STUDIO_BUILD_PRESETS_LIST,
  STUDIO_PRESENTERS,
  STUDIO_PROJECT_MODES,
  STUDIO_SCENE_SOURCES,
  STUDIO_VOICE_SOURCES,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioBuild,
  type StudioBuildPreset,
  type StudioPresenter,
  type StudioProjectMode,
  type StudioProjectVoice,
  type StudioSceneSource,
  type StudioScriptLine,
  type StudioVoiceSource,
} from './studio.types.js';

/** The pipeline an old mode ran; a custom project runs the one its presenter needs. */
export type StudioPipelineMode = 'on_camera' | 'faceless' | 'avatar';

export const STUDIO_TOOL_ID_PATTERN = /^[A-Za-z0-9._:/-]{1,160}$/;

export const STUDIO_BUILD_PRESETS: Record<StudioBuildPreset, StudioBuild> = {
  on_camera: {
    preset: 'on_camera',
    presenter: 'camera',
    voice: 'take',
    scenes: 'auto',
    sceneTool: 'auto',
  },
  faceless: {
    preset: 'faceless',
    presenter: 'none',
    voice: 'ai_voice',
    scenes: 'auto',
    sceneTool: 'auto',
  },
  avatar: {
    preset: 'avatar',
    presenter: 'avatar',
    voice: 'ai_voice',
    scenes: 'auto',
    sceneTool: 'auto',
  },
  pure_ai: {
    preset: 'pure_ai',
    presenter: 'none',
    voice: 'ai_voice',
    scenes: 'ai_video',
    sceneTool: 'auto',
  },
  custom: {
    preset: 'custom',
    presenter: 'none',
    voice: 'ai_voice',
    scenes: 'auto',
    sceneTool: 'auto',
  },
};

/** One line per preset for the pickers (English; the apps translate by preset code). */
export const STUDIO_BUILD_PRESET_HELP: Record<StudioBuildPreset, string> = {
  on_camera:
    'You record yourself reading the script; B-roll goes over your takes.',
  faceless:
    'An AI voice reads the script over product photos and clips. No recording.',
  avatar: 'An AI avatar presents the script.',
  pure_ai:
    'No presenter: every scene is an AI clip (Google Flow or Veo), with an AI voice, the clips’ own sound or music.',
  custom:
    'Pick the presenter, the voice and the picture of every scene yourself.',
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const isMode = (v: unknown): v is StudioProjectMode =>
  STUDIO_PROJECT_MODES.includes(v as StudioProjectMode);

/** A tool id the build may keep ('auto' or a well-formed studio tool id). */
export function cleanSceneTool(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s === 'auto') return 'auto';
  return STUDIO_TOOL_ID_PATTERN.test(s) && s.length <= 160 ? s : null;
}

/** The voices a presenter can have (the first is the default). */
export function voicesFor(presenter: StudioPresenter): StudioVoiceSource[] {
  if (presenter === 'camera') return ['take'];
  if (presenter === 'avatar') return ['ai_voice'];
  return ['ai_voice', 'veo_audio', 'music', 'none'];
}

/** The preset a set of choices matches for a custom project (pure_ai, else custom). */
function presetLabel(b: Omit<StudioBuild, 'preset'>): StudioBuildPreset {
  const p = STUDIO_BUILD_PRESETS.pure_ai;
  return b.presenter === p.presenter &&
    b.voice === p.voice &&
    b.scenes === p.scenes &&
    b.sceneTool === p.sceneTool
    ? 'pure_ai'
    : 'custom';
}

/** Choices that fit together: the voice follows the presenter. */
function consistent(b: Omit<StudioBuild, 'preset'>): StudioBuild {
  const allowed = voicesFor(b.presenter);
  const voice = allowed.includes(b.voice) ? b.voice : allowed[0];
  const out = { ...b, voice };
  return { ...out, preset: presetLabel(out) };
}

/**
 * The build of one project. Old modes are their preset (saved build JSON is ignored, so old
 * projects behave exactly as before). A custom project reads settings.build key by key over
 * the Custom preset; unknown or bad values fall back.
 */
export function resolveStudioBuild(
  mode: unknown,
  projectSettings?: unknown,
): StudioBuild {
  const m: StudioProjectMode = isMode(mode) ? mode : 'on_camera';
  if (m !== 'custom') return { ...STUDIO_BUILD_PRESETS[m] };
  const raw = isObject(projectSettings) ? projectSettings.build : null;
  const src = isObject(raw) ? raw : {};
  const base = STUDIO_BUILD_PRESETS.custom;
  return consistent({
    presenter: STUDIO_PRESENTERS.includes(src.presenter as StudioPresenter)
      ? (src.presenter as StudioPresenter)
      : base.presenter,
    voice: STUDIO_VOICE_SOURCES.includes(src.voice as StudioVoiceSource)
      ? (src.voice as StudioVoiceSource)
      : base.voice,
    scenes: STUDIO_SCENE_SOURCES.includes(src.scenes as StudioSceneSource)
      ? (src.scenes as StudioSceneSource)
      : base.scenes,
    sceneTool: cleanSceneTool(src.sceneTool) ?? base.sceneTool,
  });
}

/** Which pipeline runs: the presenter decides (camera takes, avatar clip, or a narration track). */
export function pipelineModeOf(
  build: Pick<StudioBuild, 'presenter'>,
): StudioPipelineMode {
  if (build.presenter === 'camera') return 'on_camera';
  if (build.presenter === 'avatar') return 'avatar';
  return 'faceless';
}

/** Build + pipeline of a project row (mode + settings). */
export function projectPipeline(project: {
  mode?: string | null;
  settings?: unknown;
}): { build: StudioBuild; pipeline: StudioPipelineMode; custom: boolean } {
  const build = resolveStudioBuild(project.mode, project.settings);
  return {
    build,
    pipeline: pipelineModeOf(build),
    custom: project.mode === 'custom',
  };
}

export interface CheckedBuild {
  errors: string[];
  /** The full build after the change (null when there are errors). */
  build: StudioBuild | null;
  /** The mode the project gets (an old preset keeps its own mode; everything else is custom). */
  mode: StudioProjectMode | null;
}

/**
 * Checks a build change (web form, MCP args): `preset` starts from that preset, then the keys
 * sent are laid over it (or over `current` when no preset is sent). Values outside the lists are
 * errors; a voice that does not fit the presenter is an error too.
 */
export function checkStudioBuild(
  raw: unknown,
  current?: StudioBuild | null,
): CheckedBuild {
  const errors: string[] = [];
  const src = isObject(raw) ? raw : {};
  if (!isObject(raw)) errors.push('Send the build as an object.');
  let base: StudioBuild = current ?? STUDIO_BUILD_PRESETS.custom;
  if (src.preset !== undefined) {
    if (STUDIO_BUILD_PRESETS_LIST.includes(src.preset as StudioBuildPreset)) {
      base = { ...STUDIO_BUILD_PRESETS[src.preset as StudioBuildPreset] };
    } else {
      errors.push(
        `preset must be one of: ${STUDIO_BUILD_PRESETS_LIST.join(', ')}.`,
      );
    }
  }
  const pick = <T extends string>(
    key: string,
    list: readonly T[],
    fallback: T,
  ): T => {
    if (src[key] === undefined) return fallback;
    if (list.includes(src[key] as T)) return src[key] as T;
    errors.push(`${key} must be one of: ${list.join(', ')}.`);
    return fallback;
  };
  const presenter = pick('presenter', STUDIO_PRESENTERS, base.presenter);
  const presenterChanged = presenter !== base.presenter;
  const voiceDefault = voicesFor(presenter).includes(base.voice)
    ? base.voice
    : voicesFor(presenter)[0];
  const voice = pick(
    'voice',
    STUDIO_VOICE_SOURCES,
    presenterChanged ? voiceDefault : base.voice,
  );
  if (!voicesFor(presenter).includes(voice)) {
    errors.push(
      presenter === 'camera'
        ? 'With your own camera take the voice is your take.'
        : presenter === 'avatar'
          ? 'An avatar speaks with an AI voice.'
          : 'Without a presenter the voice is an AI voice, the clips’ own sound (Veo), music only or none.',
    );
  }
  const scenes = pick('scenes', STUDIO_SCENE_SOURCES, base.scenes);
  let sceneTool = base.sceneTool;
  if (src.sceneTool !== undefined) {
    const t = cleanSceneTool(src.sceneTool);
    if (t) sceneTool = t;
    else
      errors.push(
        'sceneTool must be "auto" or a tool id from studio_list_generate_tools.',
      );
  }
  if (errors.length) return { errors, build: null, mode: null };
  // A plain old preset (sent as the preset, nothing changed) keeps its own mode.
  const oldPreset =
    src.preset === 'on_camera' ||
    src.preset === 'faceless' ||
    src.preset === 'avatar'
      ? (src.preset as StudioProjectMode)
      : null;
  const changed =
    oldPreset &&
    (['presenter', 'voice', 'scenes', 'sceneTool'] as const).some(
      (k) =>
        src[k] !== undefined &&
        src[k] !== STUDIO_BUILD_PRESETS[oldPreset as StudioBuildPreset][k],
    );
  if (oldPreset && !changed) {
    return {
      errors: [],
      build: { ...STUDIO_BUILD_PRESETS[oldPreset as StudioBuildPreset] },
      mode: oldPreset,
    };
  }
  return {
    errors: [],
    build: consistent({ presenter, voice, scenes, sceneTool }),
    mode: 'custom',
  };
}

/** The saved form of a custom build (studio_projects.settings.build). */
export function storedBuild(build: StudioBuild): Record<string, string> {
  return {
    preset: build.preset,
    presenter: build.presenter,
    voice: build.voice,
    scenes: build.scenes,
    sceneTool: build.sceneTool,
  };
}

/** Without a presenter and without an AI voice the narration track is silent (timing only). */
export function silentNarration(build: StudioBuild): boolean {
  return build.presenter === 'none' && build.voice !== 'ai_voice';
}

/** The project needs an AI (TTS) voice picked. */
export function needsAiVoice(build: StudioBuild): boolean {
  return build.voice === 'ai_voice';
}

/** Volume of the AI clips' own sound on the timeline (Veo native audio). */
export function brollAudioVolume(build: StudioBuild): number {
  return build.voice === 'veo_audio' ? 1 : 0;
}

/** Music is the sound of this video: it plays even when the music setting is off. */
export function musicIsTheSound(build: StudioBuild): boolean {
  return build.voice === 'music';
}

/** The voice record of a silent narration (no TTS call, no cost). */
export const STUDIO_SILENT_VOICE: StudioProjectVoice = {
  provider: 'mock',
  model: 'silent',
  voiceId: 'silent',
  studioVoiceId: null,
};

export const isSilentVoice = (
  v: Partial<StudioProjectVoice> | null | undefined,
) => !!v && v.provider === 'mock' && v.model === 'silent';

/** The slot kind a scene default gives (null: no slot of its own). */
export function sceneKindOf(
  source: StudioSceneSource,
  hasProduct: boolean,
): StudioBrollKind | null {
  switch (source) {
    case 'product':
      return 'product_photo';
    case 'ai_video':
      return 'ai_video';
    case 'ai_image':
      return 'ai_image';
    case 'upload':
    case 'none':
      return null;
    case 'auto':
    default:
      return hasProduct ? 'product_photo' : 'ai_image';
  }
}

/** The slot kind a "Generate with" tool means (null: the tool does not fix the kind). */
export function toolKindOf(
  tool: string | null | undefined,
): StudioBrollKind | null {
  const t = cleanSceneTool(tool);
  if (!t || t === 'auto') return null;
  if (t === 'own_media') return 'product_photo';
  if (t === 'ai_image') return 'ai_image';
  if (t === 'import_file') return null;
  return t.includes(':') ? 'ai_video' : null;
}

/**
 * One slot with its "Generate with" pick applied: a picked tool fixes the kind (own media →
 * product photo, AI picture, AI clip); an AI clip without a pick gets the build's default tool.
 */
export function applySlotTool(
  s: StudioBrollSlot,
  build: Pick<StudioBuild, 'sceneTool'>,
): StudioBrollSlot {
  const tool = cleanSceneTool(s.tool);
  const kind = toolKindOf(tool) ?? s.kind;
  const out: StudioBrollSlot = { ...s, kind };
  if (tool && tool !== 'auto') out.tool = tool;
  else if (
    kind === 'ai_video' &&
    build.sceneTool !== 'auto' &&
    toolKindOf(build.sceneTool) === 'ai_video'
  ) {
    out.tool = build.sceneTool;
  } else delete out.tool;
  return out;
}

/** Id prefix of the scene slots a custom build adds (one per line without a slot). */
export const SCENE_SLOT_PREFIX = 'c_';

/**
 * The scene slots of a custom build without a presenter: the script's own slots (their kind
 * follows their tool when one is picked), then one slot per line that has none, from the scene
 * default. The default tool is set on AI scenes that have no tool of their own. Ids of added
 * slots are `c_<lineId>`, so a re-plan keeps the clips already made.
 */
export function customSceneSlots(input: {
  lines: StudioScriptLine[];
  slots: StudioBrollSlot[];
  productIds: string[];
  build: StudioBuild;
  /** Whether a line without a slot gets one (true without a presenter). */
  everyLine: boolean;
}): StudioBrollSlot[] {
  const { build } = input;
  const products = [...new Set((input.productIds ?? []).filter(Boolean))];
  const own = (input.slots ?? []).filter(
    (s) =>
      s &&
      typeof s.id === 'string' &&
      !s.id.startsWith(SCENE_SLOT_PREFIX) &&
      !s.id.startsWith('f_'),
  );
  const withTool = (s: StudioBrollSlot) => applySlotTool(s, build);
  const kept = own.filter((s) => s.kind !== 'none').map(withTool);
  if (!input.everyLine) return kept;
  const covered = new Set(kept.map((s) => s.lineId));
  // A line marked "no picture" by the person keeps none.
  const blank = new Set(
    own.filter((s) => s.kind === 'none').map((s) => s.lineId),
  );
  let turn = 0;
  const out = [...kept];
  for (const line of input.lines ?? []) {
    if (!line?.id || covered.has(line.id) || blank.has(line.id)) continue;
    const kind = sceneKindOf(build.scenes, products.length > 0);
    if (!kind) continue;
    const description = String(line.text ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 400);
    const productId = products.length ? products[turn % products.length] : null;
    if (products.length) turn += 1;
    if (!description && !productId) continue;
    out.push(
      withTool({
        id: `${SCENE_SLOT_PREFIX}${line.id}`.slice(0, 60),
        lineId: line.id,
        kind,
        description,
        productId,
        startPct: 0,
        endPct: 1,
      }),
    );
  }
  const order = new Map((input.lines ?? []).map((l, i) => [l.id, i]));
  return out.sort(
    (a, b) =>
      (order.get(a.lineId) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(b.lineId) ?? Number.MAX_SAFE_INTEGER),
  );
}

/** Rules for the AI script writer that follow from the build (English, for the model). */
export function buildScriptRules(build: StudioBuild): string[] {
  const rules: string[] = [];
  if (build.presenter === 'camera') {
    rules.push(
      'A person reads this script to camera: write it to be spoken naturally.',
    );
  } else if (build.presenter === 'avatar') {
    rules.push('An AI avatar presents this script: short, clear spoken lines.');
  } else {
    rules.push(
      'Nobody is on screen: every line is one scene, so give every line a B-roll slot with a clear visual description (what the camera sees, the setting, the motion).',
    );
  }
  if (build.voice === 'music' || build.voice === 'none') {
    rules.push(
      'Nothing is spoken: the lines appear as on-screen text, so keep each line very short (at most 8 words).',
    );
  } else if (build.voice === 'veo_audio') {
    rules.push(
      'The sound comes from the AI clips themselves: describe the sound of each scene in its B-roll description (ambience, voices, effects).',
    );
  }
  if (build.scenes === 'ai_video') {
    rules.push(
      'Every scene is an AI video clip: prefer the kind "ai_video" for the slots, with cinematic, concrete descriptions.',
    );
  } else if (build.scenes === 'product') {
    rules.push(
      'Show the products’ own photos and videos: prefer the kind "product_photo".',
    );
  } else if (build.scenes === 'ai_image') {
    rules.push('Prefer still AI pictures: the kind "ai_image".');
  } else if (build.scenes === 'upload') {
    rules.push(
      'The scenes are the person’s own pictures and clips: do not plan AI pictures or AI clips (no kind "ai_image" or "ai_video"). Use their files; when there are more lines than files, show a file again on the next line instead of inventing a new picture.',
    );
  }
  // An AI picture or clip cannot show a real logo, app screen or text correctly.
  rules.push(
    'Never ask for an AI picture or clip of a logo, a brand name, an app or website screen, or any written text, numbers or prices: use the real files for those, or describe a scene without text. The end card with the logo is added by the editor.',
  );
  return rules;
}

/** The preset an old mode or a brainstorm / brief value names. */
export function presetOf(value: unknown): StudioBuildPreset | null {
  return STUDIO_BUILD_PRESETS_LIST.includes(value as StudioBuildPreset)
    ? (value as StudioBuildPreset)
    : null;
}
