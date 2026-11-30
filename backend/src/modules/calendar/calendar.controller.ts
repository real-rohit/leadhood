import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { CalendarService } from './calendar.service.js';
import { CALENDAR_ITEM_TYPES, type CalendarItemType } from './calendar.types.js';

type AuthReq = { user: { id: string; organizationId: string; role: string } };

const viewerOf = (req: AuthReq) => ({
  organizationId: req.user.organizationId,
  userId: req.user.id,
  role: req.user.role,
});

export function parseTypes(raw?: string): CalendarItemType[] | undefined {
  if (!raw) return undefined;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is CalendarItemType => (CALENDAR_ITEM_TYPES as readonly string[]).includes(s));
  return list.length ? list : undefined;
}

@Controller('calendar')
@UseGuards(JwtAuthGuard)
export class CalendarController {
  constructor(private readonly calendarService: CalendarService) {}

  /** Old read: open follow-ups + tasks only. */
  @Get('events')
  async getEvents(
    @Req() req: AuthReq,
    @Query('from') fromStr?: string,
    @Query('to') toStr?: string,
  ) {
    const from = fromStr ? new Date(fromStr) : null;
    const to = toStr ? new Date(toStr) : null;
    if (!from || Number.isNaN(from.getTime()) || !to || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Valid "from" and "to" query params are required');
    }
    if (to.getTime() < from.getTime()) {
      throw new BadRequestException('"to" must not be before "from"');
    }

    return this.calendarService.getEvents(req.user.organizationId, from, to, {
      userId: req.user.id,
      role: req.user.role,
    });
  }

  /** Everything scheduled that the viewer may see, with people, warnings and work hours. */
  @Get('view')
  async view(
    @Req() req: AuthReq,
    @Query('from') fromStr?: string,
    @Query('to') toStr?: string,
    @Query('types') types?: string,
  ) {
    const { from, to } = CalendarService.parseRange(fromStr, toStr);
    return this.calendarService.getView(viewerOf(req), from, to, { types: parseTypes(types) });
  }

  /** One person's day: counts, next item, warnings and free slots. */
  @Get('day')
  async day(
    @Req() req: AuthReq,
    @Query('date') date?: string,
    @Query('personId') personId?: string,
    @Query('minutes') minutes?: string,
  ) {
    return this.calendarService.getDay(viewerOf(req), date, {
      personId: personId || undefined,
      minutes: minutes ? Number(minutes) : undefined,
    });
  }

  @Post('items/:key/move')
  async move(@Req() req: AuthReq, @Param('key') key: string, @Body() body: { startAt?: string }) {
    return this.calendarService.move(viewerOf(req), key, String(body?.startAt ?? ''));
  }

  @Post('items/:key/done')
  async done(@Req() req: AuthReq, @Param('key') key: string) {
    return this.calendarService.complete(viewerOf(req), key);
  }
}
