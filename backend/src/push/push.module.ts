import { Controller, Get, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushService } from './push.service';
import { Setting, SettingSchema } from './setting.schema';

@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('key')
  key() {
    return { publicKey: this.push.publicKey };
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: Setting.name, schema: SettingSchema }])],
  controllers: [PushController],
  providers: [PushService],
  exports: [PushService],
})
export class PushModule {}
