import { pgEnum } from 'drizzle-orm/pg-core';

export const definitionStatusEnum = pgEnum('definition_status', [
  'draft',
  'published',
  'archived',
]);
