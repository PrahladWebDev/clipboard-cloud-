import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { FilesModule } from '../files/files.module';
import { PairingModule } from '../pairing/pairing.module';
import { AuthModule } from '../auth/auth.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { SavedSnippet, SavedSnippetSchema } from './schemas/saved-snippet.schema';

@Module({
  imports: [
    AuthModule,
    FilesModule,
    PairingModule,
    MongooseModule.forFeature([
      { name: SavedSnippet.name, schema: SavedSnippetSchema },
    ]),
  ],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
