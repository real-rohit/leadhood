import type { AppKey } from '@/i18n/app';
import {
  STUDIO_TOOL_AUTO,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioProductScene,
  type StudioGenerateTool,
  type StudioScript,
  type StudioToolsResult,
} from '@/services/video-studio.service';

/** What a scene card shows, in plain words: the person's clip, a product, an AI picture or clip. */
export type SceneType = 'clip' | 'product_photo' | 'product_video' | 'showcase' | 'ai_image' | 'ai_video' | 'stock' | StudioProductScene;
export const PLAIN_SCENE_TYPES: SceneType[] = ['clip', 'product_photo', 'product_video', 'ai_image', 'ai_video', 'stock'];
export const PRODUCT_SCENE_TYPES: SceneType[] = ['room', 'texture', 'before_after', 'showroom'];

export const sceneTypeKey = (type: SceneType) => `webStudioSkills.scene.type.${type}` as AppKey;
export const sceneTypeHelpKey = (type: SceneType) => `webStudioSkills.scene.type.${type}Help` as AppKey;

export function sceneTypeOf(slot: StudioBrollSlot | undefined): SceneType {
  if (!slot || slot.kind === 'none') return 'clip';
  if (slot.productScene) return slot.productScene;
  return slot.kind as SceneType;
}

/** The slot kind a product scene type is made with (the planner picks the tool). */
const PRODUCT_SCENE_KIND: Record<StudioProductScene, StudioBrollKind> = {
  room: 'ai_video',
  texture: 'product_photo',
  before_after: 'ai_video',
  showroom: 'product_video',
};

export const sceneNeedsProduct = (type: SceneType) =>
  PRODUCT_SCENE_TYPES.includes(type) || type === 'product_photo' || type === 'product_video' || type === 'showcase';

/** One scene's new slot (or none) after an edit on its card. */
export function applySceneEdit(
  script: StudioScript,
  lineId: string,
  edit: { text: string; type: SceneType; productId: string | null; description: string; tool: string | null },
): StudioScript {
  const lines = script.lines.map((l) => (l.id === lineId ? { ...l, text: edit.text } : l));
  const others = script.brollSlots.filter((s) => s.lineId !== lineId);
  if (edit.type === 'clip') return { ...script, lines, brollSlots: others, editedByUser: true };
  const old = script.brollSlots.find((s) => s.lineId === lineId);
  const taken = new Set(script.brollSlots.map((s) => s.id));
  let n = 1;
  while (taken.has(`s${n}`)) n += 1;
  const isProductScene = PRODUCT_SCENE_TYPES.includes(edit.type);
  const slot: StudioBrollSlot = {
    ...(old ?? { startPct: 0, endPct: 1 }),
    id: old?.id ?? `s${n}`,
    lineId,
    kind: isProductScene ? PRODUCT_SCENE_KIND[edit.type as StudioProductScene] : (edit.type as StudioBrollKind),
    description: edit.description.trim(),
    productId: sceneNeedsProduct(edit.type) ? edit.productId : null,
    tool: edit.tool && edit.tool !== STUDIO_TOOL_AUTO ? edit.tool : null,
    productScene: isProductScene ? (edit.type as StudioProductScene) : null,
  };
  return { ...script, lines, brollSlots: [...others, slot], editedByUser: true };
}

/** The tool a scene will use: its own pick, else the planner's suggestion, else the default. */
export function sceneTool(slot: StudioBrollSlot | undefined, tools: StudioToolsResult | undefined): StudioGenerateTool | null {
  if (!slot || !tools) return null;
  const id =
    slot.tool ||
    tools.slots.find((s) => s.slotId === slot.id)?.suggestion?.toolId ||
    (tools.defaultTool !== STUDIO_TOOL_AUTO ? tools.defaultTool : null);
  return tools.tools.find((t) => t.id === id) ?? null;
}
