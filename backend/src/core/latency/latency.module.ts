import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { LatencySampler } from './latency-sampler.service.js';
import { LatencyController } from './latency.controller.js';
import { bindLatencySampler } from './timed-fetch.util.js';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [LatencyController],
  providers: [
    LatencySampler,
    {
      provide: 'LATENCY_SAMPLER_BIND',
      useFactory: (sampler: LatencySampler) => {
        bindLatencySampler(sampler);
        return true;
      },
      inject: [LatencySampler],
    },
  ],
  exports: [LatencySampler],
})
export class LatencyModule {}
