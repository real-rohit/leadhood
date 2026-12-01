import { IsArray, IsBoolean, IsObject, IsOptional, IsString } from 'class-validator';

export class McpOAuthConsentDto {
  @IsString()
  clientId!: string;

  @IsString()
  redirectUri!: string;

  @IsString()
  @IsOptional()
  state?: string;

  @IsString()
  @IsOptional()
  codeChallenge?: string;

  @IsString()
  @IsOptional()
  codeChallengeMethod?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  scopes?: string[];

  @IsString()
  @IsOptional()
  clientType?: string;
}

export class McpKeyUpdateDto {
  /** Also work in every other org where this person is owner or admin. */
  @IsBoolean()
  allOrganizations!: boolean;
}

export class CallWebMcpToolDto {
  @IsOptional()
  @IsObject()
  args?: Record<string, unknown>;
}

export class UpdateWebMcpSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  allowChanges?: boolean;
}
