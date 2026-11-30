import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WhatsappInstancesService } from './whatsapp-instances.service.js';

describe('WhatsappInstancesService agent permissions', () => {
  let service: WhatsappInstancesService;
  let mockDb: any;

  beforeEach(() => {
    mockDb = {
      db: {
        select: jest.fn(),
      },
    };
    const mockConfig = {
      get: jest.fn().mockReturnValue('http://localhost:3000'),
    };
    service = new WhatsappInstancesService(
      mockDb as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      mockConfig as any,
      {} as any,
    );
  });

  describe('assertAgentCanSendVia', () => {
    it('allows non-agent roles without db checks', async () => {
      await expect(
        service.assertAgentCanSendVia('org_1', 'user_1', 'admin', 'inst_1'),
      ).resolves.toBeUndefined();
      expect(mockDb.db.select).not.toHaveBeenCalled();
    });

    it('allows playground instances for agents without db checks', async () => {
      await expect(
        service.assertAgentCanSendVia(
          'org_1',
          'user_1',
          'agent',
          'playground_instance_xyz',
        ),
      ).resolves.toBeUndefined();
      expect(mockDb.db.select).not.toHaveBeenCalled();
    });

    it('throws BadRequestException if instance is not found', async () => {
      const selectChain = {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      };
      mockDb.db.select.mockReturnValue(selectChain);

      await expect(
        service.assertAgentCanSendVia('org_1', 'user_1', 'agent', 'inst_nonexistent'),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows agent if agent is the owner of the instance', async () => {
      const selectChain = {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([
          { id: 'inst_uuid_1', ownedByUserId: 'user_1' },
        ]),
      };
      mockDb.db.select.mockReturnValue(selectChain);

      await expect(
        service.assertAgentCanSendVia('org_1', 'user_1', 'agent', 'inst_1'),
      ).resolves.toBeUndefined();
    });

    it('throws ForbiddenException if agent does not own and is not allowlisted', async () => {
      // 1st select: instance lookup (owned by user_2)
      const selectChain1 = {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([
          { id: 'inst_uuid_1', ownedByUserId: 'user_2' },
        ]),
      };
      // 2nd select: allowlist lookup (empty)
      const selectChain2 = {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue([]),
      };
      mockDb.db.select
        .mockReturnValueOnce(selectChain1)
        .mockReturnValueOnce(selectChain2);

      await expect(
        service.assertAgentCanSendVia('org_1', 'user_1', 'agent', 'inst_1'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('canAgentSendVia', () => {
    it('returns true when allowed', async () => {
      jest
        .spyOn(service, 'assertAgentCanSendVia')
        .mockResolvedValueOnce(undefined);

      const result = await service.canAgentSendVia('org_1', 'user_1', 'inst_1');
      expect(result).toBe(true);
    });

    it('returns false when assertion throws', async () => {
      jest
        .spyOn(service, 'assertAgentCanSendVia')
        .mockRejectedValueOnce(new ForbiddenException());

      const result = await service.canAgentSendVia('org_1', 'user_1', 'inst_1');
      expect(result).toBe(false);
    });
  });

  describe('getAgentDefaultSendInstance', () => {
    it('returns connected owned instance first', async () => {
      const selectChain = {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockResolvedValue([
          { providerInstanceId: 'inst_owned_connected', status: 'CONNECTED' },
        ]),
      };
      mockDb.db.select.mockReturnValue(selectChain);

      const result = await service.getAgentDefaultSendInstance('org_1', 'user_1');
      expect(result).toBe('inst_owned_connected');
    });

    it('falls back to allowlisted instance if none owned', async () => {
      // 1. owned: empty
      const selectChain1 = {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockResolvedValue([]),
      };
      // 2. allowlisted: returns connected instance
      const selectChain2 = {
        from: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockResolvedValue([
          { providerInstanceId: 'inst_allowed_connected', status: 'CONNECTED' },
        ]),
      };
      mockDb.db.select
        .mockReturnValueOnce(selectChain1)
        .mockReturnValueOnce(selectChain2);

      const result = await service.getAgentDefaultSendInstance('org_1', 'user_1');
      expect(result).toBe('inst_allowed_connected');
    });
  });
});
