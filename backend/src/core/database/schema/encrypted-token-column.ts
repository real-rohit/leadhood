import { customType } from 'drizzle-orm/pg-core';
import {
  openStoredToken,
  sealStoredToken,
} from '../../../modules/social/accounts/social-crypto.util.js';

/**
 * A Meta Page token column: encrypted at rest, plain in the code. Drizzle selects, inserts and
 * updates go through it; raw SQL does not — open those values with openStoredToken. Rows saved
 * before encryption stay readable (no marker = plain), so no data change is needed to deploy.
 * Never compare this column in a where clause: every encryption of the same token differs.
 */
export const encryptedToken = customType<{ data: string; driverData: string }>({
  dataType: () => 'varchar(65535)',
  toDriver: (value) => sealStoredToken(value),
  fromDriver: (value) => openStoredToken(value),
});
