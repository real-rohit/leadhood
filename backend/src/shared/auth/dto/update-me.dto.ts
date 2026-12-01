import {
  IsEmail,
  IsOptional,
  IsString,
  IsBoolean,
  IsArray,
  IsInt,
  Min,
  MinLength,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/** OS permission snapshot reported by the mobile app. */
export class MobilePermissionsDto {
  @IsOptional()
  @IsBoolean()
  phone?: boolean;

  @IsOptional()
  @IsBoolean()
  audio?: boolean;

  @IsOptional()
  @IsBoolean()
  notifications?: boolean;

  @IsOptional()
  @IsBoolean()
  exactAlarm?: boolean;

  /** READ_CALL_LOG — without it the phone log spine is blind. */
  @IsOptional()
  @IsBoolean()
  callLog?: boolean;

  /** Exempt from Doze / OEM battery killing of the monitor service. */
  @IsOptional()
  @IsBoolean()
  batteryExempt?: boolean;
}

/**
 * Whether the device can actually capture calls right now, as measured on the
 * device. A folder we cannot read looks identical to a quiet day, so the app
 * reports the difference instead of leaving owners to guess.
 */
export class MobileCallCaptureDto {
  @IsOptional()
  @IsBoolean()
  folderReadable?: boolean;

  @IsOptional()
  @IsBoolean()
  folderExists?: boolean;

  /** The OS sees call audio our folder walk cannot — wrong or hidden folder. */
  @IsOptional()
  @IsBoolean()
  folderBlindSpot?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  recentFileCount?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  uploadsWaiting?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  uploadsFailed?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  unmatchedCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  oldestWaitingAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  lastUploadedAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  checkedAt?: string;

  /** Last successful CallLog journal POST from this phone. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  journalSyncedAt?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  journalRowsSent?: number;

  /** Rows dropped on the phone as an OEM timestamp dump. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  journalRowsDropped?: number;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  journalLastError?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  recordingScannedAt?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  recordingFilesSeen?: number;

  /**
   * False when the phone's default dialer keeps recordings private (Google
   * Phone) — no app can upload them, whatever the folder settings.
   */
  @IsOptional()
  @IsBoolean()
  recordingSupported?: boolean;

  /** Default dialer package, e.g. com.google.android.dialer. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  defaultDialer?: string;
}

/** Device preferences that should survive app reinstall (synced via user profile). */
export class MobileAppSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  callRecordingFolder?: string;

  @IsOptional()
  @IsBoolean()
  autoUploadCallRecordings?: boolean;

  @IsOptional()
  @IsBoolean()
  saveUnmatchedCallRecordings?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  quickReplies?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  preferredLabels?: string[];

  /** App version name e.g. 1.0.0 */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  appVersion?: string;

  /** Android versionCode / iOS build number */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  buildNumber?: number;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  platform?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => MobilePermissionsDto)
  permissions?: MobilePermissionsDto;

  @IsOptional()
  @IsBoolean()
  callMonitorEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  callMonitorRunning?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => MobileCallCaptureDto)
  callCapture?: MobileCallCaptureDto;

  /** Client may send; server overwrites with now when health fields are present. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  healthReportedAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  deviceManufacturer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  deviceModel?: string;

  /** True only while the Leadhood app is in the foreground. */
  @IsOptional()
  @IsBoolean()
  appInForeground?: boolean;
}

export class UpdateMeDto {
  /** Upload this phone's call logs + recordings (not for agents). */
  @IsOptional()
  @IsBoolean()
  callSyncEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  whatsappNumber?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => MobileAppSettingsDto)
  mobileAppSettings?: MobileAppSettingsDto;
}

export class ChangeMyPasswordDto {
  /** Not needed only when the account has no password yet (WhatsApp code sign-up). */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}

export class DeleteMyAccountDto {
  @IsString()
  @MinLength(1)
  password!: string;
}
