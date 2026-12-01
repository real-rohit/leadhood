import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { ColonyController } from './colony.controller.js';
import { ColonyService } from './colony.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [ColonyController],
  providers: [ColonyService],
  exports: [ColonyService],
})
export class ColonyModule {}
