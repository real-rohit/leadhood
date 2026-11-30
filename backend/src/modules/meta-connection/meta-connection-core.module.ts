import { Global, Module } from '@nestjs/common';
import { MetaTokenService } from './meta-token.service.js';
import { MetaConnectionStore } from './meta-connection.store.js';

/**
 * Global on purpose: every Meta feature (ads, lead forms, Messenger, Instagram, WhatsApp Cloud,
 * catalog, Conversions API) asks MetaTokenService for its token. It only needs the database, so
 * it cannot create an import cycle between those feature modules.
 */
@Global()
@Module({
  providers: [MetaTokenService, MetaConnectionStore],
  exports: [MetaTokenService, MetaConnectionStore],
})
export class MetaConnectionCoreModule {}
