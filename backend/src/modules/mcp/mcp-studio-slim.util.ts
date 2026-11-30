/**
 * Studio tools that change a project answer with the project, and a 70-second video's project
 * is ~75 KB (every caption word twice, the asset info, the edit plan): an AI's context fills
 * after a few calls. These keep what the AI needs to go on and say where the rest is.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** studio_get_project: the caption words are kept once (in the timeline), not also under voice. */
export function dedupeStudioProject<T>(view: T): T {
  if (!isObj(view)) return view;
  const project = isObj(view.project) ? view.project : view;
  const voice = project.voice;
  if (isObj(voice) && Array.isArray(voice.words)) {
    const words = voice.words.length;
    const slimVoice = { ...voice, wordCount: words };
    delete (slimVoice as Obj).words;
    const out = { ...project, voice: slimVoice };
    return (isObj(view.project) ? { ...view, project: out } : out) as T;
  }
  return view;
}

/** Write tools: the project without the word lists, the edit plan and the per-file info. */
export function slimStudioProject<T>(view: T): T {
  if (!isObj(view) || typeof view.id !== 'string' || !('script' in view || 'timeline' in view))
    return view;
  const out: Obj = { ...dedupeStudioProject(view) as Obj };
  const musicMissing = isObj(out.timelineMeta) ? out.timelineMeta.musicMissing : undefined;
  delete out.bestTakePlan;
  delete out.timelineMeta;
  if (isObj(out.source)) {
    const source = { ...out.source };
    delete source.extraAssetInfo;
    out.source = source;
  }
  if (isObj(out.timeline)) {
    const tl = { ...out.timeline };
    if (isObj(tl.captions) && Array.isArray(tl.captions.words)) {
      const captions = { ...tl.captions, wordCount: tl.captions.words.length };
      delete (captions as Obj).words;
      tl.captions = captions;
    }
    if (Array.isArray(tl.aroll)) tl.aroll = `${tl.aroll.length} cuts (studio_get_project has them)`;
    out.timeline = tl;
  }
  out.note = 'Short view: studio_get_project returns the whole project.';
  if (typeof musicMissing === 'string') out.musicMissing = musicMissing;
  return out as T;
}
