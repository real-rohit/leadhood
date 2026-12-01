import { Module, Global } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { RealtimeGateway } from './realtime.gateway';
import { SystemFlowService } from './system-flow.service';
import { DeviceSocketGateway } from './device-socket.gateway.js';
import { DeviceSocketHooksRegistry } from './device-socket.hooks.js';
import { RecordChangeInterceptor } from './record-change.interceptor.js';
import { RecordChangeService } from './record-change.service.js';

@Global()
@Module({
  imports: [JwtModule.register({})], // Uses dynamic secrets config in gateway verify
  // DeviceSocketGateway: the Capture extension's /device namespace (WS8 browser hands, nudges only).
  // The device module registers its hooks in DeviceSocketHooksRegistry, so realtime never imports it.
  providers: [
    RealtimeGateway,
    SystemFlowService,
    DeviceSocketGateway,
    DeviceSocketHooksRegistry,
    // Every record write (Postgres NOTIFY + code) → debounced `record.changed`.
    RecordChangeService,
    // App writes → `record.changed` (live dashboards / widgets, docs/dashboards/bridge-sdk.md).
    { provide: APP_INTERCEPTOR, useClass: RecordChangeInterceptor },
  ],
  exports: [RealtimeGateway, DeviceSocketHooksRegistry, RecordChangeService],
})
export class RealtimeModule {}
