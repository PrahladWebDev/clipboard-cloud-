import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PairingService } from '../pairing/pairing.service';
import { AccountService } from './account.service';
import { OpenPersonalDto, SaveSnippetDto, UpdateSnippetDto } from './dto';

@UseGuards(JwtAuthGuard)
@Controller('account')
export class AccountController {
  constructor(
    private readonly accountService: AccountService,
    private readonly pairing: PairingService,
  ) {}

  /** The clipboard shared by every device signed in to this account. */
  @Post('devices')
  async openPersonal(@Req() req: any, @Body() dto: OpenPersonalDto) {
    return this.pairing.openPersonal(req.user.userId, dto.deviceLabel);
  }

  @Post('snippets')
  async save(@Req() req: any, @Body() dto: SaveSnippetDto) {
    return this.accountService.saveSnippet(req.user.userId, dto);
  }

  @Get('snippets')
  async list(@Req() req: any) {
    return this.accountService.listSnippets(req.user.userId);
  }

  @Patch('snippets/:id')
  async update(@Req() req: any, @Param('id') id: string, @Body() dto: UpdateSnippetDto) {
    return this.accountService.updateSnippet(req.user.userId, id, dto);
  }

  @Delete('snippets/:id')
  async remove(@Req() req: any, @Param('id') id: string) {
    return this.accountService.deleteSnippet(req.user.userId, id);
  }
}
