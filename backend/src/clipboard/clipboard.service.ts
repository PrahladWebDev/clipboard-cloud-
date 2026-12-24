import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { RedisService } from '../redis/redis.service';
import { itemsKey } from '../pairing/pairing.service';
import { ClipboardItem, EditClipboardItemDto, PushClipboardItemDto } from './dto/clipboard-item.dto';

export interface Requester {
  memberId: string;
  isHost: boolean;
}

/** What devices are shown: an unopened one-time item never carries its content. */
export function publicItem(item: ClipboardItem): ClipboardItem {
  return item.burn ? { ...item, content: '' } : item;
}

@Injectable()
export class ClipboardService {
  private historyLimit = Number(process.env.CLIPBOARD_HISTORY_LIMIT) || 20;
  private lastStamp = 0;

  constructor(private readonly redis: RedisService) {}

  async addItem(
    sessionId: string,
    dto: PushClipboardItemDto,
    sender?: { memberId: string; label: string },
    ttlSeconds = 86_400,
  ): Promise<ClipboardItem> {
    const isText = dto.type === 'text' || dto.type === 'url';
    if (isText && !dto.content) throw new BadRequestException('There is nothing to send.');
    // Always later than the item before, so the order is never in doubt.
    this.lastStamp = Math.max(Date.now(), this.lastStamp + 1);
    const item: ClipboardItem = {
      id: uuidv4(),
      type: dto.type,
      content: isText ? dto.content : '',
      fileName: isText ? undefined : dto.fileName,
      fileUrl: isText ? undefined : dto.fileUrl,
      mimeType: isText ? undefined : dto.mimeType,
      encrypted: !!dto.encrypted,
      burn: isText && !!dto.burn,
      deviceLabel: sender?.label,
      description: dto.description,
      pinned: false,
      createdAt: this.lastStamp,
      senderId: sender?.memberId,
    };
    const key = itemsKey(sessionId);
    await this.redis.hset(key, item.id, JSON.stringify(item));
    await this.redis.expire(key, ttlSeconds);

    // Pinned items don't count towards the limit and are never dropped.
    const unpinned = (await this.getHistory(sessionId)).filter((i) => !i.pinned);
    await this.redis.hdel(key, ...unpinned.slice(this.historyLimit).map((i) => i.id));
    return item;
  }

  async getHistory(sessionId: string): Promise<ClipboardItem[]> {
    const all = await this.redis.hall(itemsKey(sessionId));
    return Object.values(all)
      .map((raw) => JSON.parse(raw) as ClipboardItem)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  private async find(sessionId: string, itemId: string): Promise<ClipboardItem> {
    const raw = await this.redis.hget(itemsKey(sessionId), String(itemId));
    if (!raw) throw new NotFoundException('That item is gone.');
    return JSON.parse(raw);
  }

  private mayChange(item: ClipboardItem, by: Requester, what: string) {
    if (!by.isHost && (!item.senderId || item.senderId !== by.memberId)) {
      throw new ForbiddenException(`Only the sender or the host can ${what} this.`);
    }
  }

  async setPinned(sessionId: string, itemId: string, pinned: boolean) {
    const item = await this.find(sessionId, itemId);
    await this.redis.hset(itemsKey(sessionId), item.id, JSON.stringify({ ...item, pinned: !!pinned }));
  }

  async editItem(sessionId: string, itemId: string, dto: EditClipboardItemDto, by: Requester) {
    const item = await this.find(sessionId, itemId);
    this.mayChange(item, by, 'edit');
    if (item.burn || (item.type !== 'text' && item.type !== 'url')) {
      throw new BadRequestException('Only text and links can be edited.');
    }
    await this.redis.hset(
      itemsKey(sessionId),
      item.id,
      JSON.stringify({ ...item, type: dto.type, content: dto.content, editedAt: Date.now() }),
    );
  }

  /** Opens a one-time item. Whoever gets here first is the only one to see it. */
  async reveal(sessionId: string, itemId: string, by: Requester): Promise<ClipboardItem> {
    const item = await this.find(sessionId, itemId);
    if (!item.burn) return item;
    if (item.senderId === by.memberId) {
      throw new ForbiddenException('You sent this. It is waiting for another device to open it.');
    }
    if (!(await this.redis.hdel(itemsKey(sessionId), item.id))) {
      throw new NotFoundException('Another device has already opened this.');
    }
    return item;
  }

  async deleteItem(sessionId: string, itemId: string, by: Requester) {
    const item = await this.find(sessionId, itemId);
    this.mayChange(item, by, 'delete');
    await this.redis.hdel(itemsKey(sessionId), item.id);
  }

  /** Removes everything except pinned items. */
  async clearHistory(sessionId: string): Promise<void> {
    const loose = (await this.getHistory(sessionId)).filter((i) => !i.pinned);
    await this.redis.hdel(itemsKey(sessionId), ...loose.map((i) => i.id));
  }
}
