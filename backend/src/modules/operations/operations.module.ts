import { Module } from '@nestjs/common';
import { StorageModule } from '../../infrastructure/storage/storage.module.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OperationsController } from './operations.controller.js';
import { OpsFormsController } from './forms/forms.controller.js';
import { OpsMastersController } from './forms/masters.controller.js';
import { OpsFormsService } from './forms/forms.service.js';
import { OpsStockService } from './forms/stock.service.js';
import { RecordRollupService } from './forms/record-rollup.service.js';
import { RecordLookupService } from './forms/record-lookup.service.js';
import { OpsStockReserveService } from './forms/stock-reserve.service.js';
import { OpsPurchaseOrdersService } from './forms/purchase-orders.service.js';
import { OperationsService } from './operations.service.js';
import { OpsFactoryTodayService } from './today/factory-today.service.js';
import { OpsCostingController } from './costing/ops-costing.controller.js';
import { OpsCostingService } from './costing/ops-costing.service.js';
import { OpsCostingBookingService } from './costing/ops-costing-booking.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, StorageModule, NotificationsModule],
  controllers: [OperationsController, OpsFormsController, OpsMastersController, OpsCostingController],
  providers: [
    OperationsService,
    OpsFactoryTodayService,
    OpsFormsService,
    OpsStockService,
    RecordRollupService,
    RecordLookupService,
    OpsStockReserveService,
    OpsPurchaseOrdersService,
    OpsCostingService,
    OpsCostingBookingService,
  ],
  exports: [
    OperationsService,
    OpsFormsService,
    OpsStockService,
    RecordRollupService,
    RecordLookupService,
    OpsStockReserveService,
    OpsPurchaseOrdersService,
    OpsCostingService,
    OpsCostingBookingService,
  ],
})
export class OperationsModule {}
