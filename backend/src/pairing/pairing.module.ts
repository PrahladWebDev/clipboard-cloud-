import { Module } from '@nestjs/common';
import { PairingController } from './pairing.controller';
import { PairingService } from './pairing.service';
import { SessionGuard } from './session.guard';

@Module({
  controllers: [PairingController],
  providers: [PairingService, SessionGuard],
  exports: [PairingService, SessionGuard],
})
export class PairingModule {}
