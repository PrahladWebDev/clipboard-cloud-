import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as webpush from 'web-push';
import { RedisService } from '../redis/redis.service';
import { pushKey } from '../pairing/pairing.service';
import { Setting, SettingDocument } from './setting.schema';

// The browsers' own push servers. Anything else is refused, or this server
// could be made to send requests to any address.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];

@Injectable()
export class PushService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PushService.name);
  publicKey: string | null = null;

  constructor(
    private readonly redis: RedisService,
    @InjectModel(Setting.name) private readonly settings: Model<SettingDocument>,
  ) {}

  /** Uses the keys from .env, or makes a pair once and keeps it in MongoDB. */
  async onApplicationBootstrap() {
    try {
      let keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
      if (!keys.publicKey || !keys.privateKey) {
        const stored = await this.settings.findOneAndUpdate(
          { name: 'vapid' },
          { $setOnInsert: { value: JSON.stringify(webpush.generateVAPIDKeys()) } },
          { upsert: true, new: true },
        );
        keys = JSON.parse(stored.value);
      }
      const site = process.env.CORS_ORIGIN || '';
      webpush.setVapidDetails(site.startsWith('https://') ? site : 'https://clipboard.prahladsingh.in', keys.publicKey, keys.privateKey);
      this.publicKey = keys.publicKey;
    } catch (err) {
      this.logger.warn(`Push notifications are off: ${(err as Error).message}`);
    }
  }

  async subscribe(sessionId: string, memberId: string, subscription: any, ttl: number) {
    let host = '';
    try {
      const url = new URL(subscription?.endpoint);
      if (url.protocol === 'https:' && !url.port) host = url.hostname;
    } catch { /* refused below */ }
    const { p256dh, auth } = subscription?.keys || {};
    if (!PUSH_HOSTS.some((h) => h.test(host)) || typeof p256dh !== 'string' || typeof auth !== 'string') {
      throw new BadRequestException('This browser\'s notifications are not supported.');
    }
    const clean = { endpoint: String(subscription.endpoint).slice(0, 2000), keys: { p256dh, auth } };
    await this.redis.hset(pushKey(sessionId), memberId, JSON.stringify(clean));
    await this.redis.expire(pushKey(sessionId), ttl);
  }

  async unsubscribe(sessionId: string, memberId: string) {
    await this.redis.hdel(pushKey(sessionId), memberId);
  }

  /** Says that something arrived, never what it was. */
  async notify(sessionId: string, fromMemberId: string, title: string) {
    if (!this.publicKey) return;
    const all = await this.redis.hall(pushKey(sessionId));
    const payload = JSON.stringify({ title, url: `/clipboard/${sessionId}`, tag: sessionId });
    await Promise.all(
      Object.entries(all)
        .filter(([memberId]) => memberId !== fromMemberId)
        .map(async ([memberId, raw]) => {
          try {
            await webpush.sendNotification(JSON.parse(raw), payload, { TTL: 3600, timeout: 10_000 });
          } catch (err: any) {
            if (err?.statusCode === 404 || err?.statusCode === 410) await this.unsubscribe(sessionId, memberId);
            else this.logger.debug(`Push failed: ${err?.message}`);
          }
        }),
    );
  }
}
