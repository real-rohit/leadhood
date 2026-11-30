import { DatabaseService } from '../../core/database/database.service.js';
import { BusinessRulesService } from './business-rules.service.js';

describe('canonical business identity name', () => {
  function setup(failProfileSave = false) {
    const saved = { organizationId: 'tenant-1', companyName: 'Stone eXpert' };
    const values = jest.fn().mockReturnThis();
    const onConflictDoUpdate = jest.fn().mockReturnThis();
    const returning = failProfileSave
      ? jest.fn().mockRejectedValue(new Error('Profile save failed'))
      : jest.fn().mockResolvedValue([saved]);
    const db = { insert: jest.fn(() => ({ values, onConflictDoUpdate, returning })), update: jest.fn() };
    const service = new BusinessRulesService({ db } as unknown as DatabaseService);
    return { service, db, values, onConflictDoUpdate, saved };
  }

  it('stores a trimmed name only in the profile, preserving other identity fields', async () => {
    const { service, db, values, onConflictDoUpdate, saved } = setup();
    expect(await service.upsertBusinessProfile('tenant-1', {
      companyName: ' Stone eXpert ', description: 'Stone supplier',
    })).toEqual(saved);
    expect(values).toHaveBeenCalledWith({
      organizationId: 'tenant-1', companyName: 'Stone eXpert', description: 'Stone supplier',
    });
    expect(onConflictDoUpdate).toHaveBeenCalledWith(expect.objectContaining({
      set: expect.objectContaining({ companyName: 'Stone eXpert', description: 'Stone supplier' }),
    }));
    expect(db.update).not.toHaveBeenCalled();
  });

  it('reports failure when the canonical profile cannot be saved', async () => {
    const { service } = setup(true);
    await expect(service.upsertBusinessProfile('tenant-1', { companyName: 'Stone eXpert' }))
      .rejects.toThrow('Profile save failed');
  });

  it('rejects whitespace-only names before changing the profile', async () => {
    const { service, values } = setup();
    await expect(service.upsertBusinessProfile('tenant-1', { companyName: '   ' }))
      .rejects.toThrow('Company name must contain at least 2 characters');
    expect(values).not.toHaveBeenCalled();
  });
});
