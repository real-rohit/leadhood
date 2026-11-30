import { relations } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { organizationMemberships } from './organization_memberships.js';
import { refreshTokens } from './auth.js';
import { invitations } from './invitations.js';
import { auditLogs } from './audit_logs.js';
import { conversations, messages } from './conversations.js';
import {
  leads,
  leadActivities,
  leadNotes,
  leadProducts,
  leadEnquiries,
} from './leads.js';
import { tasks } from './tasks.js';
import { notifications } from './notifications.js';
import {
  productCategories,
  products,
  productMedia,
  catalogs,
  catalogProducts,
} from './products.js';
import { whatsappInstances } from './whatsapp.js';
import {
  businessProfiles,
  pricingRules,
  escalationRules,
} from './business_rules.js';
import {
  aiBehaviorRules,
  aiLearningReviews,
  aiDecisionTraces,
} from './ai_training.js';
import { coachingSessions, coachingMessages } from './coaching.js';
import {
  nurtureSegments,
  nurtureIntents,
  nurtureEngagementStatuses,
  nurtureChannelSettings,
  nurturePlaybooks,
} from './nurture.js';


export const organizationsRelations = relations(
  organizations,
  ({ one, many }) => ({
    users: many(users),
    memberships: many(organizationMemberships),
    conversations: many(conversations),
    leads: many(leads),
    tasks: many(tasks),
    notifications: many(notifications),
    products: many(products),
    productCategories: many(productCategories),
    catalogs: many(catalogs),
    invitations: many(invitations),
    auditLogs: many(auditLogs),
    whatsappInstances: many(whatsappInstances),
    businessProfile: one(businessProfiles),
    pricingRules: many(pricingRules),
    escalationRules: many(escalationRules),
    aiBehaviorRules: many(aiBehaviorRules),
    aiLearningReviews: many(aiLearningReviews),
    aiDecisionTraces: many(aiDecisionTraces),
    coachingSessions: many(coachingSessions),
  }),
);

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(organizationMemberships),
  refreshTokens: many(refreshTokens),
  assignedConversations: many(conversations),
  assignedTasks: many(tasks),
  notifications: many(notifications),
  invitationsSent: many(invitations),
  auditLogs: many(auditLogs),
}));

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, {
    fields: [refreshTokens.userId],
    references: [users.id],
  }),
}));

export const organizationMembershipsRelations = relations(
  organizationMemberships,
  ({ one }) => ({
    user: one(users, {
      fields: [organizationMemberships.userId],
      references: [users.id],
    }),
    organization: one(organizations, {
      fields: [organizationMemberships.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const conversationsRelations = relations(
  conversations,
  ({ one, many }) => ({
    organization: one(organizations, {
      fields: [conversations.organizationId],
      references: [organizations.id],
    }),
    assignedUser: one(users, {
      fields: [conversations.assignedUserId],
      references: [users.id],
    }),
    messages: many(messages),
    aiDecisionTraces: many(aiDecisionTraces),
  }),
);

export const messagesRelations = relations(messages, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [messages.organizationId],
    references: [organizations.id],
  }),
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  aiDecisionTraces: many(aiDecisionTraces),
  coachingSessions: many(coachingSessions),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [leads.organizationId],
    references: [organizations.id],
  }),
  assignedUser: one(users, {
    fields: [leads.assignedUserId],
    references: [users.id],
  }),
  conversation: one(conversations, {
    fields: [leads.conversationId],
    references: [conversations.id],
  }),
  tasks: many(tasks),
  activities: many(leadActivities),
  notes: many(leadNotes),
  leadProducts: many(leadProducts),
  leadEnquiries: many(leadEnquiries),
  segment: one(nurtureSegments, {
    fields: [leads.segmentId],
    references: [nurtureSegments.id],
  }),
  engagementStatus: one(nurtureEngagementStatuses, {
    fields: [leads.engagementStatusId],
    references: [nurtureEngagementStatuses.id],
  }),
}));

export const leadActivitiesRelations = relations(leadActivities, ({ one }) => ({
  organization: one(organizations, {
    fields: [leadActivities.organizationId],
    references: [organizations.id],
  }),
  lead: one(leads, {
    fields: [leadActivities.leadId],
    references: [leads.id],
  }),
  performedBy: one(users, {
    fields: [leadActivities.performedById],
    references: [users.id],
  }),
}));

export const leadNotesRelations = relations(leadNotes, ({ one }) => ({
  organization: one(organizations, {
    fields: [leadNotes.organizationId],
    references: [organizations.id],
  }),
  lead: one(leads, {
    fields: [leadNotes.leadId],
    references: [leads.id],
  }),
  createdBy: one(users, {
    fields: [leadNotes.createdById],
    references: [users.id],
  }),
}));

export const leadProductsRelations = relations(leadProducts, ({ one }) => ({
  organization: one(organizations, {
    fields: [leadProducts.organizationId],
    references: [organizations.id],
  }),
  lead: one(leads, {
    fields: [leadProducts.leadId],
    references: [leads.id],
  }),
  product: one(products, {
    fields: [leadProducts.productId],
    references: [products.id],
  }),
}));

export const leadEnquiriesRelations = relations(leadEnquiries, ({ one }) => ({
  organization: one(organizations, {
    fields: [leadEnquiries.organizationId],
    references: [organizations.id],
  }),
  lead: one(leads, {
    fields: [leadEnquiries.leadId],
    references: [leads.id],
  }),
  product: one(products, {
    fields: [leadEnquiries.productId],
    references: [products.id],
  }),
  suggestedProduct: one(products, {
    fields: [leadEnquiries.suggestedProductId],
    references: [products.id],
  }),
  reviewedBy: one(users, {
    fields: [leadEnquiries.reviewedById],
    references: [users.id],
  }),
}));

export const tasksRelations = relations(tasks, ({ one }) => ({
  organization: one(organizations, {
    fields: [tasks.organizationId],
    references: [organizations.id],
  }),
  assignedTo: one(users, {
    fields: [tasks.assignedToId],
    references: [users.id],
  }),
  lead: one(leads, {
    fields: [tasks.leadId],
    references: [leads.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  organization: one(organizations, {
    fields: [notifications.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));

export const productCategoriesRelations = relations(
  productCategories,
  ({ one, many }) => ({
    organization: one(organizations, {
      fields: [productCategories.organizationId],
      references: [organizations.id],
    }),
    products: many(products),
  }),
);

export const productsRelations = relations(products, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [products.organizationId],
    references: [organizations.id],
  }),
  category: one(productCategories, {
    fields: [products.categoryId],
    references: [productCategories.id],
  }),
  media: many(productMedia),
  catalogProducts: many(catalogProducts),
  pricingRules: many(pricingRules),
}));

export const productMediaRelations = relations(productMedia, ({ one }) => ({
  organization: one(organizations, {
    fields: [productMedia.organizationId],
    references: [organizations.id],
  }),
  product: one(products, {
    fields: [productMedia.productId],
    references: [products.id],
  }),
}));

export const catalogsRelations = relations(catalogs, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [catalogs.organizationId],
    references: [organizations.id],
  }),
  catalogProducts: many(catalogProducts),
}));

export const catalogProductsRelations = relations(
  catalogProducts,
  ({ one }) => ({
    catalog: one(catalogs, {
      fields: [catalogProducts.catalogId],
      references: [catalogs.id],
    }),
    product: one(products, {
      fields: [catalogProducts.productId],
      references: [products.id],
    }),
  }),
);

export const invitationsRelations = relations(invitations, ({ one }) => ({
  organization: one(organizations, {
    fields: [invitations.organizationId],
    references: [organizations.id],
  }),
  invitedBy: one(users, {
    fields: [invitations.invitedBy],
    references: [users.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  organization: one(organizations, {
    fields: [auditLogs.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [auditLogs.userId],
    references: [users.id],
  }),
}));

export const whatsappInstancesRelations = relations(
  whatsappInstances,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [whatsappInstances.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const businessProfilesRelations = relations(
  businessProfiles,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [businessProfiles.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const pricingRulesRelations = relations(pricingRules, ({ one }) => ({
  organization: one(organizations, {
    fields: [pricingRules.organizationId],
    references: [organizations.id],
  }),
  product: one(products, {
    fields: [pricingRules.productId],
    references: [products.id],
  }),
}));

export const escalationRulesRelations = relations(
  escalationRules,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [escalationRules.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const aiBehaviorRulesRelations = relations(
  aiBehaviorRules,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [aiBehaviorRules.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const aiLearningReviewsRelations = relations(
  aiLearningReviews,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [aiLearningReviews.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const aiDecisionTracesRelations = relations(
  aiDecisionTraces,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [aiDecisionTraces.organizationId],
      references: [organizations.id],
    }),
    conversation: one(conversations, {
      fields: [aiDecisionTraces.conversationId],
      references: [conversations.id],
    }),
    message: one(messages, {
      fields: [aiDecisionTraces.messageId],
      references: [messages.id],
    }),
  }),
);

export const coachingSessionsRelations = relations(
  coachingSessions,
  ({ one, many }) => ({
    organization: one(organizations, {
      fields: [coachingSessions.organizationId],
      references: [organizations.id],
    }),
    relatedMessage: one(messages, {
      fields: [coachingSessions.relatedMessageId],
      references: [messages.id],
    }),
    messages: many(coachingMessages),
  }),
);

export const coachingMessagesRelations = relations(
  coachingMessages,
  ({ one }) => ({
    session: one(coachingSessions, {
      fields: [coachingMessages.sessionId],
      references: [coachingSessions.id],
    }),
  }),
);

export const nurtureSegmentsRelations = relations(nurtureSegments, ({ one }) => ({
  organization: one(organizations, {
    fields: [nurtureSegments.organizationId],
    references: [organizations.id],
  }),
}));

export const nurtureIntentsRelations = relations(nurtureIntents, ({ one }) => ({
  organization: one(organizations, {
    fields: [nurtureIntents.organizationId],
    references: [organizations.id],
  }),
}));

export const nurtureEngagementStatusesRelations = relations(
  nurtureEngagementStatuses,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [nurtureEngagementStatuses.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const nurtureChannelSettingsRelations = relations(
  nurtureChannelSettings,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [nurtureChannelSettings.organizationId],
      references: [organizations.id],
    }),
  }),
);

export const nurturePlaybooksRelations = relations(
  nurturePlaybooks,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [nurturePlaybooks.organizationId],
      references: [organizations.id],
    }),
    segment: one(nurtureSegments, {
      fields: [nurturePlaybooks.segmentId],
      references: [nurtureSegments.id],
    }),
  }),
);

