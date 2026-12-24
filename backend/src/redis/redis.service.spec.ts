import { RedisService } from './redis.service';

// No Redis is reachable here, so this exercises the in-memory store.
describe('RedisService (in memory)', () => {
  let service: RedisService;

  beforeEach(() => {
    service = new RedisService();
  });
  afterEach(() => jest.useRealTimers());

  it('sets, gets and deletes a value', async () => {
    await service.set('k', 'hello');
    expect(await service.get('k')).toBe('hello');
    expect(await service.del('k')).toBe(true);
    expect(await service.del('k')).toBe(false);
    expect(await service.get('k')).toBeNull();
  });

  it('forgets a value when its time is up', async () => {
    jest.useFakeTimers();
    await service.set('k', 'v', 10);
    jest.advanceTimersByTime(9_000);
    expect(await service.get('k')).toBe('v');
    jest.advanceTimersByTime(2_000);
    expect(await service.get('k')).toBeNull();
  });

  it('claims a key only once', async () => {
    expect(await service.claim('c', '1', 60)).toBe(true);
    expect(await service.claim('c', '2', 60)).toBe(false);
    expect(await service.get('c')).toBe('1');
  });

  it('keeps hashes and says how many fields were removed', async () => {
    await service.hset('h', 'a', '1');
    await service.hset('h', 'b', '2');
    expect(await service.hall('h')).toEqual({ a: '1', b: '2' });
    expect(await service.hdel('h', 'a', 'nope')).toBe(1);
    expect(await service.hget('h', 'a')).toBeNull();
  });
});
