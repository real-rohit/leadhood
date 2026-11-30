import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { PortfolioService } from './portfolio.service.js';

/** Cross-org view for the org switcher: lives beside /auth/organizations. */
@Controller('auth/organizations')
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get('overview')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  overview(@CurrentUser('id') userId: string) {
    return this.portfolio.overview(userId);
  }
}
