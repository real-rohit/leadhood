import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { DASHBOARD_ICONS } from '../../custom-dashboards/dashboard-icons.js';
import {
  CUSTOM_WIDGET_MAX_HTML,
  MAX_WIDGETS_PER_DASHBOARD,
  WIDGET_COLORS,
  WIDGET_SIZES,
} from '../custom-widgets.util.js';

/** Fields every widget write may carry (name and html are added per write below). */
class WidgetFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsIn(DASHBOARD_ICONS)
  icon?: string;

  @IsOptional()
  @IsIn(WIDGET_COLORS)
  color?: string;

  @IsOptional()
  @IsArray()
  @IsIn(WIDGET_SIZES, { each: true })
  sizes?: string[];

  @IsOptional()
  @IsIn(WIDGET_SIZES)
  defaultSize?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  tools?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  prompt?: string;

  @IsOptional()
  @IsIn(['draft', 'published'])
  status?: string;

  @IsOptional()
  @IsArray()
  @IsIn(['manager', 'agent'], { each: true })
  visibleToRoles?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  visibleToUserIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class UpdateCustomWidgetDto extends WidgetFieldsDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(CUSTOM_WIDGET_MAX_HTML)
  html?: string;
}

export class CreateCustomWidgetDto extends WidgetFieldsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(CUSTOM_WIDGET_MAX_HTML)
  html!: string;
}

export class GenerateWidgetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  prompt!: string;

  /** Change this widget (a new version) instead of making a new draft. */
  @IsOptional()
  @IsUUID()
  widgetId?: string;

  /** Write it but do not save (preview only). */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class FromDashboardDto {
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  /** Publish them for the dashboard's own audience right away (default: drafts). */
  @IsOptional()
  @IsBoolean()
  publish?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_WIDGETS_PER_DASHBOARD)
  max?: number;
}

export class PlaceWidgetDto {
  @ValidateIf((o: PlaceWidgetDto) => !o.dashboardId)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  deskId?: string;

  @ValidateIf((o: PlaceWidgetDto) => !o.deskId)
  @IsUUID()
  dashboardId?: string;

  @IsOptional()
  @IsIn(WIDGET_SIZES)
  size?: string;
}
