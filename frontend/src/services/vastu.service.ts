import type { FacadeSpec } from '@/components/vastu/lib/facade';
import api from '@/utils/api';
import { browserApiBase } from '@/lib/site-public';

export const VASTU_CONFIG_KEY = ['vastu', 'config'] as const;
export const VASTU_PROJECTS_KEY = ['vastu', 'projects'] as const;
export const vastuProjectKey = (id: string) => ['vastu', 'project', id] as const;

export type VastuConfig =
  | { enabled: false }
  | {
      enabled: true;
      /** Website-restricted browser key for Google Map Tiles (null = Esri imagery only). */
      mapsKey: string | null;
      roadsAvailable: boolean;
      aiAvailable: boolean;
      /** Vastu-only plan reading model, null = the org's photo reading model. */
      aiModel: string | null;
      defaultModel: string;
    };

export type VastuFlow = 'have' | 'build';
export type VastuStatus = 'draft' | 'final';

/** List-card data; the editor recomputes and sends it on every save. */
export type VastuSummary = {
  facing?: number | null;
  zone?: string | null;
  score?: number | null;
  issues?: number | null;
  sqft?: number | null;
  bhk?: number | null;
  /** Full vastu report, saved so MCP / AI tools can read it without the editor. */
  report?: VastuReport | null;
};

export type VastuReport = {
  /** Facing direction (8-way) and which plan side is the front. */
  facing: string;
  front: string;
  door: { bearing: number; zone: string; pada: string; effect: string; note: string } | null;
  rooms: { name: string; type: string; zone: string; verdict: string; effect: string | null; ideal: string; tip: string }[];
  issues: { title: string; fix: string; severe: boolean }[];
};

export type VastuProjectListItem = {
  id: string;
  name: string;
  flow: VastuFlow;
  status: VastuStatus;
  summary: VastuSummary;
  thumbnailKey: string | null;
  lat: number | null;
  lng: number | null;
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VastuProject = VastuProjectListItem & {
  state: Record<string, unknown>;
  planImageKey: string | null;
  floorImageKeys: string[];
  updatedBy: string | null;
  /** Public read-only link token (/vastu/view/{token}); null = not shared. */
  shareToken?: string | null;
};

/** What a share link shows (no login): storage keys are removed from `state`. */
export type VastuPublicProject = {
  name: string;
  flow: VastuFlow;
  state: Record<string, unknown>;
  summary: VastuSummary;
};

/** Thrown by `VastuService.publicView` with the HTTP status (404 = link not valid or sharing stopped). */
export class VastuPublicError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Share link request failed (${status})`);
    this.status = status;
  }
}

export type VastuProjectPatch = {
  version: number;
  name?: string;
  status?: VastuStatus;
  flow?: VastuFlow;
  state?: Record<string, unknown>;
  summary?: VastuSummary;
  lat?: number | null;
  lng?: number | null;
};

export type VastuImageKind = 'plan' | 'floor' | 'thumb';
export type VastuFloorName = 'ground' | 'first' | 'second' | 'third' | 'terrace' | 'basement';

/** Google nearestRoads answer, passed through by the backend. */
export type VastuRoadsResponse = {
  snappedPoints: Array<{
    originalIndex?: number;
    placeId: string;
    location: { latitude: number; longitude: number };
  }>;
};

/** One message of the Vastu AI agent chat (OpenAI-style; tool results go back as role "tool"). */
export type VastuAgentToolCall = { id: string; type: 'function'; function: { name: string; arguments: string }; providerMetadata?: Record<string, unknown> };
export type VastuAgentMessage = { role: 'user' | 'assistant' | 'tool'; content: string | null; name?: string; tool_call_id?: string; tool_calls?: VastuAgentToolCall[] };

export type VastuModel = { value: string; name: string };

export type VastuStoneProduct = { id: string; name: string; images: string[]; categoryName?: string | null; metadata?: Record<string, unknown> };

/** GET /vastu/rates: only the items found inside sane ranges are present. */
export interface VastuLocalRates {
  place: { city: string; district: string | null; state: string };
  /** YYYY-MM-DD the prices were looked up. */
  asOf: string;
  rates: Partial<Record<'brick' | 'cement' | 'sand' | 'aggregate' | 'steel' | 'plaster' | 'paint' | 'labour', number>>;
  /** Shown only: vitrified tile ₹/sq ft, FR wire 1.5 sq mm ₹ per 90 m coil. */
  extras: { tile?: number; wire?: number };
  /** Local turnkey construction ₹ per sq ft built-up. */
  perSqft: { basic: number | null; standard: number | null; premium: number | null };
  cementBrand: string | null;
  sources: Array<{ title: string; url: string }>;
  model: string;
  cached: boolean;
}

export const VastuService = {
  config: () => api.get<VastuConfig>('/vastu/config'),

  list: (params: { search?: string; cursor?: string } = {}) =>
    api.get<{ items: VastuProjectListItem[]; nextCursor: string | null }>('/vastu/projects', params),
  get: (id: string) => api.get<VastuProject>(`/vastu/projects/${id}`),
  create: (data: { name: string; flow: VastuFlow; state?: Record<string, unknown>; lat?: number; lng?: number }) =>
    api.post<VastuProject>('/vastu/projects', data),
  /** Autosave. A stale `version` gives 409; read the newer row with `get`. */
  update: (id: string, patch: VastuProjectPatch) => api.patch<VastuProject>(`/vastu/projects/${id}`, patch),
  duplicate: (id: string) => api.post<VastuProject>(`/vastu/projects/${id}/duplicate`),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/vastu/projects/${id}`),
  uploadImage: (id: string, data: { kind: VastuImageKind; index?: number; imageBase64: string }) =>
    api.post<{ key: string }>(`/vastu/projects/${id}/images`, data),

  readPlan: (data: { imageBase64: string; floor?: VastuFloorName; zoomed?: boolean }) =>
    api.post<{ result: Record<string, any>; model: string }>('/vastu/read-plan', data, { timeout: 150_000 }),

  /** Vastu AI agent: one turn — its reply and/or the tools it wants run on the project. */
  agent: (messages: VastuAgentMessage[], context: string) =>
    api.post<{ text: string; toolCalls: VastuAgentToolCall[] }>('/vastu/agent', { messages, context }, { timeout: 120_000 }),

  /** A photo attached in the agent chat → one line saying what it shows, for the agent. */
  agentPhoto: (imageBase64: string) =>
    api.post<{ kind: string; note: string }>('/vastu/agent/photo', { imageBase64 }, { timeout: 90_000 }),

  roads: (points: Array<{ lat: number; lng: number }>) =>
    api.get<VastuRoadsResponse>('/vastu/roads', {
      points: points.map((p) => `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`).join('|'),
    }),
  geocode: (q: string) =>
    api.get<{ results: Array<{ address: string; lat: number; lng: number }> }>('/vastu/geocode', { q }),

  /** Today's local market rates for the plot's city (AI + web search, cached 7 days per city), in builder `Rates` units. */
  localRates: (lat: number, lng: number) => api.get<VastuLocalRates>('/vastu/rates', { lat, lng }, { timeout: 150_000 }),

  /** A furniture photo rebuilt by the AI as 3D parts (see lib/furniture.ts CustomModel). */
  /** A north-up satellite square around the plot → roads / trees / parks / empty plots (0–1000 image points). */
  readSurroundings: (imageBase64: string, metres: number) =>
    api.post<{ surroundings: { roads: { pts: [number, number][]; width: number; kind: 'main' | 'street' | 'lane' }[]; trees: [number, number][]; parks: [number, number][][]; emptyPlots: [number, number][][] } }>(
      '/vastu/read-surroundings', { imageBase64, metres }, { timeout: 150_000 }),
  /** A photo of a house front → facade spec ("make it like this photo"). */
  readFacade: (imageBase64: string) =>
    api.post<{ facade: FacadeSpec; model: string }>('/vastu/read-facade', { imageBase64 }, { timeout: 150_000 }),
  readObject: (imageBase64: string) =>
    api.post<{ kind: string; label: string; wall: boolean; size: { w: number; d: number; h: number }; parts: unknown[]; model: string }>(
      '/vastu/read-object', { imageBase64 }, { timeout: 150_000 }),
  /** Real material textures for a photo-made object (Nano Banana; up to 3, each one image call). */
  /** "See this stone in my room": a room photo with its floor / wall / counter changed to a stone (image model). */
  roomStone: (body: { imageBase64: string; swatchBase64: string; stoneName: string; surface: 'floor' | 'wall' | 'counter'; finish: 'polished' | 'matt' }) =>
    api.post<{ mime: string; data: string }>('/vastu/room-stone', body, { timeout: 150_000 }),
  /** Photoreal photo of a 3D view (image model from a screenshot); stored in the project. */
  makeRender: (projectId: string, imageBase64: string, notes: string, light: 'day' | 'evening') =>
    api.post<{ key: string; mime: string; data: string }>('/vastu/render', { projectId, imageBase64, notes, light }),
  makeTextures: (projectId: string, imageBase64: string, materials: string[], colors: string[]) =>
    api.post<{ textures: { material: string; key: string }[] }>('/vastu/object-textures', { projectId, imageBase64, materials, colors }, { timeout: 240_000 }),
  /** A catalog product photo as a texture for the 3D view (base64 JPEG). */
  /** Seamless floor texture of a catalog stone (AI-made once per product photo; `ai: false` = middle of the photo). */
  texture: (productId: string, i = 0) => api.get<{ mime: string; data: string; ai?: boolean }>(`/vastu/texture/${productId}`, { i }),
  /** Stones from the catalog for the floor picker (products list, light version). */
  stones: (params: { search?: string; categoryName?: string; page?: number }) =>
    api.get<{ items: VastuStoneProduct[]; total: number }>('/products', { ...params, lite: true, limit: 40, isActive: true }),

  /** Public read-only link: creates the token once, then returns the same one. */
  share: (id: string) => api.post<{ token: string }>(`/vastu/projects/${id}/share`),
  unshare: (id: string) => api.delete<{ ok: boolean }>(`/vastu/projects/${id}/share`),
  /** The shared project, for the no-login page. Plain fetch: no auth header, no login redirect on errors. */
  publicView: async (token: string): Promise<VastuPublicProject> => {
    const res = await fetch(`${browserApiBase()}/vastu/public/${encodeURIComponent(token)}`, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
    });
    if (!res.ok) throw new VastuPublicError(res.status);
    return (await res.json()) as VastuPublicProject;
  },

  models: () => api.get<VastuModel[]>('/vastu/models'),
  updateSettings: (aiModel: string | null) => api.patch<{ aiModel: string | null }>('/vastu/settings', { aiModel }),
};
