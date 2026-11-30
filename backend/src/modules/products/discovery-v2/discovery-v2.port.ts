/**
 * The one place the search_products tool handler reaches discovery engine v2. Import-light on
 * purpose (types only): the handler is imported by the reply paths, and pulling the engine's
 * service graph into them would risk an import cycle. DiscoveryV2Module registers the engine here
 * on start; when nothing is registered (tests, scripts, the module not loaded) the handler keeps the
 * old engine.
 */
import type {
  DiscoveryV2Input,
  DiscoveryV2Result,
} from './discovery-v2.types.js';

export interface DiscoveryV2Engine {
  /** The org has engine v2 switched on (organizations.settings.discoveryV2.enabled). */
  isEnabled(organizationId: string): Promise<boolean>;
  /** Engine on, and whether a failed v2 search falls back to the old engine. */
  routing(
    organizationId: string,
  ): Promise<{ useV2: boolean; fallBack: boolean }>;
  search(input: DiscoveryV2Input): Promise<DiscoveryV2Result>;
  /** D4 reads photos for this org (photo / voice / video steps on): a photo with no words may go to v2. */
  photosByMedia?(organizationId: string): Promise<boolean>;
}

let engine: DiscoveryV2Engine | null = null;

export const discoveryV2Port = {
  register(e: DiscoveryV2Engine | null) {
    engine = e;
  },
  get(): DiscoveryV2Engine | null {
    return engine;
  },
};
