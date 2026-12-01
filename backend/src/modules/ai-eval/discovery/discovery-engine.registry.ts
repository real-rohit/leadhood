import { Injectable } from '@nestjs/common';
import type { DiscoveryEngine } from './discovery-eval.types.js';
import { TodayDiscoveryEngine } from './engines/today.engine.js';

/**
 * Discovery engines that can be scored on the discovery test set. Today's engine is built in;
 * engine v2 (package D3) calls register(engine) from its module's onModuleInit and is then scored
 * the same way from the web page, MCP or the CLI.
 */
@Injectable()
export class DiscoveryEngineRegistry {
  /**
   * Kept as a list and matched by id when asked: in a circular module graph Nest may hand over an
   * engine before its fields are set, so its id is only read at lookup time.
   */
  private readonly engines: DiscoveryEngine[] = [];

  constructor(today: TodayDiscoveryEngine) {
    this.register(today);
  }

  register(engine: DiscoveryEngine): void {
    if (!this.engines.includes(engine)) this.engines.push(engine);
  }

  get(id: string): DiscoveryEngine | undefined {
    // The last one registered with an id wins (an engine can be replaced).
    return [...this.engines].reverse().find((e) => e.id === id);
  }

  list(): Array<{ id: string; label: string }> {
    const seen = new Set<string>();
    return [...this.engines]
      .reverse()
      .filter((e) => !seen.has(e.id) && !!seen.add(e.id))
      .reverse()
      .map((e) => ({ id: e.id, label: e.label }));
  }
}
