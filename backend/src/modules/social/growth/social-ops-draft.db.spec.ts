import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { opsUpdate } from './ops-update.util.js';
import { SocialOpsDraftService } from './social-ops-draft.service.js';

const FIELDS: OpsFieldDefinition[] = [
  { key: 'stone', label: 'Stone name', type: 'text' },
  { key: 'size', label: 'Block size', type: 'number', unit: 'cft' },
  { key: 'rate', label: 'Purchase rate', type: 'number' },
  { key: 'supplier', label: 'Supplier', type: 'text' },
  { key: 'truck', label: 'Truck number', type: 'text' },
  { key: 'polished', label: 'Polished', type: 'checkbox' },
  { key: 'photos', label: 'Photos', type: 'file' },
] as OpsFieldDefinition[];

const PAYLOAD = {
  stone: 'Statuario',
  size: '42',
  rate: '1800',
  supplier: 'Ravi Marbles',
  truck: 'RJ14 GA 1234',
  polished: true,
  photos: [
    { storageKey: 'ops/a.jpg', mimeType: 'image/jpeg', fileName: 'a.jpg' },
    { storageKey: 'ops/b.pdf', mimeType: 'application/pdf', fileName: 'b.pdf' },
  ],
};

describe('operations update rules (G2.3)', () => {
  it('keeps what customers may see and leaves out prices, suppliers and vehicles', () => {
    const out = opsUpdate(FIELDS, PAYLOAD);
    expect(out.lines).toEqual([
      'Stone name: Statuario',
      'Block size: 42 cft',
      'Polished: Yes',
    ]);
    expect(out.skipped).toEqual(['Purchase rate', 'Supplier', 'Truck number']);
    expect(out.photos.map((p) => p.storageKey)).toEqual(['ops/a.jpg']);
  });

  it('copes with empty and odd answers', () => {
    const out = opsUpdate(FIELDS, { stone: '  ', photos: 'nope', size: null });
    expect(out).toEqual({ lines: [], photos: [], skipped: [] });
  });
});

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('posts drafted from operations (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  let formId = '';
  let otherFormId = '';

  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const storage = {
    readObject: jest.fn().mockResolvedValue({
      buffer: Buffer.from('jpeg'),
      mimeType: 'image/jpeg',
    }),
  };
  const materials = {
    create: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ id: randomUUID() })),
  };
  const posts = {
    getSettings: jest.fn(() => Promise.resolve({ opsDraftForms: [formId] })),
  };
  const content = {
    draftFromOperations: jest.fn(
      async (
        org: string,
        input: { submissionId: string; lines: string[]; materialIds: string[] },
      ) => {
        const [row] =
          await client`INSERT INTO social_posts (organization_id, source, metadata)
          VALUES (${org}, 'ai', ${JSON.stringify({ origin: 'operations', submissionId: input.submissionId })}::jsonb)
          RETURNING id`;
        return { postId: row.id as string };
      },
    ),
  };
  const service = new SocialOpsDraftService(
    { db } as any,
    queue as any,
    storage as any,
    materials as any,
    posts as any,
    content as any,
  );

  const submit = async (payload: Record<string, unknown>, form = formId) => {
    const [row] =
      await client`INSERT INTO ops_form_submissions (organization_id, form_id, form_snapshot, payload)
      VALUES (${orgId}, ${form}, ${JSON.stringify(FIELDS)}::jsonb, ${JSON.stringify(payload)}::jsonb)
      RETURNING id`;
    return row.id as string;
  };

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'opsdraft-' + orgId})`;
    const [f1] =
      await client`INSERT INTO ops_forms (organization_id, name, fields)
      VALUES (${orgId}, 'Block arrival', ${JSON.stringify(FIELDS)}::jsonb) RETURNING id`;
    const [f2] =
      await client`INSERT INTO ops_forms (organization_id, name, fields)
      VALUES (${orgId}, 'Diesel log', '[]'::jsonb) RETURNING id`;
    formId = f1.id;
    otherFormId = f2.id;
  });

  afterAll(async () => {
    await client`DELETE FROM ops_form_submissions WHERE organization_id = ${orgId}`;
    await client`DELETE FROM ops_forms WHERE organization_id = ${orgId}`;
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('queues a draft only for forms the owner switched on', async () => {
    const at = new Date();
    await service.onSubmitted({
      organizationId: orgId,
      formId: otherFormId,
      submissionId: 's0',
      actorId: null,
      at,
    });
    expect(queue.add).not.toHaveBeenCalled();
    await service.onSubmitted({
      organizationId: orgId,
      formId,
      submissionId: 's1',
      actorId: null,
      at,
    });
    expect(queue.add).toHaveBeenCalledWith(
      'ops-draft',
      { organizationId: orgId, submissionId: 's1' },
      expect.objectContaining({ jobId: 'social-ops-s1' }),
    );
  });

  it('skips an update with no photo', async () => {
    const id = await submit({ ...PAYLOAD, photos: [] });
    expect(await service.draftFromSubmission(orgId, id)).toEqual({
      status: 'skipped',
      reason: 'No photo in this update',
    });
    expect(content.draftFromOperations).not.toHaveBeenCalled();
  });

  it('drafts a post with the photos as inactive materials and only public facts', async () => {
    const id = await submit(PAYLOAD);
    const out = await service.draftFromSubmission(orgId, id);
    expect(out.status).toBe('drafted');
    expect(storage.readObject).toHaveBeenCalledWith('ops/a.jpg');
    const [, , material] = materials.create.mock.calls[0];
    expect(material).toMatchObject({
      isActive: false,
      tags: ['from-operations'],
      mimeType: 'image/jpeg',
    });
    expect(material.description).not.toMatch(/1800|Ravi|RJ14/);
    const [, input] = content.draftFromOperations.mock.calls[0];
    expect(input).toMatchObject({
      formName: 'Block arrival',
      submissionId: id,
      formId,
    });
    expect(input.lines.join(' ')).not.toMatch(/1800|Ravi|RJ14/);
    expect(input.materialIds).toHaveLength(1);

    // The same submission is never drafted twice.
    expect(await service.draftFromSubmission(orgId, id)).toEqual({
      status: 'skipped',
      reason: 'Already drafted',
    });
  });

  it('stops at the daily limit', async () => {
    await service.draftFromSubmission(orgId, await submit(PAYLOAD));
    await service.draftFromSubmission(orgId, await submit(PAYLOAD));
    const out = await service.draftFromSubmission(orgId, await submit(PAYLOAD));
    expect(out).toEqual({
      status: 'skipped',
      reason: expect.stringMatching(/Daily limit of 3/),
    });
  });

  it('never reads another business’s submission', async () => {
    const out = await service.draftFromSubmission(
      randomUUID(),
      await submit(PAYLOAD),
    );
    expect(out).toEqual({ status: 'skipped', reason: 'Submission not found' });
  });
});
