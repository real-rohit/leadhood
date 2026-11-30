import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  ConnectedAppsController,
  ConnectedAppsOAuthCallbackController,
  ConnectedAppsSharedAdminController,
} from './connected-apps.controller.js';
import { ConnectedAppsService } from './connected-apps.service.js';
import { McpAppClient } from './mcp-app.client.js';

/** Settings → Connected Apps: OAuth connections from the CRM to outside MCP services. */
@Module({
  imports: [NotificationsModule],
  // The callback controller comes first so `oauth/callback` never matches `:provider`.
  controllers: [
    ConnectedAppsOAuthCallbackController,
    ConnectedAppsSharedAdminController,
    ConnectedAppsController,
  ],
  providers: [ConnectedAppsService, McpAppClient],
  exports: [ConnectedAppsService, McpAppClient],
})
export class ConnectedAppsModule {}
