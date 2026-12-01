import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { LeadStagesService } from '../lead-stages.service.js';
import { LeadFieldsService } from '../lead-fields/lead-fields.service.js';
import { SegmentPlaybooksService } from '../../ai/services/segment-playbooks/segment-playbooks.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { nurtureSegments } from '../../../core/database/schema/index.js';
import { STARTER_LEAD_FIELDS } from '../utils/lead-fields.util.js';

/**
 * Once an org saved its Lead Fields dictionary, stage exit criteria and customer-type fields may
 * only use its keys, aliases or system signals — checked before anything is written.
 */
function makeDb(saved: boolean) {
  const rowsFor = (table: unknown) =>
    table === organizations
      ? [{ settings: saved ? { leadFields: { fields: STARTER_LEAD_FIELDS } } : {} }]
      : table === nurtureSegments
        ? [{ id: 'seg-1', classificationCriteria: {} }]
        : [];
  const chainFor = (rows: unknown[]) => {
    const chain: any = {
      then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
    };
    for (const k of ['from', 'where', 'limit', 'orderBy', 'leftJoin', 'set', 'values'])
      chain[k] = () => chain;
    chain.returning = () => Promise.resolve([{ id: 'row-1' }]);
    return chain;
  };
  const select = jest.fn(() => ({ from: (table: unknown) => chainFor(rowsFor(table)) }));
  const insert = jest.fn(() => chainFor([]));
  const update = jest.fn(() => chainFor([]));
  return { db: { select, insert, update } };
}

function stages(saved: boolean) {
  const db = makeDb(saved);
  const leadFields = new LeadFieldsService(db as any);
  return { db, service: new LeadStagesService(db as any, leadFields) };
}

function playbooks(saved: boolean) {
  const db = makeDb(saved);
  const leadFields = new LeadFieldsService(db as any);
  return { db, service: new SegmentPlaybooksService(db as any, leadFields) };
}

const unknownCriteria = [
  { key: 'city', label: 'City' },
  { key: 'favourite_cricketer', label: 'Favourite cricketer' },
];
const knownCriteria = [
  { key: 'customerCity', label: 'City' },
  { key: 'requirementSqft', label: 'Sqft' },
  { key: 'price_shared', label: 'Price shared' },
];

describe('LeadStagesService exit-criteria keys', () => {
  it('create rejects an unknown key when the dictionary is saved (nothing inserted)', async () => {
    const { service, db } = stages(true);
    await expect(
      service.create('org-1', { name: 'Qualified', order: 10, exitCriteria: unknownCriteria } as any),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create('org-1', { name: 'Qualified', order: 10, exitCriteria: unknownCriteria } as any),
    ).rejects.toThrow(/favourite_cricketer/);
    expect(db.db.insert).not.toHaveBeenCalled();
  });

  it('update rejects an unknown key when the dictionary is saved (nothing updated)', async () => {
    const { service, db } = stages(true);
    await expect(
      service.update('org-1', 'stage-1', { exitCriteria: unknownCriteria } as any),
    ).rejects.toThrow(BadRequestException);
    expect(db.db.update).not.toHaveBeenCalled();
  });

  it('aliases and signals are accepted', async () => {
    const { service, db } = stages(true);
    await service.create('org-1', { name: 'Qualified', order: 10, exitCriteria: knownCriteria } as any);
    await service.update('org-1', 'stage-1', { exitCriteria: knownCriteria } as any);
    expect(db.db.insert).toHaveBeenCalled();
    expect(db.db.update).toHaveBeenCalled();
  });

  it('nothing is enforced before the dictionary is saved', async () => {
    const { service, db } = stages(false);
    await service.create('org-1', { name: 'Qualified', order: 10, exitCriteria: unknownCriteria } as any);
    expect(db.db.insert).toHaveBeenCalled();
  });
});

describe('SegmentPlaybooksService.upsert required-field keys', () => {
  it('rejects an unknown key when the dictionary is saved (nothing written)', async () => {
    const { service, db } = playbooks(true);
    await expect(
      service.upsert('org-1', 'seg-1', {
        requiredFields: [
          { key: 'city', label: 'City', type: 'string' },
          { key: 'favourite_cricketer', label: 'Cricketer', type: 'string' },
        ],
      } as any),
    ).rejects.toThrow(/Not in Lead Fields: favourite_cricketer/);
    expect(db.db.insert).not.toHaveBeenCalled();
    expect(db.db.update).not.toHaveBeenCalled();
  });

  it('known keys / aliases are saved', async () => {
    const { service, db } = playbooks(true);
    await service.upsert('org-1', 'seg-1', {
      requiredFields: [
        { key: 'city', label: 'City', type: 'string' },
        { key: 'requirementSqft', label: 'Sqft', type: 'number' },
      ],
    } as any);
    expect(db.db.insert).toHaveBeenCalled();
  });

  it('nothing is enforced before the dictionary is saved', async () => {
    const { service, db } = playbooks(false);
    await service.upsert('org-1', 'seg-1', {
      requiredFields: [{ key: 'favourite_cricketer', label: 'Cricketer', type: 'string' }],
    } as any);
    expect(db.db.insert).toHaveBeenCalled();
  });
});
