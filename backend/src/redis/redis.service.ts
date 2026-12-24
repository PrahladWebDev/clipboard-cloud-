import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import Redis from 'ioredis';

type MemoryEntry = { value: string | Map<string, string>; expiresAt: number | null };

/**
 * Thin wrapper around ioredis.
 *
 * With no Redis at all (a quick local run) data is kept in memory. Once Redis
 * has been reached, it is the only store: during an outage calls fail with a
 * clear message, and work again as soon as Redis is back. Switching to memory
 * midway would silently split and then lose people's data.
 */
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis;
  private reached = false;
  private warned = false;
  private mem = new Map<string, MemoryEntry>();

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number(process.env.REDIS_PORT) || 6379,
      password: process.env.REDIS_PASSWORD || undefined,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 500, 10_000),
    });
    this.client.on('ready', () => {
      if (this.warned) this.logger.log('Redis is connected again.');
      this.reached = true;
      this.warned = false;
      this.mem.clear();
    });
    this.client.on('error', (err) => {
      if (this.warned) return;
      this.warned = true;
      this.logger.warn(
        this.reached
          ? `Redis connection lost (${err.message}). Reconnecting.`
          : `Redis unavailable (${err.message}). Using memory until it can be reached; data is lost on restart.`,
      );
    });
  }

  /** Gives Redis a moment, so the first requests don't land in memory. */
  async onModuleInit() {
    const connecting = this.client.connect().catch(() => undefined);
    await Promise.race([connecting, new Promise((r) => setTimeout(r, 2000).unref())]);
  }

  onModuleDestroy() {
    this.client.disconnect();
  }

  private async run<T>(live: (c: Redis) => Promise<T>, memory: () => T): Promise<T> {
    if (this.client.status === 'ready') {
      try {
        return await live(this.client);
      } catch (err) {
        this.logger.error(`Redis operation failed: ${(err as Error).message}`);
        throw new ServiceUnavailableException('Storage is busy. Try again in a moment.');
      }
    }
    if (!this.reached) return memory();
    throw new ServiceUnavailableException('Storage is reconnecting. Try again in a moment.');
  }

  private entry(key: string): MemoryEntry | undefined {
    const found = this.mem.get(key);
    if (found?.expiresAt && found.expiresAt <= Date.now()) {
      this.mem.delete(key);
      return undefined;
    }
    return found;
  }

  private memHash(key: string): Map<string, string> {
    let found = this.entry(key);
    if (!found) {
      found = { value: new Map(), expiresAt: null };
      this.mem.set(key, found);
    }
    return found.value as Map<string, string>;
  }

  /** `ttl` is in seconds. Every key this app writes should have one. */
  async set(key: string, value: string, ttl?: number): Promise<void> {
    await this.run<unknown>(
      (c) => (ttl ? c.set(key, value, 'EX', ttl) : c.set(key, value)),
      () => this.mem.set(key, { value, expiresAt: ttl ? Date.now() + ttl * 1000 : null }),
    );
  }

  /** Sets the key only if it is free. Returns whether it was. */
  async claim(key: string, value: string, ttl: number): Promise<boolean> {
    return this.run(
      async (c) => (await c.set(key, value, 'EX', ttl, 'NX')) === 'OK',
      () => {
        if (this.entry(key)) return false;
        this.mem.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
        return true;
      },
    );
  }

  async get(key: string): Promise<string | null> {
    return this.run((c) => c.get(key), () => (this.entry(key)?.value as string) ?? null);
  }

  /** Deletes the key; returns whether it existed. */
  async del(key: string): Promise<boolean> {
    return this.run(
      async (c) => (await c.del(key)) === 1,
      () => Boolean(this.entry(key)) && this.mem.delete(key),
    );
  }

  async expire(key: string, ttl: number): Promise<void> {
    await this.run<unknown>(
      (c) => c.expire(key, ttl),
      () => {
        const found = this.entry(key);
        if (found) found.expiresAt = Date.now() + ttl * 1000;
      },
    );
  }

  async hset(key: string, field: string, value: string): Promise<void> {
    await this.run<unknown>((c) => c.hset(key, field, value), () => this.memHash(key).set(field, value));
  }

  async hget(key: string, field: string): Promise<string | null> {
    return this.run((c) => c.hget(key, field), () => this.memHash(key).get(field) ?? null);
  }

  async hall(key: string): Promise<Record<string, string>> {
    return this.run((c) => c.hgetall(key), () => Object.fromEntries(this.memHash(key)));
  }

  /** Removes fields; returns how many were there. */
  async hdel(key: string, ...fields: string[]): Promise<number> {
    if (!fields.length) return 0;
    return this.run(
      (c) => c.hdel(key, ...fields),
      () => fields.filter((f) => this.memHash(key).delete(f)).length,
    );
  }

  /** Only for bringing over data written by older versions. */
  async legacyKeys(prefix: string): Promise<string[]> {
    return this.run(async (c) => {
      const keys: string[] = [];
      let cursor = '0';
      do {
        const [next, page] = await c.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 500);
        cursor = next;
        keys.push(...page);
      } while (cursor !== '0');
      return keys;
    }, () => []);
  }

  async legacyString(key: string): Promise<string | null> {
    return this.run(async (c) => ((await c.type(key)) === 'string' ? c.get(key) : null), () => null);
  }

  async legacyList(key: string): Promise<string[]> {
    return this.run(async (c) => ((await c.type(key)) === 'list' ? c.lrange(key, 0, -1) : []), () => []);
  }
}
