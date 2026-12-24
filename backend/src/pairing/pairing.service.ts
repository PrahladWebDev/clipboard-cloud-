import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  UnauthorizedException,
} from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { RedisService } from '../redis/redis.service';
import { generatePairingCode, generateToken, hashToken } from '../common/utils/code-generator';

// The "cc:" prefix keeps these keys apart from other apps on the same Redis.
const sessionKey = (id: string) => `cc:session:${id}`;
const membersKey = (id: string) => `cc:members:${id}`;
const codeKey = (code: string) => `cc:code:${code}`;
const personalKey = (userId: string) => `cc:personal:${userId}`;
export const itemsKey = (id: string) => `cc:items:${id}`;
export const pushKey = (id: string) => `cc:push:${id}`;

const HOUR = 3_600_000;
const DEFAULT_HOURS = 24;
const PERSONAL_HOURS = 90 * 24; // starts again on every visit
const MAX_MEMBERS = 100;

export interface SessionRecord {
  sessionId: string;
  createdAt: number;
  expiresAt: number;
  encrypted: boolean;
  locked: boolean;
  code: string | null;
  /** The device that started the session. */
  ownerId: string | null;
  /** Set for the private "My devices" clipboard of an account. */
  userId?: string;
}

export interface Member {
  memberId: string;
  label: string;
  joinedAt: number;
}

export interface Membership {
  sessionId: string;
  token: string;
  memberId: string;
  encrypted: boolean;
  expiresAt: number;
  code: string | null;
  personal: boolean;
}

@Injectable()
export class PairingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PairingService.name);

  constructor(private readonly redis: RedisService) {}

  private secondsLeft(record: SessionRecord) {
    return Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000));
  }

  private async save(record: SessionRecord) {
    await this.redis.set(sessionKey(record.sessionId), JSON.stringify(record), this.secondsLeft(record));
  }

  private async newCode(record: SessionRecord): Promise<string> {
    for (let i = 0; i < 20; i++) {
      const code = generatePairingCode();
      if (await this.redis.claim(codeKey(code), record.sessionId, this.secondsLeft(record))) return code;
    }
    throw new Error('Could not find a free pairing code.');
  }

  private async addMember(record: SessionRecord, label?: string): Promise<Membership> {
    const key = membersKey(record.sessionId);
    if (Object.keys(await this.redis.hall(key)).length >= MAX_MEMBERS) {
      throw new ForbiddenException('This session is full. Start a new one.');
    }
    const token = generateToken();
    const member: Member = { memberId: uuidv4(), label: cleanLabel(label), joinedAt: Date.now() };
    await this.redis.hset(key, hashToken(token), JSON.stringify(member));
    await this.redis.expire(key, this.secondsLeft(record));
    if (!record.ownerId) {
      record.ownerId = member.memberId;
      await this.save(record);
    }
    return {
      sessionId: record.sessionId,
      token,
      memberId: member.memberId,
      encrypted: record.encrypted,
      expiresAt: record.expiresAt,
      code: record.code,
      personal: Boolean(record.userId),
    };
  }

  async createSession(
    opts: { encrypted?: boolean; hours?: number; deviceLabel?: string } = {},
  ): Promise<Membership> {
    const now = Date.now();
    const record: SessionRecord = {
      sessionId: uuidv4(),
      createdAt: now,
      expiresAt: now + (opts.hours || DEFAULT_HOURS) * HOUR,
      encrypted: !!opts.encrypted,
      locked: false,
      code: null,
      ownerId: null,
    };
    record.code = await this.newCode(record);
    return this.addMember(record, opts.deviceLabel); // also saves the record
  }

  async joinByCode(code: string, label?: string): Promise<Membership> {
    const sessionId = await this.redis.get(codeKey(code.trim()));
    if (!sessionId) {
      throw new NotFoundException('That code is wrong or has expired. Check it on the other device.');
    }
    return this.admit(sessionId, label);
  }

  /** Lets a device in after a code or an approval on another device. */
  async admit(sessionId: string, label?: string): Promise<Membership> {
    const record = await this.getSession(sessionId);
    if (record.locked) {
      throw new ForbiddenException('This session is locked. Ask its host to unlock it.');
    }
    return this.addMember(record, label);
  }

  /** The account's own clipboard. It needs no code: signing in is the key. */
  async openPersonal(userId: string, label?: string): Promise<Membership> {
    const expiresAt = Date.now() + PERSONAL_HOURS * HOUR;
    const known = await this.redis.get(personalKey(userId));
    let record = known ? await this.getSession(known).catch(() => null) : null;
    if (!record || record.userId !== userId) {
      record = {
        sessionId: uuidv4(), createdAt: Date.now(), expiresAt, encrypted: false,
        locked: false, code: null, ownerId: null, userId,
      };
    }
    record.expiresAt = expiresAt;
    await this.save(record);
    await this.extendKeys(record);
    await this.redis.set(personalKey(userId), record.sessionId, this.secondsLeft(record));
    return this.addMember(record, label);
  }

  /** Signs every device out of the account's own clipboard. */
  async closePersonal(userId: string) {
    const sessionId = await this.redis.get(personalKey(userId));
    if (sessionId) await this.redis.del(membersKey(sessionId));
    return sessionId;
  }

  async getSession(sessionId: string): Promise<SessionRecord> {
    const raw = await this.redis.get(sessionKey(sessionId));
    if (!raw) throw new NotFoundException('This session has ended.');
    return JSON.parse(raw);
  }

  /** The one check everything inside a session goes through. */
  async authorize(sessionId?: string, token?: string): Promise<{ session: SessionRecord; member: Member }> {
    if (typeof sessionId !== 'string' || typeof token !== 'string' || !sessionId || !token) {
      throw new UnauthorizedException('Join the session first.');
    }
    const session = await this.getSession(sessionId);
    const raw = await this.redis.hget(membersKey(sessionId), hashToken(token));
    if (!raw) throw new UnauthorizedException('This device is no longer part of the session.');
    return { session, member: JSON.parse(raw) };
  }

  async listMembers(sessionId: string): Promise<Member[]> {
    const all = await this.redis.hall(membersKey(sessionId));
    return Object.values(all).map((m) => JSON.parse(m) as Member).sort((a, b) => a.joinedAt - b.joinedAt);
  }

  private async findMember(sessionId: string, memberId: string): Promise<[string, Member] | null> {
    const all = await this.redis.hall(membersKey(sessionId));
    for (const [hash, raw] of Object.entries(all)) {
      const member = JSON.parse(raw) as Member;
      if (member.memberId === memberId) return [hash, member];
    }
    return null;
  }

  async renameMember(sessionId: string, memberId: string, label: string) {
    const found = await this.findMember(sessionId, memberId);
    if (!found) return;
    found[1].label = cleanLabel(label);
    await this.redis.hset(membersKey(sessionId), found[0], JSON.stringify(found[1]));
  }

  async removeMember(sessionId: string, memberId: string) {
    const found = await this.findMember(sessionId, memberId);
    if (found) await this.redis.hdel(membersKey(sessionId), found[0]);
    await this.redis.hdel(pushKey(sessionId), memberId);
  }

  async setOwner(sessionId: string, memberId: string | null) {
    const record = await this.getSession(sessionId);
    record.ownerId = memberId;
    await this.save(record);
  }

  /** The old code stops working at once. */
  async rotateCode(sessionId: string): Promise<SessionRecord> {
    const record = await this.getSession(sessionId);
    if (record.userId) return record;
    const old = record.code;
    record.code = await this.newCode(record);
    await this.save(record);
    if (old) await this.redis.del(codeKey(old));
    return record;
  }

  async setLocked(sessionId: string, locked: boolean): Promise<SessionRecord> {
    const record = await this.getSession(sessionId);
    record.locked = locked;
    await this.save(record);
    return record;
  }

  private async extendKeys(record: SessionRecord) {
    const ttl = this.secondsLeft(record);
    await this.redis.expire(membersKey(record.sessionId), ttl);
    await this.redis.expire(itemsKey(record.sessionId), ttl);
    await this.redis.expire(pushKey(record.sessionId), ttl);
    if (record.code) await this.redis.expire(codeKey(record.code), ttl);
  }

  /** Restarts the clock from now. */
  async setDuration(sessionId: string, hours: number): Promise<SessionRecord> {
    const record = await this.getSession(sessionId);
    if (record.userId) return record;
    record.expiresAt = Date.now() + hours * HOUR;
    await this.save(record);
    await this.extendKeys(record);
    return record;
  }

  async onApplicationBootstrap() {
    await this.bringOverOldSessions().catch((err) => this.logger.warn(`Old sessions were not converted: ${err.message}`));
  }

  /**
   * Earlier versions stored sessions with no end. They get 24 more hours.
   * Only keys that are certainly ours are touched, since other apps may share
   * this Redis and use similar names.
   */
  private async bringOverOldSessions() {
    const ours = new Map<string, SessionRecord>();
    for (const key of await this.redis.legacyKeys('session:')) {
      try {
        const old = JSON.parse(await this.redis.legacyString(key));
        if (`session:${old.sessionId}` !== key || typeof old.devices !== 'number' || typeof old.encrypted !== 'boolean') continue;
        ours.set(old.sessionId, {
          sessionId: old.sessionId, createdAt: old.createdAt, expiresAt: Date.now() + DEFAULT_HOURS * HOUR,
          encrypted: old.encrypted, locked: false, code: null, ownerId: null,
        });
      } catch { /* not one of ours */ }
    }
    if (!ours.size) return;
    for (const key of await this.redis.legacyKeys('code:')) {
      const record = ours.get(await this.redis.legacyString(key));
      const code = key.slice('code:'.length);
      if (!record || !/^\d{6}$/.test(code)) continue;
      if (await this.redis.claim(codeKey(code), record.sessionId, this.secondsLeft(record))) record.code = code;
      await this.redis.del(key);
    }
    for (const record of ours.values()) {
      const listKey = `clipboard:${record.sessionId}`;
      for (const raw of await this.redis.legacyList(listKey)) {
        const item = JSON.parse(raw);
        delete item.senderSocketId;
        await this.redis.hset(itemsKey(record.sessionId), item.id, JSON.stringify(item));
      }
      await this.save(record);
      await this.extendKeys(record);
      await this.redis.del(listKey);
      await this.redis.del(`session:${record.sessionId}`);
    }
    this.logger.log(`Converted ${ours.size} old session(s); they end in 24 hours.`);
  }
}

export function cleanLabel(label?: string): string {
  const text = typeof label === 'string' ? label.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return text || 'Device';
}
