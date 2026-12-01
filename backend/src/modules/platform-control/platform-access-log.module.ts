import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PlatformAccessLogService } from './platform-access-log.service.js';
import { PlatformAccessInterceptor } from './platform-access.interceptor.js';
import { PlatformAccessController } from './platform-access.controller.js';

/** The tenant-visible log of what Leadhood did inside an org (global: MCP and web both write it). */
@Global()
@Module({
  controllers: [PlatformAccessController],
  providers: [
    PlatformAccessLogService,
    { provide: APP_INTERCEPTOR, useClass: PlatformAccessInterceptor },
  ],
  exports: [PlatformAccessLogService],
})
export class PlatformAccessLogModule {}
