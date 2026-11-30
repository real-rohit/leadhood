import { Controller, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { CustomDashboardsService } from '../custom-dashboards/custom-dashboards.service.js';
import { CustomWidgetsService } from '../custom-widgets/custom-widgets.service.js';
import { McpDashboardBridgeController } from './mcp-dashboard-bridge.controller.js';
import { McpExecutorService } from './mcp-executor.service.js';

/**
 * Data bridge for Widget Studio widgets: POST /custom-widgets/:id/tools/:name. Exactly the
 * dashboard bridge (same roles, approvals and errors; it inherits the route), only the "may this
 * viewer open it" check asks about the widget instead of a dashboard. A widget embedded in a
 * dashboard calls through that dashboard's bridge instead.
 */
@Controller('custom-widgets')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class McpWidgetBridgeController extends McpDashboardBridgeController {
  constructor(executor: McpExecutorService, widgets: CustomWidgetsService) {
    const viewCheck = {
      assertCanView: (viewer: Parameters<CustomWidgetsService['assertCanView']>[0], id: string) =>
        widgets.assertCanView(viewer, id),
    };
    super(executor, viewCheck as unknown as CustomDashboardsService);
  }
}
