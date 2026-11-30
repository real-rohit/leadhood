import { Module, forwardRef } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { VastuController } from './vastu.controller.js';
import { PublicVastuController } from './public-vastu.controller.js';
import { VastuService } from './vastu.service.js';

@Module({
  imports: [forwardRef(() => AiModule)],
  controllers: [VastuController, PublicVastuController],
  providers: [VastuService],
  exports: [VastuService],
})
export class VastuModule {}
