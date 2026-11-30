import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { S3StorageService } from './s3-storage.service.js';
import { StorageService } from './storage.service.js';
import { StorageRetentionService } from './storage-retention.service.js';
import { LogRetentionService } from './log-retention.service.js';
import { StorageController } from './storage.controller.js';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [StorageController],
  providers: [S3StorageService, StorageService, StorageRetentionService, LogRetentionService],
  exports: [StorageService, S3StorageService],
})
export class StorageModule {}
