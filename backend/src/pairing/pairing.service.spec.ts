import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { PairingService } from './pairing.service';

describe('PairingService', () => {
  let service: PairingService;

  beforeEach(() => {
    service = new PairingService(new RedisService());
  });
  afterEach(() => jest.useRealTimers());

  it('creates a session with a 6-digit code and lets a second device in', async () => {
    const first = await service.createSession({ deviceLabel: 'Laptop' });
    expect(first.code).toMatch(/^\d{6}$/);
    const second = await service.joinByCode(first.code, 'Phone');
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.token).not.toBe(first.token);
    expect((await service.listMembers(first.sessionId)).map((m) => m.label).sort()).toEqual(['Laptop', 'Phone']);
    expect((await service.getSession(first.sessionId)).ownerId).toBe(first.memberId);
  });

  it('refuses unknown codes, sessions and tokens', async () => {
    const { sessionId } = await service.createSession();
    await expect(service.joinByCode('000000')).rejects.toThrow(NotFoundException);
    await expect(service.getSession('nope')).rejects.toThrow(NotFoundException);
    await expect(service.authorize(sessionId, 'wrong')).rejects.toThrow(UnauthorizedException);
    await expect(service.authorize(sessionId, undefined)).rejects.toThrow(UnauthorizedException);
  });

  it('ends the session and its code when the time is up', async () => {
    jest.useFakeTimers();
    const s = await service.createSession({ hours: 1 });
    jest.advanceTimersByTime(59 * 60_000);
    await expect(service.authorize(s.sessionId, s.token)).resolves.toBeDefined();
    jest.advanceTimersByTime(2 * 60_000);
    await expect(service.authorize(s.sessionId, s.token)).rejects.toThrow(NotFoundException);
    await expect(service.joinByCode(s.code)).rejects.toThrow(NotFoundException);
  });

  it('shuts out a removed device and the old code', async () => {
    const host = await service.createSession();
    const guest = await service.joinByCode(host.code);
    await service.removeMember(host.sessionId, guest.memberId);
    const { code } = await service.rotateCode(host.sessionId);
    await expect(service.authorize(guest.sessionId, guest.token)).rejects.toThrow(UnauthorizedException);
    await expect(service.joinByCode(host.code)).rejects.toThrow(NotFoundException);
    await expect(service.joinByCode(code)).resolves.toBeDefined();
  });

  it('refuses new devices while locked', async () => {
    const s = await service.createSession();
    await service.setLocked(s.sessionId, true);
    await expect(service.joinByCode(s.code)).rejects.toThrow(ForbiddenException);
    await expect(service.authorize(s.sessionId, s.token)).resolves.toBeDefined();
  });

  it('gives an account one clipboard across its devices', async () => {
    const a = await service.openPersonal('user-1', 'Laptop');
    const b = await service.openPersonal('user-1', 'Phone');
    const other = await service.openPersonal('user-2');
    expect(b.sessionId).toBe(a.sessionId);
    expect(other.sessionId).not.toBe(a.sessionId);
    expect(a.code).toBeNull();
    await service.closePersonal('user-1');
    await expect(service.authorize(a.sessionId, a.token)).rejects.toThrow(UnauthorizedException);
  });
});
