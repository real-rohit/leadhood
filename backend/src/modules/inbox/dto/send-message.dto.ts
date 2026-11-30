import { ArrayMaxSize, IsArray, IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class SendMessageDto {
  @IsString()
  @IsNotEmpty()
  content!: string;

  /** Optional WhatsApp instance override (e.g. switch DoubleTick → Evolution). */
  @IsOptional()
  @IsString()
  providerInstanceId?: string;

  /**
   * Products this message shows (product picker / MCP). Saved on the message so the inbox can show
   * the team the vendor behind a vendor product (vendor-product-source.util.ts).
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  productIds?: string[];
}
