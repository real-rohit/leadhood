import {
  resolveInstanceAiMode,
  resolveInstanceOwner,
} from './instance-ai-mode.util.js';

describe('instance-ai-mode.util', () => {
  let dbMock: any;
  let selectResult: any[];

  beforeEach(() => {
    selectResult = [];
    const queryBuilder = {
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      then: jest.fn().mockImplementation((resolve) => resolve(selectResult)),
    };

    dbMock = {
      db: {
        select: jest.fn().mockReturnValue(queryBuilder),
      },
    };
  });

  describe('resolveInstanceAiMode', () => {
    it('returns active by default when providerInstanceId is undefined', async () => {
      const mode = await resolveInstanceAiMode(dbMock, undefined);
      expect(mode).toBe('active');
    });

    it('resolves active from WhatsApp table', async () => {
      selectResult = [{ aiMode: 'active' }];
      const mode = await resolveInstanceAiMode(dbMock, 'wa_inst_123');
      expect(mode).toBe('active');
    });

    it('resolves passive from WhatsApp table', async () => {
      selectResult = [{ aiMode: 'passive' }];
      const mode = await resolveInstanceAiMode(dbMock, 'wa_inst_123');
      expect(mode).toBe('passive');
    });

    it('resolves disabled from Instagram table when UUID is passed', async () => {
      const validUuid = '12345678-1234-1234-1234-123456789012';
      selectResult = [{ aiMode: 'disabled' }];
      const mode = await resolveInstanceAiMode(dbMock, validUuid);
      expect(mode).toBe('disabled');
    });
  });

  describe('resolveInstanceOwner', () => {
    it('returns null if providerInstanceId is undefined', async () => {
      const owner = await resolveInstanceOwner(dbMock, 'org-1', undefined);
      expect(owner).toBeNull();
    });

    it('returns ownedByUserId if explicitly mapped on whatsapp instance', async () => {
      selectResult = [
        { ownedByUserId: 'user-abc', phoneNumber: '919876543210' },
      ];
      const owner = await resolveInstanceOwner(dbMock, 'org-1', 'wa_inst_123');
      expect(owner).toBe('user-abc');
    });
  });
});
