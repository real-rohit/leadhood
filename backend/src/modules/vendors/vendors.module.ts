import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { ProductsModule } from '../products/products.module.js';
import { AiModule } from '../ai/ai.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';
import { VendorCaptureService } from './vendor-capture.service.js';
import { CaptureHealthService } from './capture-health.service.js';
import { CaptureHealthController } from './capture-health.controller.js';
import { CaptureSourcesService } from './capture-sources.service.js';
import { CaptureSourcesController } from './capture-sources.controller.js';
import { CaptureDatasetsService } from './capture-datasets.service.js';
import { CaptureAgentChatService } from './capture-agent-chat.service.js';
import { CaptureDatasetsController } from './capture-datasets.controller.js';
import { CaptureSchedulesService, CAPTURE_SCHEDULES_QUEUE } from './capture-schedules.service.js';
import { CaptureSchedulesController } from './capture-schedules.controller.js';
import { CaptureSchedulesProcessor } from './capture-schedules.processor.js';
import { CAPTURE_SCHEDULE_DEVICE } from './capture-schedule-device.port.js';
import { DeviceScheduleAdapter } from '../ai-employees/device/device-schedule.adapter.js';
import { VendorVerdictService } from './vendor-verdict.service.js';
import { VendorProfilerService } from './vendor-profiler.service.js';
import { VendorMediaService } from './vendor-media.service.js';
import { VendorCatalogueService } from './vendor-catalogue.service.js';
import { VendorPhotoMatchService } from './vendor-photo-match.service.js';
import { VendorOutreachService } from './vendor-outreach.service.js';
import { VendorMediaController } from './vendor-media.controller.js';
import { VendorPhotoMatchController } from './vendor-photo-match.controller.js';
import { VendorOutreachController } from './vendor-outreach.controller.js';
import { VendorProfileProcessor } from './vendor-profile.processor.js';
import { VendorMediaProcessor } from './vendor-media.processor.js';
import { VendorProductsService } from './vendor-products.service.js';
import { VendorRateAskService } from './vendor-rate-ask.service.js';
import { VendorCatalogPublishService } from './vendor-catalog-publish.service.js';
import { VendorsPageGuard } from './vendor-access.util.js';
import { VENDOR_MEDIA_QUEUE, VENDOR_PROFILE_QUEUE, vendorWorkersDisabled } from './vendor-suite.types.js';

/** Queued jobs spend real AI budget: no workers with DISABLE_BACKGROUND_WORKERS=true (or in tests). */
const workerProviders = vendorWorkersDisabled() ? [] : [VendorProfileProcessor, VendorMediaProcessor, CaptureSchedulesProcessor];

/**
 * Vendors reuse the product-discovery engine (ProductEmbeddingService) and the catalog embedding model
 * (AiCoreService). StorageModule, RealtimeModule and the event emitter are global.
 * Vendor suite: docs/vendors/contracts.md.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    forwardRef(() => ProductsModule),
    forwardRef(() => AiModule),
    forwardRef(() => TasksModule),
    BullModule.registerQueue({ name: VENDOR_PROFILE_QUEUE }, { name: VENDOR_MEDIA_QUEUE }, { name: CAPTURE_SCHEDULES_QUEUE }),
  ],
  // Order matters: controllers with static segments under /vendors come before VendorsController (GET :id).
  controllers: [CaptureHealthController, CaptureSourcesController, CaptureDatasetsController, CaptureSchedulesController, VendorMediaController, VendorPhotoMatchController, VendorOutreachController, VendorsController],
  providers: [
    VendorsService,
    VendorCaptureService,
    CaptureHealthService,
    CaptureSourcesService,
    CaptureDatasetsService,
    CaptureAgentChatService,
    CaptureSchedulesService,
    // Scheduled browser runs over the WS8 device queue (device services resolved at call time).
    { provide: CAPTURE_SCHEDULE_DEVICE, useClass: DeviceScheduleAdapter },
    VendorVerdictService,
    VendorProfilerService,
    VendorMediaService,
    VendorCatalogueService,
    VendorPhotoMatchService,
    VendorOutreachService,
    VendorCatalogPublishService,
    VendorRateAskService,
    VendorProductsService,
    VendorsPageGuard,
    ...workerProviders,
  ],
  exports: [
    VendorsService,
    VendorCaptureService,
    CaptureHealthService,
    CaptureSourcesService,
    CaptureDatasetsService,
    CaptureAgentChatService,
    CaptureSchedulesService,
    VendorVerdictService,
    VendorProfilerService,
    VendorMediaService,
    VendorCatalogueService,
    VendorPhotoMatchService,
    VendorOutreachService,
    VendorCatalogPublishService,
    VendorProductsService,
    VendorsPageGuard,
    BullModule,
  ],
})
export class VendorsModule {}
