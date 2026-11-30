import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { StudioVoicesService } from './studio-voices.service.js';
import { StudioAvatarsService } from './studio-avatars.service.js';
import { StudioConsentsService } from './studio-consents.service.js';
import { MAX_VOICES_PER_MEMBER } from './studio-avatar.util.js';

// Needs a scratch / local DB with studio_voices, studio_avatars (migration 0379), organizations and
// users (STUDIO_TEST_DATABASE_URL). The voice provider and storage are fakes: no paid AI call.
const url = process.env.STUDIO_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Studio: several voices and avatars per member (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const owner = randomUUID();
  const agent = randomUUID();
  const asOwner = { userId: owner, role: 'owner' };
  const asAgent = { userId: agent, role: 'agent' };

  const files = new Map<string, Buffer>();
  const storage = {
    buildObjectKey: (...parts: string[]) => parts.join('/'),
    uploadBuffer: async (key: string, buf: Buffer) => {
      files.set(key, buf);
    },
    delete: async (key: string) => {
      files.delete(key);
    },
    readObject: async (key: string) =>
      files.has(key) ? { buffer: files.get(key), mimeType: 'image/png' } : null,
  };
  const deleted: string[] = [];
  const provider = {
    id: 'mock',
    label: 'Test voice',
    cloneVoice: async (_org: string, req: { ref: string }) => ({
      providerVoiceId: `pv-${req.ref}`,
      dryRun: true,
    }),
    deleteVoice: async (_org: string, id: string) => {
      deleted.push(id);
    },
    listVoices: async () => [],
  };
  const tts = {
    get: (id: string) => ({ ...provider, id }),
    available: async () => true,
  };
  const database = { db };
  const voices = new StudioVoicesService(
    database as never,
    storage as never,
    tts as never,
  );
  const consents = new StudioConsentsService(
    database as never,
    storage as never,
  );
  const avatars = new StudioAvatarsService(
    database as never,
    storage as never,
    consents,
  );
  const jpg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.alloc(64, 3),
  ]);

  /** FR-29: a consent record with its file, as the Avatar step makes it. */
  async function consentFor(actor: typeof asOwner, personName: string) {
    const c = await consents.create(orgId, actor, {
      personName,
      purpose: 'Sales videos',
    });
    return (await consents.uploadFile(orgId, actor, c.id, jpg, 'image/jpeg'))
      .id;
  }

  const sample = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(64, 1)]);
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    Buffer.alloc(64, 2),
  ]);
  const landmarks = {
    leftEye: { x: 100, y: 120 },
    rightEye: { x: 160, y: 120 },
    mouth: { x: 130, y: 200 },
    mouthWidth: 40,
  };

  async function cloneVoice(actor: typeof asOwner, name: string) {
    const v = await voices.create(orgId, actor, {
      name,
      consent: true,
      consentText: 'I agree that my voice is cloned for this organization.',
      durationSec: 60,
    });
    return voices.uploadSample(orgId, actor, v.id, sample, 'audio/ogg');
  }

  beforeAll(async () => {
    // Plain SQL with only the columns the full schema needs (local DB or a scratch copy).
    await client`insert into organizations (id, slug, settings) values (${orgId}, ${`studio-test-${orgId}`}, '{}'::jsonb)`;
    await client`insert into users (id, name, email, password_hash) values (${owner}, 'Owner One', ${`o-${owner}@test.local`}, 'x'), (${agent}, 'Agent One', ${`a-${agent}@test.local`}, 'x')`;
  });

  afterAll(async () => {
    await db
      .delete(schema.studioVoices)
      .where(eq(schema.studioVoices.organizationId, orgId));
    await db
      .delete(schema.studioAvatars)
      .where(eq(schema.studioAvatars.organizationId, orgId));
    await db
      .delete(schema.studioConsents)
      .where(eq(schema.studioConsents.organizationId, orgId));
    await client`delete from organization_memberships where organization_id = ${orgId}`;
    await client`delete from users where id in (${owner}, ${agent})`;
    await client`delete from organizations where id = ${orgId}`;
    await client.end();
  });

  it('keeps every cloned voice of a member; the first one is the default', async () => {
    const first = await cloneVoice(asOwner, 'Hindi voice');
    const second = await cloneVoice(asOwner, 'English voice');
    expect(first.status).toBe('ready');
    expect(second.status).toBe('ready');
    expect(first.isDefault).toBe(true);
    expect(second.isDefault).toBe(false);
    const list = await voices.list(orgId, asOwner);
    expect(list.map((v) => v.name).sort()).toEqual([
      'English voice',
      'Hindi voice',
    ]);
    expect(deleted).toEqual([]);
    expect((await voices.memberVoice(orgId, owner))?.id).toBe(first.id);
  });

  it('renames, moves the default and picks the next default when the default is deleted', async () => {
    const list = await voices.list(orgId, asOwner);
    const hindi = list.find((v) => v.name === 'Hindi voice')!;
    const english = list.find((v) => v.name === 'English voice')!;
    const renamed = await voices.update(orgId, asOwner, english.id, {
      name: 'English - calm',
      isDefault: true,
    });
    expect(renamed).toMatchObject({ name: 'English - calm', isDefault: true });
    const after = await voices.list(orgId, asOwner);
    expect(after.filter((v) => v.isDefault).map((v) => v.id)).toEqual([
      english.id,
    ]);
    expect((await voices.memberVoice(orgId, owner))?.id).toBe(english.id);
    const tts = await voices.ttsVoices(orgId, undefined, owner);
    expect(tts[0]).toMatchObject({
      studioVoiceId: english.id,
      isDefault: true,
    });

    await voices.remove(orgId, asOwner, english.id);
    expect(deleted).toEqual([`pv-${english.id}`]);
    const left = await voices.list(orgId, asOwner);
    expect(left.map((v) => [v.id, v.isDefault])).toEqual([[hindi.id, true]]);
  });

  it('lets only the member, an owner or an admin change a voice, and only a ready one be the default', async () => {
    const [hindi] = await voices.list(orgId, asOwner);
    await expect(
      voices.update(orgId, asAgent, hindi.id, { name: 'Mine now' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      voices.update(orgId, asOwner, hindi.id, { isDefault: false }),
    ).rejects.toThrow(BadRequestException);
    const pending = await voices.create(orgId, asOwner, {
      name: 'Not recorded yet',
      consent: true,
      consentText: 'I agree that my voice is cloned for this organization.',
      durationSec: 60,
    });
    await expect(
      voices.update(orgId, asOwner, pending.id, { isDefault: true }),
    ).rejects.toThrow(/ready voice/);
  });

  it(`stops at ${MAX_VOICES_PER_MEMBER} voices per member`, async () => {
    for (let i = 0; i < MAX_VOICES_PER_MEMBER; i += 1)
      await cloneVoice(asAgent, `Voice ${i}`);
    const mine = (await voices.list(orgId, asAgent)).filter(
      (v) => v.status === 'ready',
    );
    expect(mine).toHaveLength(MAX_VOICES_PER_MEMBER);
    expect(mine.filter((v) => v.isDefault)).toHaveLength(1);
    await expect(
      voices.create(orgId, asAgent, {
        name: 'One too many',
        consent: true,
        consentText: 'I agree that my voice is cloned for this organization.',
        durationSec: 60,
      }),
    ).rejects.toThrow(/up to/);
  });

  it('keeps several avatars per member with one default, and shares ready ones with the team', async () => {
    const aarav = await avatars.create(orgId, asOwner, {
      name: 'Aarav - sales',
      kind: 'stock',
      stockId: 'aarav',
    });
    expect(aarav).toMatchObject({
      ready: true,
      isDefault: true,
      canManage: true,
    });
    // FR-29: no consent record, no photo avatar (400).
    await expect(
      avatars.create(orgId, asOwner, {
        name: 'No consent',
        kind: 'photo',
        landmarks,
        consent: true,
      }),
    ).rejects.toThrow(BadRequestException);
    const photo = await avatars.create(orgId, asOwner, {
      name: 'My selfie',
      kind: 'photo',
      landmarks,
      consent: true,
      consentId: await consentFor(asOwner, 'Owner One'),
    });
    expect(photo.consentId).toBeTruthy();
    expect(photo).toMatchObject({ ready: false, isDefault: false });
    // The agent does not see the owner's unfinished photo avatar.
    expect((await avatars.list(orgId, asAgent)).map((a) => a.id)).toEqual([
      aarav.id,
    ]);
    const stored = await avatars.uploadFile(
      orgId,
      asOwner,
      photo.id,
      png,
      'image/png',
    );
    expect(stored).toMatchObject({
      ready: true,
      isDefault: false,
      mimeType: 'image/png',
    });
    expect(stored.landmarks).toEqual(landmarks);
    expect(stored.filePath).toBe(`/video-studio/avatars/${photo.id}/file`);
    const file = await avatars.file(orgId, photo.id);
    expect(file.buffer?.equals(png)).toBe(true);

    const team = await avatars.list(orgId, asAgent);
    expect(team.map((a) => a.id).sort()).toEqual([aarav.id, photo.id].sort());
    expect(team.every((a) => !a.canManage)).toBe(true);
    await expect(
      avatars.update(orgId, asAgent, photo.id, { name: 'x' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      avatars.uploadFile(orgId, asAgent, photo.id, png, 'image/png'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('moves the avatar default, refuses a wrong file and promotes the next one on delete', async () => {
    const mine = (await avatars.list(orgId, asOwner)).filter(
      (a) => a.userId === owner,
    );
    const aarav = mine.find((a) => a.kind === 'stock')!;
    const photo = mine.find((a) => a.kind === 'photo')!;
    await avatars.update(orgId, asOwner, photo.id, {
      isDefault: true,
      name: 'Selfie (office)',
    });
    const after = (await avatars.list(orgId, asOwner)).filter(
      (a) => a.userId === owner,
    );
    expect(after[0]).toMatchObject({
      id: photo.id,
      isDefault: true,
      name: 'Selfie (office)',
    });
    expect(after.filter((a) => a.isDefault)).toHaveLength(1);

    const vrm = await avatars.create(orgId, asOwner, {
      name: 'Model',
      kind: 'vrm',
      consent: true,
      consentId: await consentFor(asOwner, 'Owner One'),
    });
    await expect(
      avatars.uploadFile(orgId, asOwner, vrm.id, png, 'model/gltf-binary'),
    ).rejects.toThrow(/VRM/);

    await avatars.remove(orgId, asOwner, photo.id);
    expect([...files.keys()].some((k) => k.includes(photo.id))).toBe(false);
    const left = (await avatars.list(orgId, asOwner)).filter(
      (a) => a.userId === owner,
    );
    expect(left.find((a) => a.id === aarav.id)?.isDefault).toBe(true);
    expect(await avatars.readyAvatar(orgId, photo.id)).toBeNull();
    expect((await avatars.readyAvatar(orgId, aarav.id))?.id).toBe(aarav.id);
  });

  it('lets an admin manage a member avatar', async () => {
    const agentAvatar = await avatars.create(orgId, asAgent, {
      name: 'Priya',
      kind: 'stock',
      stockId: 'priya',
    });
    const asAdmin = { userId: owner, role: 'admin' };
    const renamed = await avatars.update(orgId, asAdmin, agentAvatar.id, {
      name: 'Priya (team)',
    });
    expect(renamed.name).toBe('Priya (team)');
    await expect(
      avatars.remove(orgId, asAdmin, agentAvatar.id),
    ).resolves.toEqual({
      deleted: true,
      id: agentAvatar.id,
    });
  });

  it('FR-23: "Mine" lists only own avatars; an admin takes one into their name, consent kept', async () => {
    await client`insert into organization_memberships (user_id, organization_id, role) values (${owner}, ${orgId}, 'owner'), (${agent}, ${orgId}, 'agent')`;
    const consentId = await consentFor(asAgent, 'Agent One');
    const agentPhoto = await avatars.create(orgId, asAgent, {
      name: 'Agent selfie',
      kind: 'photo',
      landmarks,
      consent: true,
      consentId,
    });
    await avatars.uploadFile(orgId, asAgent, agentPhoto.id, png, 'image/png');
    const mine = await avatars.list(orgId, asOwner, { mine: true });
    expect(mine.every((a) => a.userId === owner)).toBe(true);
    await expect(
      avatars.transfer(orgId, asAgent, agentPhoto.id),
    ).rejects.toThrow(ForbiddenException);
    const moved = await avatars.transfer(orgId, asOwner, agentPhoto.id);
    expect(moved).toMatchObject({
      userId: owner,
      transferredFrom: agent,
      consentId,
    });
    const [row] = await db
      .select()
      .from(schema.studioConsents)
      .where(eq(schema.studioConsents.id, consentId));
    expect(JSON.stringify(row.meta)).toContain('transfer');
  });
});
