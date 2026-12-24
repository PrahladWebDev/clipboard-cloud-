import { Module } from '@nestjs/common';
import { PairingModule } from '../pairing/pairing.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Module({
  imports: [PairingModule],
  controllers: [FilesController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
