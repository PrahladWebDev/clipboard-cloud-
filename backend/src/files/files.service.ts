import { BadRequestException, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { existsSync, mkdirSync, promises as fsp } from 'fs';
import { extname, join, resolve } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { RedisService } from '../redis/redis.service';

export const uploadDir = resolve(process.env.UPLOAD_DIR || './uploads');
const savedDir = join(uploadDir, 'saved');
// Uploaded files are deleted this many hours after upload (default 24h).
export const fileTtlHours = Number(process.env.FILE_TTL_HOURS) || 24;
export const fileTtlMs = fileTtlHours * 3_600_000;
const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const LINK_MS = 6 * 3_600_000; // how long a link to a saved file works

export interface FileInfo {
  sessionId: string;
  original: string;
  mimeType: string;
}

const infoKey = (name: string) => `cc:file:${name}`;
const nameOf = (fileUrl?: string) => /^\/api\/files\/([a-f0-9-]{36}(?:\.[a-z0-9]+)?)$/i.exec(fileUrl || '')?.[1];

@Injectable()
export class FilesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FilesService.name);
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(private readonly redis: RedisService) {
    mkdirSync(savedDir, { recursive: true });
  }

  async onApplicationBootstrap() {
    await this.bringOverOldFiles().catch(() => undefined);
    this.cleanup();
    this.cleanupTimer = setInterval(() => this.cleanup(), CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  async register(name: string, info: FileInfo) {
    await this.redis.set(infoKey(name), JSON.stringify(info), Math.ceil(fileTtlMs / 1000) + 3600);
  }

  async info(name: string): Promise<FileInfo | null> {
    const raw = await this.redis.get(infoKey(name));
    return raw ? JSON.parse(raw) : null;
  }

  /** The shared file behind an address, if it belongs to this session. */
  async inSession(fileUrl: string, sessionId: string): Promise<{ name: string; info: FileInfo } | null> {
    const name = nameOf(fileUrl);
    const info = name && (await this.info(name));
    return info && info.sessionId === sessionId ? { name, info } : null;
  }

  sharedPath(name: string): string | null {
    const path = nameOf(`/api/files/${name}`) ? join(uploadDir, name) : null;
    return path && existsSync(path) ? path : null;
  }

  savedPath(name: string): string | null {
    const path = nameOf(`/api/files/${name}`) ? join(savedDir, name) : null;
    return path && existsSync(path) ? path : null;
  }

  /** Copies a shared file for an account, so it outlives the 24 hours. */
  async keep(name: string): Promise<{ savedName: string; size: number }> {
    const from = this.sharedPath(name);
    if (!from) throw new BadRequestException('This file has already been deleted.');
    const savedName = `${uuidv4()}${extname(name)}`;
    const to = join(savedDir, savedName);
    await fsp.copyFile(from, to);
    return { savedName, size: (await fsp.stat(to)).size };
  }

  async sizeOf(name: string): Promise<number> {
    const path = this.sharedPath(name);
    return path ? (await fsp.stat(path)).size : 0;
  }

  async dropSaved(savedName: string) {
    const path = this.savedPath(savedName);
    if (path) await fsp.unlink(path).catch(() => undefined);
  }

  private sign(name: string, until: number) {
    return createHmac('sha256', process.env.JWT_SECRET || 'dev-secret-change-me').update(`file:${name}:${until}`).digest('base64url');
  }

  /** An address for a saved file that works for a few hours, in an <img> too. */
  savedLink(savedName: string): string {
    const until = Date.now() + LINK_MS;
    return `/api/files/saved/${savedName}?until=${until}&sig=${this.sign(savedName, until)}`;
  }

  checkLink(name: string, until: string, sig: string): boolean {
    if (typeof until !== 'string' || typeof sig !== 'string' || !(Number(until) > Date.now())) return false;
    const good = Buffer.from(this.sign(name, Number(until)));
    const given = Buffer.from(sig);
    return good.length === given.length && timingSafeEqual(good, given);
  }

  /** Deletes every shared file older than the limit. Saved copies stay. */
  private async cleanup() {
    try {
      for (const entry of await fsp.readdir(uploadDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const full = join(uploadDir, entry.name);
        try {
          if (Date.now() - (await fsp.stat(full)).mtimeMs < fileTtlMs) continue;
          await fsp.unlink(full);
          await this.redis.del(infoKey(entry.name));
          this.logger.log(`Deleted expired upload ${entry.name}`);
        } catch {
          // file vanished or is locked: try again next sweep
        }
      }
    } catch (err) {
      this.logger.warn(`Upload cleanup failed: ${(err as Error).message}`);
    }
  }

  /** Files uploaded through the previous version keep working until they expire. */
  private async bringOverOldFiles() {
    for (const name of await fsp.readdir(uploadDir)) {
      const sessionId = await this.redis.legacyString(`file-owner:${name}`);
      if (!sessionId) continue;
      const original = (await this.redis.legacyString(`file-name:${name}`)) || name;
      await this.register(name, { sessionId, original, mimeType: '' });
      await this.redis.del(`file-owner:${name}`);
      await this.redis.del(`file-name:${name}`);
    }
  }
}
