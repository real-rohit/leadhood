/**
 * AI video providers of the Video Studio. The module registers STUDIO_VIDEO_PROVIDERS as
 * providers and exports StudioVideoProviderRegistry; it needs AiModule (AiCoreService) and
 * ConnectedAppsModule (McpAppClient, for HeyGen) among its imports.
 */

import { FalVideoProvider } from './fal.provider.js';
import { FlowVideoProvider } from './flow.provider.js';
import { HeygenVideoProvider } from './heygen.provider.js';
import { HeygenPlatformClient } from './heygen-platform.client.js';
import { HiggsfieldVideoProvider } from './higgsfield.provider.js';
import { MockVideoProvider } from './mock.provider.js';
import { ReplicateVideoProvider } from './replicate.provider.js';
import { RunwayVideoProvider } from './runway.provider.js';
import { VeoVideoProvider } from './veo.provider.js';
import { StudioVideoProviderRegistry } from './video-provider.registry.js';

export const STUDIO_VIDEO_PROVIDERS = [
  VeoVideoProvider,
  FalVideoProvider,
  ReplicateVideoProvider,
  RunwayVideoProvider,
  HiggsfieldVideoProvider,
  HeygenVideoProvider,
  HeygenPlatformClient,
  FlowVideoProvider,
  MockVideoProvider,
  StudioVideoProviderRegistry,
];

export {
  HeygenPlatformClient,
  FalVideoProvider,
  FlowVideoProvider,
  HeygenVideoProvider,
  HiggsfieldVideoProvider,
  MockVideoProvider,
  ReplicateVideoProvider,
  RunwayVideoProvider,
  StudioVideoProviderRegistry,
  VeoVideoProvider,
};
export {
  STUDIO_VIDEO_FALLBACK_ORDER,
  STUDIO_VIDEO_PROVIDER_ORDER,
  type StudioVideoChoice,
  type StudioVideoNeed,
  type StudioVideoResolution,
} from './video-provider.registry.js';
export {
  discardProviderVideo,
  type StudioVideoFile,
  type StudioVideoPollResult,
  type StudioVideoProvider,
  type StudioVideoReferenceImage,
  type StudioVideoStartRequest,
  type StudioVideoStartResult,
} from './video-provider.interface.js';
export {
  estimateModelUsd,
  findModelSpec,
  modelMismatch,
  snapModelSeconds,
  VIDEO_MODEL_SPECS,
  VIDEO_PROVIDER_LABELS,
  type StudioVideoModelSpec,
} from './price-table.js';
