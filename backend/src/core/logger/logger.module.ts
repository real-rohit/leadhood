import { Module, Global } from '@nestjs/common';
import { AppLogger } from './logger.service';
import { RequestLoggerMiddleware } from './request-logger.middleware';
import { LatencyModule } from '../latency/latency.module.js';

@Global()
@Module({
  imports: [LatencyModule],
  providers: [AppLogger, RequestLoggerMiddleware],
  exports: [AppLogger, RequestLoggerMiddleware],
})
export class LoggerModule {}
