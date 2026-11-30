import { Injectable } from '@nestjs/common';
import { LeadFilterParserService } from './lead-filter-parser.service.js';
import { LeadFilterCatalogService } from './lead-filter-catalog.service.js';
import { LeadInsightCanonicalizerService } from './lead-insight-canonicalizer.service.js';
import { LeadsService } from '../leads.service.js';
import { LeadQueryDto } from '../dto/lead-query.dto.js';
import { RequestScope } from '../../../core/auth/rbac/scope.util.js';
import {
  LeadFilterCatalog,
  ParsedLeadFilterResult,
} from './lead-filter.types.js';

@Injectable()
export class LeadFilterService {
  constructor(
    private readonly parserService: LeadFilterParserService,
    private readonly catalogService: LeadFilterCatalogService,
    private readonly canonicalizerService: LeadInsightCanonicalizerService,
    private readonly leadsService: LeadsService,
  ) {}

  async getCatalog(organizationId: string): Promise<LeadFilterCatalog> {
    const catalog = await this.catalogService.buildCatalog(organizationId);
    return this.canonicalizerService.enrichCatalogWithClusters(
      organizationId,
      catalog,
    );
  }

  async parseQuery(
    organizationId: string,
    query: string,
  ): Promise<ParsedLeadFilterResult> {
    return this.parserService.parseNaturalLanguageQuery(organizationId, query);
  }

  async searchWithNaturalLanguage(
    organizationId: string,
    naturalLanguageQuery: string,
    pagination: Pick<LeadQueryDto, 'page' | 'limit' | 'sortBy' | 'sortOrder'>,
    scope?: RequestScope,
  ) {
    const parsed = await this.parseQuery(organizationId, naturalLanguageQuery);

    const result = await this.leadsService.findAll(
      organizationId,
      {
        ...pagination,
        filters: JSON.stringify({
          filters: parsed.filterSpec.filters,
          logic: parsed.filterSpec.logic,
        }),
      },
      scope,
    );

    return {
      ...parsed,
      ...result,
    };
  }
}
