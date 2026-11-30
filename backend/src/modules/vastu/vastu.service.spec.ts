import sharp from 'sharp';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import { VastuService, VASTU_RENDER_MODEL, nearestAspect } from './vastu.service.js';

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');

function makeService(opts: { settings?: Record<string, unknown>; selectRows?: any[]; updateRows?: any[] } = {}) {
  const service = Object.create(VastuService.prototype) as VastuService;
  const settings = opts.settings ?? { enabledModules: { vastu: true } };
  (service as any).orgSettings = jest.fn().mockResolvedValue(settings);
  const selectChain: any = {
    from: () => selectChain,
    where: jest.fn(() => selectChain),
    orderBy: () => selectChain,
    limit: jest.fn().mockResolvedValue(opts.selectRows ?? []),
  };
  const updates: any[] = [];
  const updateChain = (set: any) => {
    updates.push(set);
    const c: any = {
      where: () => c,
      returning: jest.fn().mockResolvedValue(opts.updateRows ?? []),
      then: (res: any) => Promise.resolve(undefined).then(res),
    };
    return c;
  };
  (service as any).db = {
    db: {
      select: jest.fn(() => selectChain),
      update: jest.fn(() => ({ set: updateChain })),
      insert: jest.fn(() => ({
        values: (v: any) => ({ returning: jest.fn().mockResolvedValue([{ id: 'p1', ...v }]) }),
      })),
    },
  };
  (service as any).storage = {
    buildObjectKey: jest.fn((...parts: string[]) => parts.join('/')),
    uploadBuffer: jest.fn().mockResolvedValue({}),
  };
  (service as any).aiCore = {
    generateJsonFromMedia: jest.fn().mockResolvedValue({ data: { rooms: [] }, model: 'gemini-x' }),
    getSettings: jest.fn().mockResolvedValue({}),
  };
  (service as any).logger = { warn: jest.fn() };
  return { service, updates };
}

describe('VastuService', () => {
  it('returns 403 for every project route when the module is off', async () => {
    const { service } = makeService({ settings: {} });
    await expect(service.list('org')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create('org', 'u', { name: 'A', flow: 'have' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.config('org')).resolves.toEqual({ enabled: false });
  });

  it('creates a draft scoped to the organization and the user', async () => {
    const { service } = makeService();
    const row = await service.create('org', 'u1', { name: '  My plot ', flow: 'build' });
    expect(row).toMatchObject({ organizationId: 'org', name: 'My plot', flow: 'build', createdBy: 'u1', updatedBy: 'u1' });
  });

  it('autosave returns the updated row when the version matches', async () => {
    const { service, updates } = makeService({ updateRows: [{ id: 'p1', version: 3 }] });
    const out = await service.update('org', 'u1', 'p1', { version: 2, state: { a: 1 } });
    expect(out).toEqual({ id: 'p1', version: 3 });
    expect(updates[0]).toMatchObject({ state: { a: 1 }, updatedBy: 'u1' });
  });

  it('autosave on a stale version gives 409 with the latest row', async () => {
    const latest = { id: 'p1', version: 5 };
    const { service } = makeService({ updateRows: [], selectRows: [latest] });
    const err = await service.update('org', 'u1', 'p1', { version: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ latest });
  });

  it('autosave on a deleted or foreign project gives 404', async () => {
    const { service } = makeService({ updateRows: [], selectRows: [] });
    await expect(service.update('org', 'u1', 'p1', { version: 1 })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('delete is a soft delete', async () => {
    const { service, updates } = makeService({ selectRows: [{ id: 'p1' }] });
    await service.remove('org', 'u1', 'p1');
    expect(updates[0].deletedAt).toBeInstanceOf(Date);
  });

  it('stores images under vastu/{org}/{project}/ and checks the bytes', async () => {
    const { service, updates } = makeService({ selectRows: [{ id: 'p1', floorImageKeys: [] }] });
    const out = await service.uploadImage('org', 'p1', { kind: 'floor', index: 1, imageBase64: PNG_B64 });
    expect(out.key).toBe('vastu/org/p1/floor-1.png');
    expect(updates[0].floorImageKeys).toEqual(['', 'vastu/org/p1/floor-1.png']);
    await expect(
      service.uploadImage('org', 'p1', { kind: 'plan', imageBase64: Buffer.from('hello world!').toString('base64') }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('plan reading uses the Vastu-only model when one is set', async () => {
    const { service } = makeService({
      settings: { enabledModules: { vastu: true }, vastu: { aiModel: 'gemini-3.1-pro' } },
    });
    await service.readPlan('org', { imageBase64: PNG_B64, floor: 'first' });
    const call = (service as any).aiCore.generateJsonFromMedia.mock.calls[0];
    expect(call[1]).toBe('vastu_plan_read');
    expect(call[2]).toContain('FIRST FLOOR');
    expect(call[6]).toEqual({ model: 'gemini-3.1-pro' });
  });

  it('rebuilds a furniture photo as clamped 3D parts', async () => {
    const { service } = makeService();
    const part = (x: number) => ({ shape: 'box', x, y: 20, z: 0, sx: 50, sy: 40, sz: 900, color: '#7A8090', finish: 'fabric' });
    (service as any).aiCore.generateJsonFromMedia = jest.fn().mockResolvedValue({
      data: { kind: 'sofa', label: 'Grey sofa', width_cm: 900, depth_cm: 90, height_cm: 85, wall_mounted: false, parts: [part(-50), part(0), part(9999), { shape: 'torus' }] },
      model: 'gemini-x',
    });
    const out = await service.readObject('org', { imageBase64: PNG_B64 });
    expect(out.kind).toBe('sofa');
    expect(out.size).toEqual({ w: 4, d: 0.9, h: 0.85 });
    expect(out.parts).toHaveLength(3); // the torus is dropped
    expect(out.parts[2].pos[0]).toBe(2); // x clamped into the object's half width
    expect(out.parts[0].size[2]).toBe(0.9); // a part never larger than the object
    expect(out.parts[0].color).toBe('#7a8090');
    (service as any).aiCore.generateJsonFromMedia = jest.fn().mockResolvedValue({ data: { kind: 'spaceship', parts: [] }, model: 'x' });
    await expect(service.readObject('org', { imageBase64: PNG_B64 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('makes up to 3 material textures and stores them under the project', async () => {
    const { service } = makeService({ selectRows: [{ id: 'p1' }] });
    const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 120, g: 120, b: 130 } } }).jpeg().toBuffer();
    (service as any).aiCore.generateImageFromReference = jest.fn().mockResolvedValue({ data: jpeg, mimeType: 'image/jpeg', model: 'img' });
    const out = await service.makeTextures('org', { projectId: 'p1', imageBase64: PNG_B64, materials: ['Grey Linen', 'teak wood', 'brass', 'glass'] });
    expect(out.textures.map((t) => t.material)).toEqual(['Grey Linen', 'teak wood', 'brass']);
    expect(out.textures[0].key).toMatch(/^vastu\/org\/p1\/tex-grey-linen-\d+\.jpg$/);
    expect((service as any).storage.uploadBuffer).toHaveBeenCalledTimes(3);
  });

  it('retries a texture once with new wording when the image model refuses (recitation)', async () => {
    const { service } = makeService({ selectRows: [{ id: 'p1' }] });
    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 90, g: 90, b: 90 } } }).jpeg().toBuffer();
    const gen = jest.fn()
      .mockRejectedValueOnce(new Error('The AI did not return a photo (IMAGE_RECITATION)'))
      .mockResolvedValue({ data: jpeg, mimeType: 'image/jpeg', model: 'img' });
    (service as any).aiCore.generateImageFromReference = gen;
    const out = await service.makeTextures('org', { projectId: 'p1', imageBase64: PNG_B64, materials: ['grey fabric'], colors: ['#778899'] });
    expect(out.textures).toHaveLength(1);
    expect(gen).toHaveBeenCalledTimes(2);
    expect(gen.mock.calls[1][1].prompt).toContain('#778899');
  });

  it('only accepts Gemini chat models for the Vastu AI model setting', async () => {
    const { service, updates } = makeService();
    await expect(service.updateSettings('org', 'gemini-2.5-flash-image')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateSettings('org', 'gemini-3.1-pro')).resolves.toEqual({ aiModel: 'gemini-3.1-pro' });
    await expect(service.updateSettings('org', null)).resolves.toEqual({ aiModel: null });
    expect(updates[0].settings.vastu.aiModel).toBe('gemini-3.1-pro');
    expect(updates[0].settings.enabledModules.vastu).toBe(true);
  });

  describe('share link', () => {
    it('creates a URL-safe token once and then reuses it', async () => {
      const { service, updates } = makeService({ selectRows: [{ id: 'p1', shareToken: null }], updateRows: [{ id: 'p1' }] });
      const out = await service.share('org', 'p1');
      expect(out.token).toMatch(/^[A-Za-z0-9_-]{24}$/);
      expect(updates[0]).toEqual({ shareToken: out.token });

      const again = makeService({ selectRows: [{ id: 'p1', shareToken: 'already-shared-token' }] });
      await expect(again.service.share('org', 'p1')).resolves.toEqual({ token: 'already-shared-token' });
      expect(again.updates).toHaveLength(0);
    });

    it('stop sharing clears the token', async () => {
      const { service, updates } = makeService({ selectRows: [{ id: 'p1', shareToken: 'abcdefghijklmnopqrstuvwx' }] });
      await expect(service.unshare('org', 'p1')).resolves.toEqual({ ok: true });
      expect(updates[0]).toEqual({ shareToken: null });
    });

    it('the public view is 404 for an unknown or malformed token', async () => {
      const { service } = makeService({ selectRows: [] });
      await expect(service.publicView('abcdefghijklmnopqrstuvwx')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.publicView('../etc')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('the public view is 404 when the module is off for the org', async () => {
      const { service } = makeService({ settings: {}, selectRows: [{ organizationId: 'org', name: 'A', flow: 'have', state: {}, summary: {} }] });
      await expect(service.publicView('abcdefghijklmnopqrstuvwx')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('the public view is 404 for a deleted project (the query skips deleted rows)', async () => {
      const { service } = makeService({ selectRows: [] });
      await expect(service.publicView('abcdefghijklmnopqrstuvwx')).rejects.toBeInstanceOf(NotFoundException);
      const where = (service as any).db.db.select.mock.results[0].value.where;
      expect(where).toHaveBeenCalledTimes(1);
      const sqlText = new PgDialect().sqlToQuery(where.mock.calls[0][0]).sql;
      expect(sqlText).toContain('"share_token" = $1');
      expect(sqlText).toContain('"deleted_at" is null');
    });

    it('the public view returns only name, flow, state and summary, without storage keys', async () => {
      const row = {
        organizationId: 'org-secret',
        name: 'Sharma house',
        flow: 'build',
        state: {
          img: { key: 'vastu/org-secret/p1/plan.jpg', w: 10, h: 20 },
          rooms: [{ id: 'r1', type: 'kitchen' }],
          design: { customs: [{ id: 'c1', model: { textures: [{ material: 'teak', key: 'vastu/org-secret/p1/tex-teak-1.jpg' }] } }] },
        },
        summary: { score: 80 },
      };
      const { service } = makeService({ selectRows: [row] });
      const out = await service.publicView('abcdefghijklmnopqrstuvwx', '1.2.3.4');
      expect(Object.keys(out).sort()).toEqual(['flow', 'name', 'state', 'summary']);
      expect(JSON.stringify(out)).not.toContain('org-secret');
      expect((out.state as any).img).toEqual({ key: null, w: 10, h: 20 });
      expect((out.state as any).design.customs[0].model.textures).toEqual([]);
      expect((out.state as any).rooms).toEqual([{ id: 'r1', type: 'kitchen' }]);
    });

    it('the public view is 429 when one IP opens links too often', async () => {
      const { service } = makeService({ selectRows: [] });
      (service as any).redis = { getClient: () => ({ incr: jest.fn().mockResolvedValue(61), expire: jest.fn() }) };
      const err = await service.publicView('abcdefghijklmnopqrstuvwx', '1.2.3.4').catch((e) => e);
      expect(err.getStatus()).toBe(429);
    });
  });

  describe('catalog stone texture', () => {
    const photo = () => sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 200, g: 190, b: 180 } } }).jpeg().toBuffer();
    // The product photo is in our storage; the stored texture is not there yet.
    const withProduct = async () => {
      const { service } = makeService({ selectRows: [{ images: ['products/org/stone.jpg'], name: 'Statuario' }] });
      const src = await photo();
      (service as any).storage.openObject = jest.fn(async (key: string) => (key.startsWith('products/') ? { buffer: src, mimeType: 'image/jpeg' } : null));
      return service;
    };

    it('makes a seamless texture with AI once and stores it per product photo', async () => {
      const service = await withProduct();
      const jpeg = await photo();
      const gen = jest.fn().mockResolvedValue({ data: jpeg, mimeType: 'image/jpeg', model: 'img' });
      (service as any).aiCore.generateImageFromReference = gen;
      const out = await service.productTexture('org', 'prod-1');
      expect(out.ai).toBe(true);
      expect(gen.mock.calls[0][1].prompt).toMatch(/ONLY the surface/);
      expect(gen.mock.calls[0][1].prompt).toMatch(/Statuario/);
      const [key] = (service as any).storage.uploadBuffer.mock.calls[0];
      expect(key).toMatch(/^vastu\/org\/textures\/product-prod-1-0-[0-9a-f]{12}\.jpg$/);
    });

    it('reuses the stored texture without calling the AI again', async () => {
      const service = await withProduct();
      const stored = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
      (service as any).storage.openObject = jest.fn().mockResolvedValue({ buffer: stored, mimeType: 'image/jpeg' });
      const gen = jest.fn();
      (service as any).aiCore.generateImageFromReference = gen;
      const out = await service.productTexture('org', 'prod-2');
      expect(out).toMatchObject({ ai: true, data: stored.toString('base64') });
      expect(gen).not.toHaveBeenCalled();
    });

    it('falls back to the middle of the photo when the AI is not available', async () => {
      const service = await withProduct();
      (service as any).aiCore.generateImageFromReference = jest.fn().mockRejectedValue(new Error('No Gemini key'));
      const out = await service.productTexture('org', 'prod-3');
      expect(out.ai).toBe(false);
      expect((service as any).storage.uploadBuffer).not.toHaveBeenCalled();
      const meta = await sharp(Buffer.from(out.data, 'base64')).metadata();
      expect(meta.width).toBe(240);
    });
  });

  describe('photoreal render', () => {
    it('sends the screenshot with a keep-the-layout prompt and stores the photo in the project', async () => {
      const { service } = makeService({ selectRows: [{ id: '3c8d6c1e-5d8e-4f6a-9a0b-7c1d2e3f4a5b', organizationId: 'org' }] });
      const shot = await sharp({ create: { width: 80, height: 60, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toBuffer();
      const out = await sharp({ create: { width: 80, height: 60, channels: 3, background: { r: 200, g: 180, b: 160 } } }).jpeg().toBuffer();
      const gen = jest.fn().mockResolvedValue({ data: out, mimeType: 'image/jpeg', model: 'img' });
      (service as any).aiCore.generateImageFromReference = gen;
      const res = await service.makeRender('org', { projectId: '3c8d6c1e-5d8e-4f6a-9a0b-7c1d2e3f4a5b', imageBase64: shot.toString('base64'), notes: 'Living room, Statuario floor', light: 'evening' });
      expect(gen.mock.calls[0][1].prompt).toMatch(/same camera angle/);
      expect(gen.mock.calls[0][1].prompt).toMatch(/evening/);
      expect(gen.mock.calls[0][1].prompt).toMatch(/Statuario/);
      expect(res.key).toMatch(/^vastu\/org\/3c8d6c1e-5d8e-4f6a-9a0b-7c1d2e3f4a5b\/render-.+\.jpg$/);
      expect(res.mime).toBe('image/jpeg');
    });

    it('retries with fresh wording when the image model refuses with RECITATION', async () => {
      const { service } = makeService({ selectRows: [{ id: 'p', organizationId: 'org' }] });
      const shot = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 1, g: 1, b: 1 } } }).png().toBuffer();
      const out = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 9, g: 9, b: 9 } } }).jpeg().toBuffer();
      const gen = jest.fn().mockRejectedValueOnce(new Error('IMAGE_RECITATION')).mockResolvedValue({ data: out, mimeType: 'image/jpeg', model: 'img' });
      (service as any).aiCore.generateImageFromReference = gen;
      await service.makeRender('org', { projectId: 'p', imageBase64: shot.toString('base64') });
      expect(gen).toHaveBeenCalledTimes(2);
      expect(gen.mock.calls[1][1].prompt).toMatch(/brand-new photorealistic/);
    });

    it('renders with the premium image model at 2K in the view\'s shape, falling back to the usual model', async () => {
      const { service } = makeService({ selectRows: [{ id: 'p', organizationId: 'org' }] });
      const shot = await sharp({ create: { width: 1600, height: 900, channels: 3, background: { r: 200, g: 200, b: 200 } } }).jpeg().toBuffer();
      const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
      const gen = jest.fn()
        .mockRejectedValueOnce(new Error('model not found'))
        .mockResolvedValueOnce({ data: jpeg, mimeType: 'image/jpeg', model: 'img' });
      (service as any).aiCore.generateImageFromReference = gen;
      await service.makeRender('org', { projectId: 'p', imageBase64: shot.toString('base64') });
      expect(gen.mock.calls[0][1]).toMatchObject({ model: VASTU_RENDER_MODEL, imageSize: '2K', aspectRatio: '16:9' });
      expect(gen.mock.calls[1][1].model).toBeUndefined();
    });

    it('picks the nearest supported image shape', () => {
      expect(nearestAspect(1)).toBe('1:1');
      expect(nearestAspect(1.7)).toBe('16:9');
      expect(nearestAspect(0.55)).toBe('9:16');
    });
  });

  it('room stone: sends the room photo and the stone swatch, changes only the chosen surface', async () => {
    const { service } = makeService();
    const room = await sharp({ create: { width: 120, height: 90, channels: 3, background: { r: 120, g: 110, b: 100 } } }).jpeg().toBuffer();
    const sw = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 240, g: 240, b: 235 } } }).png().toBuffer();
    const gen = jest.fn().mockResolvedValue({ data: room, mimeType: 'image/jpeg', model: 'img' });
    (service as any).aiCore.generateImageFromReference = gen;
    const out = await service.roomStone('org', { imageBase64: room.toString('base64'), swatchBase64: sw.toString('base64'), stoneName: 'Statuario', surface: 'floor' });
    const arg = gen.mock.calls[0][1];
    expect(arg.extraImages).toHaveLength(1);
    expect(arg.prompt).toMatch(/replace ONLY the floor/);
    expect(arg.prompt).toMatch(/Statuario/);
    expect(out.mime).toBe('image/jpeg');
  });
});

