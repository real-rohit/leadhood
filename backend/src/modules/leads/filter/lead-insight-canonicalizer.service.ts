import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { leadInsightFieldClusters } from '../../../core/database/schema/index.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  FilterFieldDefinition,
  LeadFilterCatalog,
} from './lead-filter.types.js';

const CLUSTER_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          canonicalKey: {
            type: 'string',
            description:
              'Representative field key for the group — must be one of memberKeys',
          },
          label: {
            type: 'string',
            description: 'Short human-readable widget title',
          },
          memberKeys: {
            type: 'array',
            items: { type: 'string' },
            description: 'All field keys that mean the same thing',
          },
        },
        required: ['canonicalKey', 'label', 'memberKeys'],
      },
    },
    standaloneKeys: {
      type: 'array',
      items: { type: 'string' },
      description: 'Fields that should remain their own widget',
    },
  },
  required: ['groups', 'standaloneKeys'],
};

interface ClusterOutput {
  groups: Array<{
    canonicalKey: string;
    label: string;
    memberKeys: string[];
  }>;
  standaloneKeys: string[];
}

interface PersistedClusterPayload {
  fieldHash: string;
  fields: FilterFieldDefinition[];
}

/** Redis hot cache — no TTL; invalidated when field hash changes or row is deleted. */
const REDIS_KEY_PREFIX = 'lead_insight_cluster:';

/** Project/application context — must not merge into stone/product category widgets. */
const PROJECT_CONTEXT_KEYS = new Set([
  'property_type',
  'project_type',
  'projectType',
  'application',
  'applicationType',
  'application_type',
  'usage_type',
  'usageType',
]);

/** Product / material category keys. */
const PRODUCT_CATEGORY_KEYS = new Set([
  'productType',
  'product_type',
  'productTypeInterest',
  'productInterest',
  'material',
]);

function isProjectContextKey(key: string): boolean {
  return PROJECT_CONTEXT_KEYS.has(key);
}

function isProductCategoryKey(key: string): boolean {
  return PRODUCT_CATEGORY_KEYS.has(key);
}

@Injectable()
export class LeadInsightCanonicalizerService {
  private readonly logger = new Logger(LeadInsightCanonicalizerService.name);

  constructor(
    private readonly aiCore: AiCoreService,
    private readonly dbService: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  async canonicalizeForInsights(
    organizationId: string,
    fields: FilterFieldDefinition[],
  ): Promise<FilterFieldDefinition[]> {
    if (fields.length === 0) return [];

    const fieldHash = this.hashFields(fields);

    const fromRedis = await this.loadFromRedis(organizationId, fieldHash);
    if (fromRedis) {
      return this.splitProductProjectGroups(
        this.sanitizeClusterAliases(fromRedis),
      );
    }

    const fromDb = await this.loadFromDb(organizationId, fieldHash);
    if (fromDb) {
      const split = this.splitProductProjectGroups(
        this.sanitizeClusterAliases(fromDb),
      );
      await this.saveToRedis(organizationId, fieldHash, split);
      return split;
    }

    const byKey = new Map(fields.map((f) => [f.key, f]));
    let canonicalFields: FilterFieldDefinition[];

    try {
      canonicalFields = await this.clusterWithLlm(
        organizationId,
        fields,
        byKey,
      );
    } catch (error) {
      this.logger.warn(
        `Insight field clustering failed, using ungrouped fields: ${
          error instanceof Error ? error.message : error
        }`,
      );
      canonicalFields = fields.map((f) => ({
        ...f,
        aliases: [...(f.aliases || [])],
      }));
    }

    canonicalFields = this.splitProductProjectGroups(
      this.sanitizeClusterAliases(canonicalFields),
    );

    try {
      await this.persistCluster(organizationId, fieldHash, canonicalFields);
      await this.saveToRedis(organizationId, fieldHash, canonicalFields);
    } catch (error) {
      this.logger.error(
        `Failed to persist insight field clusters: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }

    return canonicalFields;
  }

  /**
   * Merge insight-cluster aliases into the filter catalog so NL / catalog
   * filters use the same key groups as Lead Intelligence widgets.
   * Applies the same split + sanitize as insight aggregation so product vs
   * project keys (and bad merges like colour_preference) stay aligned.
   */
  async enrichCatalogWithClusters(
    organizationId: string,
    catalog: LeadFilterCatalog,
  ): Promise<LeadFilterCatalog> {
    const clustered = await this.loadStoredClusters(organizationId);
    if (!clustered?.length) return catalog;

    const normalized = this.splitProductProjectGroups(
      this.sanitizeClusterAliases(clustered),
    );

    const fields = catalog.fields.map((f) => ({
      ...f,
      aliases: [...(f.aliases || [])],
    }));
    const byKey = new Map(fields.map((f) => [f.key, f]));

    for (const clusteredField of normalized) {
      const target = byKey.get(clusteredField.key);
      if (!target) {
        const added = {
          ...clusteredField,
          aliases: [...(clusteredField.aliases || [])],
        };
        fields.push(added);
        byKey.set(added.key, added);
        continue;
      }
      target.aliases = [
        ...new Set([
          ...(target.aliases || []),
          ...(clusteredField.aliases || []),
        ]),
      ];
      if (clusteredField.label?.trim()) {
        target.label = clusteredField.label.trim();
      }
    }

    return { ...catalog, fields };
  }

  /**
   * Drop known-bad alias merges where a "color" field was clustered with a
   * key that stores material/product names in production data.
   */
  sanitizeClusterAliases(
    fields: FilterFieldDefinition[],
  ): FilterFieldDefinition[] {
    const dropAliasFrom: Record<string, string[]> = {
      colorPreference: ['colour_preference'],
      colour_preference: [],
    };

    return fields.map((field) => {
      const drop = dropAliasFrom[field.key];
      if (!drop?.length) {
        return { ...field, aliases: [...(field.aliases || [])] };
      }
      return {
        ...field,
        aliases: (field.aliases || []).filter((a) => !drop.includes(a)),
      };
    });
  }

  /** Force re-cluster on next request (e.g. admin refresh). */
  async invalidate(organizationId: string): Promise<void> {
    await this.redis.del(this.redisKey(organizationId));
    await this.dbService.db
      .delete(leadInsightFieldClusters)
      .where(eq(leadInsightFieldClusters.organizationId, organizationId));
  }

  private redisKey(organizationId: string): string {
    return `${REDIS_KEY_PREFIX}${organizationId}`;
  }

  private async loadFromRedis(
    organizationId: string,
    fieldHash: string,
  ): Promise<FilterFieldDefinition[] | null> {
    try {
      const raw = await this.redis.get(this.redisKey(organizationId));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as PersistedClusterPayload;
      if (parsed.fieldHash !== fieldHash || !Array.isArray(parsed.fields)) {
        return null;
      }
      return parsed.fields;
    } catch {
      return null;
    }
  }

  private async saveToRedis(
    organizationId: string,
    fieldHash: string,
    fields: FilterFieldDefinition[],
  ): Promise<void> {
    try {
      const payload: PersistedClusterPayload = { fieldHash, fields };
      await this.redis.set(
        this.redisKey(organizationId),
        JSON.stringify(payload),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to cache insight clusters in Redis: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }

  private async loadFromDb(
    organizationId: string,
    fieldHash: string,
  ): Promise<FilterFieldDefinition[] | null> {
    const [row] = await this.dbService.db
      .select()
      .from(leadInsightFieldClusters)
      .where(eq(leadInsightFieldClusters.organizationId, organizationId))
      .limit(1);

    if (!row || row.fieldHash !== fieldHash) return null;
    return row.canonicalFields as FilterFieldDefinition[];
  }

  private async persistCluster(
    organizationId: string,
    fieldHash: string,
    canonicalFields: FilterFieldDefinition[],
  ): Promise<void> {
    await this.dbService.db
      .insert(leadInsightFieldClusters)
      .values({
        organizationId,
        fieldHash,
        canonicalFields,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: leadInsightFieldClusters.organizationId,
        set: {
          fieldHash,
          canonicalFields,
          updatedAt: new Date(),
        },
      });
  }

  private async clusterWithLlm(
    organizationId: string,
    fields: FilterFieldDefinition[],
    byKey: Map<string, FilterFieldDefinition>,
  ): Promise<FilterFieldDefinition[]> {
    const compact = fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      source: f.source,
      enumValues: f.enumValues?.slice(0, 12),
      description: f.description,
    }));

    const systemPrompt = `You cluster lead extraction fields for analytics widgets.

GOAL: Merge fields that capture the SAME business concept under different goal-schema names.
Example: "location", "customerCity", "city" → one Location group.
Example: "productType", "productTypeInterest", "product_type" → one Product Type group.
Example: "property_type", "project_type", "application" → one Project / Property Type group (home construction, renovation, commercial).

RULES:
- Use ONLY keys from the input list. Never invent keys.
- Each input key must appear EXACTLY ONCE — either in one group's memberKeys OR in standaloneKeys.
- Group only semantically equivalent fields (same meaning, different naming across processes).
- Do NOT group fields that merely share a data type.
- NEVER merge product category fields (Marble/Granite/productType/product_type) with project/application context fields (property_type/project_type = "New home construction", renovation, commercial).
- NEVER group or include identity/PII fields: name, email, phone, mobile, whatsapp number, customer name, contact name.
- Prefer the most general/canonical key as canonicalKey (e.g. "location" over "customerCity").
- Single-member groups are unnecessary — put unique fields in standaloneKeys instead.
- Groups need 2+ memberKeys.
- label should be short Title Case for UI (e.g. "Product Type", "Project Type", "Location", "Timeline").
- Do NOT wrap output in markdown.`;

    const prompt = `FIELDS TO CLUSTER:
${JSON.stringify(compact, null, 2)}

Return groups (merged widgets) and standaloneKeys (own widget each).`;

    const raw = await this.aiCore.generateStructured<ClusterOutput>(
      organizationId,
      'lead_insight_field_cluster',
      prompt,
      CLUSTER_OUTPUT_SCHEMA,
      systemPrompt,
      'low',
    );

    return this.buildCanonicalFields(raw, byKey);
  }

  private buildCanonicalFields(
    raw: ClusterOutput,
    byKey: Map<string, FilterFieldDefinition>,
  ): FilterFieldDefinition[] {
    const claimed = new Set<string>();
    const result: FilterFieldDefinition[] = [];

    for (const group of raw.groups || []) {
      const members = (group.memberKeys || []).filter((k) => byKey.has(k));
      if (members.length < 2) continue;

      const canonicalKey = byKey.has(group.canonicalKey)
        ? group.canonicalKey
        : members[0];
      const base = byKey.get(canonicalKey) || byKey.get(members[0])!;
      const aliases = [
        ...new Set([
          ...(base.aliases || []),
          ...members.filter((k) => k !== canonicalKey),
        ]),
      ];

      for (const key of members) claimed.add(key);

      result.push({
        ...base,
        key: canonicalKey,
        label: group.label?.trim() || base.label,
        aliases,
      });
    }

    for (const key of raw.standaloneKeys || []) {
      if (claimed.has(key) || !byKey.has(key)) continue;
      claimed.add(key);
      const field = byKey.get(key)!;
      result.push({ ...field, aliases: [...(field.aliases || [])] });
    }

    for (const field of byKey.values()) {
      if (claimed.has(field.key)) continue;
      result.push({ ...field, aliases: [...(field.aliases || [])] });
    }

    return result;
  }

  /**
   * Safety net: even if an old LLM cluster merged them, keep project-context
   * keys (e.g. property_type = "New home construction") out of product widgets.
   */
  splitProductProjectGroups(
    fields: FilterFieldDefinition[],
  ): FilterFieldDefinition[] {
    const result: FilterFieldDefinition[] = [];
    const emitted = new Set<string>();

    for (const field of fields) {
      const memberKeys = [field.key, ...(field.aliases || [])];
      const projectKeys = memberKeys.filter(isProjectContextKey);
      const productKeys = memberKeys.filter(isProductCategoryKey);
      const otherKeys = memberKeys.filter(
        (k) => !isProjectContextKey(k) && !isProductCategoryKey(k),
      );

      if (projectKeys.length === 0 || productKeys.length === 0) {
        if (!emitted.has(field.key)) {
          result.push({
            ...field,
            aliases: [...(field.aliases || [])],
          });
          emitted.add(field.key);
        }
        continue;
      }

      const productCanonical = productKeys.includes(field.key)
        ? field.key
        : productKeys[0];
      const projectCanonical = projectKeys[0];

      if (!emitted.has(productCanonical)) {
        result.push({
          ...field,
          key: productCanonical,
          label:
            field.label?.toLowerCase().includes('project') ||
            field.label?.toLowerCase().includes('property')
              ? 'Product Type'
              : field.label || 'Product Type',
          aliases: [
            ...new Set([
              ...productKeys.filter((k) => k !== productCanonical),
              ...otherKeys,
            ]),
          ],
        });
        emitted.add(productCanonical);
      }

      if (!emitted.has(projectCanonical)) {
        result.push({
          key: projectCanonical,
          source: field.source,
          type: field.type,
          label: 'Project Type',
          ops: field.ops,
          aliases: projectKeys.filter((k) => k !== projectCanonical),
        });
        emitted.add(projectCanonical);
      }
    }

    return result;
  }

  private async loadStoredClusters(
    organizationId: string,
  ): Promise<FilterFieldDefinition[] | null> {
    try {
      const raw = await this.redis.get(this.redisKey(organizationId));
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedClusterPayload;
        if (Array.isArray(parsed.fields) && parsed.fields.length > 0) {
          return parsed.fields;
        }
      }
    } catch {
      /* fall through to DB */
    }

    const [row] = await this.dbService.db
      .select()
      .from(leadInsightFieldClusters)
      .where(eq(leadInsightFieldClusters.organizationId, organizationId))
      .limit(1);

    if (!row?.canonicalFields) return null;
    return row.canonicalFields as FilterFieldDefinition[];
  }

  private hashFields(fields: FilterFieldDefinition[]): string {
    const payload = fields
      .map((f) => `${f.key}:${f.source}:${f.type}`)
      .sort()
      .join('|');
    return createHash('sha256').update(payload).digest('hex');
  }
}
