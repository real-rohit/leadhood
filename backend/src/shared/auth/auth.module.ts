import { EmailModule } from '../../modules/email/email.module.js';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../../core/database/database.module';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { SuperAdminGuard } from './guards/super-admin.guard';
import { OrganizationRoleGuard } from './guards/organization-role.guard';
import { JwtStrategy } from './strategies/jwt.strategy';
import { SuperAdminElevationService } from './super-admin-gate/super-admin-elevation.service';
import { BullModule } from '@nestjs/bullmq';
import { WhatsAppOtpService } from './whatsapp-otp.service';
import { SignupTrialService } from '../../modules/onboarding/signup-trial.service.js';

@Module({
  imports: [
    DatabaseModule,
    ConfigModule,
    EmailModule,
    BullModule.registerQueue({ name: 'outbound-messages' }),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: configService.get<string>(
            'JWT_ACCESS_EXPIRATION',
          ) as unknown as number,
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    SuperAdminElevationService,
    WhatsAppOtpService,
    SignupTrialService,
    JwtAuthGuard,
    SuperAdminGuard,
    OrganizationRoleGuard,
  ],
  exports: [
    AuthService,
    SuperAdminElevationService,
    SignupTrialService,
    JwtAuthGuard,
    SuperAdminGuard,
    OrganizationRoleGuard,
    JwtModule,
    PassportModule,
  ],
})
export class AuthModule {}
