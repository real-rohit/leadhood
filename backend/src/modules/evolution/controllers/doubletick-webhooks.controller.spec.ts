import { DoubletickWebhooksController } from './doubletick-webhooks.controller.js';

describe('DoubletickWebhooksController', () => {
  let controller: DoubletickWebhooksController;
  let mockQueue: any;
  let mockDb: any;
  let mockTemplates: any;

  beforeEach(() => {
    mockQueue = {
      add: jest.fn().mockResolvedValue({ id: 'job_1' }),
    };
    mockDb = {
      db: {
        insert: jest.fn().mockReturnValue({
          values: jest.fn().mockReturnValue({
            returning: jest.fn().mockResolvedValue([{ id: 'log_1' }]),
          }),
        }),
      },
    };
    mockTemplates = {
      applyStatusWebhook: jest.fn().mockResolvedValue(undefined),
    };

    controller = new DoubletickWebhooksController(
      mockQueue,
      mockDb,
      mockTemplates,
    );
  });

  describe('handleHealthCheck', () => {
    it('returns 200 ok status for root healthcheck GET/HEAD', () => {
      const res = controller.handleHealthCheck();
      expect(res).toEqual({
        status: 'ok',
        service: 'doubletick-webhook',
        instance: 'default',
      });
    });

    it('returns 200 ok status for instance-specific GET/HEAD', () => {
      const res = controller.handleHealthCheck('org_123');
      expect(res).toEqual({
        status: 'ok',
        service: 'doubletick-webhook',
        instance: 'org_123',
      });
    });
  });

  describe('handleWebhook POST', () => {
    it('returns ok for empty payload without throwing', async () => {
      const res = await controller.handleWebhook('org_123', null as any);
      expect(res).toEqual({ status: 'ok' });
    });

    it('handles template update webhook', async () => {
      const payload = {
        event: 'TEMPLATE_STATUS_UPDATE',
        templateName: 'welcome_template',
        newStatus: 'APPROVED',
      };
      const res = await controller.handleWebhook('org_123', payload);
      expect(res).toEqual({ status: 'ok' });
      expect(mockTemplates.applyStatusWebhook).toHaveBeenCalledWith(
        'org_123',
        payload,
      );
    });

    it('handles message status update', async () => {
      const payload = {
        event: 'MESSAGE_STATUS_UPDATE',
        messageId: 'msg_123',
        status: 'DELIVERED',
      };
      const res = await controller.handleWebhook('org_123', payload);
      expect(res).toEqual({ status: 'ok' });
      expect(mockQueue.add).toHaveBeenCalledWith(
        'process-doubletick-status-update',
        expect.objectContaining({
          logId: 'log_1',
          payload,
          providerInstanceId: 'org_123',
        }),
        expect.any(Object),
      );
    });

    it('catches db error and returns error status instead of crashing', async () => {
      mockDb.db.insert = jest.fn().mockImplementation(() => {
        throw new Error('Database connection failed');
      });
      const res = await controller.handleWebhook('org_123', { test: true });
      expect(res).toEqual({
        status: 'error',
        message: 'Database connection failed',
      });
    });
  });
});
