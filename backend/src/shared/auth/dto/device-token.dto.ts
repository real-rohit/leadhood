import { IsIn, IsNotEmpty, IsString } from 'class-validator';

export class RegisterDeviceTokenDto {
  @IsString()
  @IsNotEmpty()
  token!: string;

  @IsIn(['android', 'ios'])
  platform!: 'android' | 'ios';
}

export class RemoveDeviceTokenDto {
  @IsString()
  @IsNotEmpty()
  token!: string;
}
