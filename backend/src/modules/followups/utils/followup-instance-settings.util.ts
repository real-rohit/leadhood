import { BadRequestException } from '@nestjs/common';
import { parseFollowupHhmm } from './followup-send-window.util.js';

export type FollowupInstanceSettingsDto = {
  followupsEnabled?: boolean;
  followupMaxPerHour?: number | null;
  followupMinGapSeconds?: number | null;
  followupMaxPerDay?: number | null;
  followupStartTime?: string | null;
  followupEndTime?: string | null;
  followupTimezone?: string | null;
};

function optionalInt(
  value: number | null | undefined,
  min: number,
  max: number,
  label: string,
): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException(
      `${label} must be an integer between ${min} and ${max}, or empty for default`,
    );
  }
  return n;
}

export function buildFollowupSettingsSetObj(
  dto: FollowupInstanceSettingsDto,
): Record<string, unknown> {
  const setObj: Record<string, unknown> = { updatedAt: new Date() };
  if (dto.followupsEnabled !== undefined) {
    setObj.followupsEnabled = Boolean(dto.followupsEnabled);
  }
  const maxPerHour = optionalInt(
    dto.followupMaxPerHour,
    1,
    200,
    'Max follow-ups per hour',
  );
  if (maxPerHour !== undefined) setObj.followupMaxPerHour = maxPerHour;
  const minGap = optionalInt(
    dto.followupMinGapSeconds,
    5,
    3600,
    'Min gap (seconds)',
  );
  if (minGap !== undefined) setObj.followupMinGapSeconds = minGap;
  const maxPerDay = optionalInt(
    dto.followupMaxPerDay,
    1,
    1000,
    'Max follow-ups per day',
  );
  if (maxPerDay !== undefined) setObj.followupMaxPerDay = maxPerDay;

  if (dto.followupStartTime !== undefined) {
    if (dto.followupStartTime === null || dto.followupStartTime === '') {
      setObj.followupStartTime = null;
    } else {
      const parsed = parseFollowupHhmm(dto.followupStartTime);
      if (!parsed) {
        throw new BadRequestException('Start time must be HH:mm');
      }
      setObj.followupStartTime = parsed;
    }
  }
  if (dto.followupEndTime !== undefined) {
    if (dto.followupEndTime === null || dto.followupEndTime === '') {
      setObj.followupEndTime = null;
    } else {
      const parsed = parseFollowupHhmm(dto.followupEndTime);
      if (!parsed) {
        throw new BadRequestException('End time must be HH:mm');
      }
      setObj.followupEndTime = parsed;
    }
  }
  if (dto.followupTimezone !== undefined) {
    const tz = String(dto.followupTimezone || '').trim();
    setObj.followupTimezone = tz || null;
  }
  return setObj;
}
