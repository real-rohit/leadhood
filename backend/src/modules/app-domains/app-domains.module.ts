import { Global, Module } from '@nestjs/common';
import { AppDomainService } from './app-domain.service.js';
import {
  AppDomainController,
  PublicAppDomainController,
} from './app-domain.controller.js';

/**
 * White-label Leadhood on the business's own domain. Global: auth, team invites, notifications and
 * the website domains' Traefik list read it.
 */
@Global()
@Module({
  controllers: [PublicAppDomainController, AppDomainController],
  providers: [AppDomainService],
  exports: [AppDomainService],
})
export class AppDomainsModule {}
