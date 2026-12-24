import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { createHmac } from 'crypto';
import { SessionGuard } from '../pairing/session.guard';
import { ClipboardGateway } from './clipboard.gateway';
import { ClipboardService, publicItem } from './clipboard.service';
import { PushClipboardItemDto } from './dto/clipboard-item.dto';

/** The same clipboard over plain HTTP, for the browser extension and phone sharing. */
@UseGuards(SessionGuard)
@Controller('clipboard')
export class ClipboardController {
  constructor(
    private readonly clipboardService: ClipboardService,
    private readonly gateway: ClipboardGateway,
  ) {}

  @Get('items')
  async items(@Req() req: any) {
    return (await this.clipboardService.getHistory(req.session.sessionId)).map(publicItem);
  }

  @Post('items')
  async push(@Req() req: any, @Body() dto: PushClipboardItemDto) {
    return publicItem(await this.gateway.publish(req.session, req.member, dto));
  }

  /** Servers that help two devices find each other for a direct transfer. */
  @Get('ice')
  ice() {
    const servers: any[] = [{ urls: 'stun:stun.l.google.com:19302' }];
    const urls = (process.env.TURN_URLS || '').split(',').map((u) => u.trim()).filter(Boolean);
    if (urls.length && process.env.TURN_SECRET) {
      // coturn's "use-auth-secret": a login that stops working after 6 hours.
      const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:clipboard`;
      const credential = createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
      servers.push({ urls, username, credential });
    }
    return { iceServers: servers };
  }
}
