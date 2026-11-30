import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { eq, and, sql } from 'drizzle-orm';
import {
  businessProfiles,
  pricingRules,
  escalationRules,
  negotiationRules,
  objectionPlaybooks,
  customIntents,
} from '../../core/database/schema/business_rules.js';
import { UpsertObjectionPlaybookDto } from './dto/objection-playbook.dto.js';
import { UpsertNegotiationRuleDto } from './dto/negotiation-rule.dto.js';
import { UpsertBusinessProfileDto } from './dto/business-profile.dto.js';
import { saveBusinessProfile } from '../../shared/utils/business-profile.util.js';
import {
  CreatePricingRuleDto,
  UpdatePricingRuleDto,
} from './dto/pricing-rule.dto.js';

import {
  CreateEscalationRuleDto,
  UpdateEscalationRuleDto,
} from './dto/escalation-rule.dto.js';
import {
  CreateCustomIntentDto,
  UpdateCustomIntentDto,
} from './dto/custom-intent.dto.js';

@Injectable()
export class BusinessRulesService {
  constructor(private readonly db: DatabaseService) {}

  // --- Business Profile ---
  async getBusinessProfile(organizationId: string) {
    const profile = await this.db.db.query.businessProfiles.findFirst({
      where: eq(businessProfiles.organizationId, organizationId),
    });
    return profile || null;
  }

  async upsertBusinessProfile(
    organizationId: string,
    dto: UpsertBusinessProfileDto,
  ) {
    return saveBusinessProfile(this.db.db, organizationId, dto);
  }

  // --- Pricing Rules ---
  async listPricingRules(organizationId: string) {
    return this.db.db.query.pricingRules.findMany({
      where: eq(pricingRules.organizationId, organizationId),
    });
  }

  async createPricingRule(organizationId: string, dto: CreatePricingRuleDto) {
    const [created] = await this.db.db
      .insert(pricingRules)
      .values({
        organizationId,
        ...dto,
        discountPercentage: dto.discountPercentage
          ? dto.discountPercentage.toString()
          : null,
        discountAmount: dto.discountAmount
          ? dto.discountAmount.toString()
          : null,
        minimumPrice: dto.minimumPrice ? dto.minimumPrice.toString() : null,
      })
      .returning();
    return created;
  }

  async updatePricingRule(
    organizationId: string,
    id: string,
    dto: UpdatePricingRuleDto,
  ) {
    const [updated] = await this.db.db
      .update(pricingRules)
      .set({
        ...dto,
        discountPercentage: dto.discountPercentage
          ? dto.discountPercentage.toString()
          : undefined,
        discountAmount: dto.discountAmount
          ? dto.discountAmount.toString()
          : undefined,
        minimumPrice: dto.minimumPrice
          ? dto.minimumPrice.toString()
          : undefined,
        version: sql`${pricingRules.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(pricingRules.id, id),
          eq(pricingRules.organizationId, organizationId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundException('Pricing rule not found');
    return updated;
  }

  async deletePricingRule(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(pricingRules)
      .where(
        and(
          eq(pricingRules.id, id),
          eq(pricingRules.organizationId, organizationId),
        ),
      )
      .returning();
    if (!deleted) throw new NotFoundException('Pricing rule not found');
    return deleted;
  }

  // --- Escalation Rules ---
  async listEscalationRules(organizationId: string) {
    return this.db.db.query.escalationRules.findMany({
      where: eq(escalationRules.organizationId, organizationId),
    });
  }

  async createEscalationRule(
    organizationId: string,
    dto: CreateEscalationRuleDto,
  ) {
    const [created] = await this.db.db
      .insert(escalationRules)
      .values({
        organizationId,
        ...dto,
      })
      .returning();
    return created;
  }

  async updateEscalationRule(
    organizationId: string,
    id: string,
    dto: UpdateEscalationRuleDto,
  ) {
    const [updated] = await this.db.db
      .update(escalationRules)
      .set({
        ...dto,
        version: sql`${escalationRules.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(escalationRules.id, id),
          eq(escalationRules.organizationId, organizationId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundException('Escalation rule not found');
    return updated;
  }

  async deleteEscalationRule(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(escalationRules)
      .where(
        and(
          eq(escalationRules.id, id),
          eq(escalationRules.organizationId, organizationId),
        ),
      )
      .returning();
    if (!deleted) throw new NotFoundException('Escalation rule not found');
    return deleted;
  }

  // --- Negotiation Rules ---
  async getNegotiationRule(organizationId: string) {
    const rule = await this.db.db.query.negotiationRules.findFirst({
      where: eq(negotiationRules.organizationId, organizationId),
    });
    return rule || null;
  }

  async upsertNegotiationRule(
    organizationId: string,
    dto: UpsertNegotiationRuleDto,
  ) {
    const existing = await this.getNegotiationRule(organizationId);

    const payload = {
      ...dto,
      maxDiscountPercent:
        dto.maxDiscountPercent !== undefined
          ? dto.maxDiscountPercent.toString()
          : undefined,
      autoApprovalDiscountPercent:
        dto.autoApprovalDiscountPercent !== undefined
          ? dto.autoApprovalDiscountPercent.toString()
          : undefined,
      approvalRequiredAmount:
        dto.approvalRequiredAmount !== undefined
          ? dto.approvalRequiredAmount.toString()
          : undefined,
    };

    if (existing) {
      const [updated] = await this.db.db
        .update(negotiationRules)
        .set({
          ...payload,
          version: sql`${negotiationRules.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(negotiationRules.organizationId, organizationId))
        .returning();
      return updated;
    } else {
      const [created] = await this.db.db
        .insert(negotiationRules)
        .values({
          organizationId,
          ...payload,
        })
        .returning();
      return created;
    }
  }

  // --- Objection Playbooks ---
  async listObjectionPlaybooks(organizationId: string) {
    return this.db.db.query.objectionPlaybooks.findMany({
      where: eq(objectionPlaybooks.organizationId, organizationId),
    });
  }

  async upsertObjectionPlaybook(
    organizationId: string,
    dto: UpsertObjectionPlaybookDto,
  ) {
    const existing = await this.db.db.query.objectionPlaybooks.findFirst({
      where: and(
        eq(objectionPlaybooks.organizationId, organizationId),
        eq(objectionPlaybooks.objectionType, dto.objectionType),
      ),
    });

    // Check if it's a default type being overridden
    const defaultTypes = [
      'PRICE',
      'TRUST',
      'TIMING',
      'COMPETITOR',
      'FEATURE',
      'AUTHORITY',
      'NONE',
    ];
    const isCustom = !defaultTypes.includes(dto.objectionType);

    if (existing) {
      const [updated] = await this.db.db
        .update(objectionPlaybooks)
        .set({
          ...dto,
          version: sql`${objectionPlaybooks.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(objectionPlaybooks.id, existing.id))
        .returning();
      return updated;
    } else {
      const [created] = await this.db.db
        .insert(objectionPlaybooks)
        .values({
          organizationId,
          ...dto,
          isCustom,
        })
        .returning();
      return created;
    }
  }

  async deleteObjectionPlaybook(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(objectionPlaybooks)
      .where(
        and(
          eq(objectionPlaybooks.id, id),
          eq(objectionPlaybooks.organizationId, organizationId),
        ),
      )
      .returning();
    if (!deleted) throw new NotFoundException('Objection playbook not found');
    return deleted;
  }

  // --- Custom Intents ---
  async listCustomIntents(organizationId: string) {
    return this.db.db.query.customIntents.findMany({
      where: eq(customIntents.organizationId, organizationId),
      orderBy: (intents, { desc }) => [desc(intents.createdAt)],
    });
  }

  async createCustomIntent(organizationId: string, dto: CreateCustomIntentDto) {
    const [created] = await this.db.db
      .insert(customIntents)
      .values({
        organizationId,
        ...dto,
      })
      .returning();
    return created;
  }

  async updateCustomIntent(
    organizationId: string,
    id: string,
    dto: UpdateCustomIntentDto,
  ) {
    const [updated] = await this.db.db
      .update(customIntents)
      .set({
        ...dto,
        version: sql`${customIntents.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(customIntents.id, id),
          eq(customIntents.organizationId, organizationId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundException('Custom intent not found');
    return updated;
  }

  async deleteCustomIntent(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(customIntents)
      .where(
        and(
          eq(customIntents.id, id),
          eq(customIntents.organizationId, organizationId),
        ),
      )
      .returning();
    if (!deleted) throw new NotFoundException('Custom intent not found');
    return deleted;
  }

  async seedCustomIntents(organizationId: string) {
    const profile = await this.getBusinessProfile(organizationId);
    const industry = profile?.industry || 'other';

    let defaults: Array<{
      intentName: string;
      scoreWeight: number;
      description: string;
    }> = [];

    if (industry.includes('stone') || industry.includes('marble')) {
      defaults = [
        {
          intentName: 'FACTORY_VISIT',
          scoreWeight: 30,
          description:
            'Customer wants to visit the factory or manufacturing unit physically.',
        },
        {
          intentName: 'BOOKING_INQUIRY',
          scoreWeight: 25,
          description: 'Customer wants to book an order or block material.',
        },
        {
          intentName: 'SAMPLE_REQUEST',
          scoreWeight: 15,
          description: 'Customer is asking for physical samples to be sent.',
        },
        {
          intentName: 'PRICE_INQUIRY',
          scoreWeight: 15,
          description:
            'Customer is asking for the price or quote for the material.',
        },
      ];
    } else if (industry.includes('jewelry')) {
      defaults = [
        {
          intentName: 'CUSTOMIZATION_REQUEST',
          scoreWeight: 25,
          description:
            'Customer wants to customize a design or make a custom piece.',
        },
        {
          intentName: 'STORE_VISIT',
          scoreWeight: 30,
          description:
            'Customer wants to visit the physical store to try on jewelry.',
        },
        {
          intentName: 'PRICE_INQUIRY',
          scoreWeight: 15,
          description: 'Customer is asking for the price of a specific piece.',
        },
      ];
    } else if (industry.includes('real_estate')) {
      defaults = [
        {
          intentName: 'SITE_VISIT',
          scoreWeight: 35,
          description:
            'Customer wants to physically visit the property or site.',
        },
        {
          intentName: 'FLOOR_PLAN_REQUEST',
          scoreWeight: 20,
          description:
            'Customer is asking for the floor plan or layout details.',
        },
        {
          intentName: 'FINANCE_INQUIRY',
          scoreWeight: 20,
          description:
            'Customer is asking about EMI, home loans, or payment plans.',
        },
        {
          intentName: 'PRICE_INQUIRY',
          scoreWeight: 15,
          description:
            'Customer is asking for the total price or budget matching.',
        },
      ];
    } else {
      // generic SaaS or other
      defaults = [
        {
          intentName: 'DEMO_REQUEST',
          scoreWeight: 30,
          description: 'Customer wants to schedule a product demo or call.',
        },
        {
          intentName: 'PRICE_INQUIRY',
          scoreWeight: 20,
          description: 'Customer wants to know the pricing or plans.',
        },
        {
          intentName: 'CONTRACT_DISCUSSION',
          scoreWeight: 20,
          description:
            'Customer is discussing contract terms or legal agreements.',
        },
        {
          intentName: 'TECHNICAL_SUPPORT',
          scoreWeight: 5,
          description:
            'Customer needs help using the product or reports a bug.',
        },
      ];
    }

    if (defaults.length > 0) {
      const values = defaults.map((d) => ({
        organizationId,
        intentName: d.intentName,
        scoreWeight: d.scoreWeight,
        description: d.description,
      }));
      await this.db.db.insert(customIntents).values(values);
    }

    return this.listCustomIntents(organizationId);
  }
}
