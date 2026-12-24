import { RedisService } from '../redis/redis.service';
import { ClipboardService, publicItem } from './clipboard.service';
import { PushClipboardItemDto } from './dto/clipboard-item.dto';

const text = (content: string, more = {}): PushClipboardItemDto => ({ type: 'text', content, ...more });
const laptop = { memberId: 'laptop', label: 'Laptop' };
const asHost = { memberId: 'host', isHost: true };
const asLaptop = { memberId: 'laptop', isHost: false };
const asOther = { memberId: 'other', isHost: false };

describe('ClipboardService', () => {
  let service: ClipboardService;
  const id = 'test-session';

  beforeEach(() => {
    service = new ClipboardService(new RedisService());
  });

  it('keeps items, newest first', async () => {
    await service.addItem(id, text('first'));
    await service.addItem(id, text('second'), laptop);
    const history = await service.getHistory(id);
    expect(history.map((i) => i.content)).toEqual(['second', 'first']);
    expect(history[0]).toMatchObject({ senderId: 'laptop', deviceLabel: 'Laptop', pinned: false });
  });

  it('keeps pinned items beyond the limit and drops the oldest others', async () => {
    const first = await service.addItem(id, text('keep me'));
    await service.setPinned(id, first.id, true);
    for (let i = 0; i < 25; i++) await service.addItem(id, text(`filler-${i}`));
    const history = await service.getHistory(id);
    expect(history).toHaveLength(21);
    expect(history[20].id).toBe(first.id);
    expect(history[19].content).toBe('filler-5');
  });

  it('keeps items sent at the same moment', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => service.addItem(id, text(`t${i}`))));
    expect(await service.getHistory(id)).toHaveLength(10);
  });

  it('lets only the sender or the host edit and delete', async () => {
    const item = await service.addItem(id, text('mine'), laptop);
    await expect(service.editItem(id, item.id, { type: 'text', content: 'x' }, asOther)).rejects.toThrow();
    await expect(service.deleteItem(id, item.id, asOther)).rejects.toThrow();
    await service.editItem(id, item.id, { type: 'text', content: 'changed' }, asLaptop);
    expect((await service.getHistory(id))[0]).toMatchObject({ content: 'changed', editedAt: expect.any(Number) });
    await service.deleteItem(id, item.id, asHost);
    expect(await service.getHistory(id)).toHaveLength(0);
  });

  it('shows a one-time item to exactly one device', async () => {
    const item = await service.addItem(id, text('4821', { burn: true }), laptop);
    expect(publicItem(item).content).toBe('');
    await expect(service.reveal(id, item.id, asLaptop)).rejects.toThrow(/waiting/);
    const tries = await Promise.allSettled([service.reveal(id, item.id, asOther), service.reveal(id, item.id, asHost)]);
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
    expect(await service.getHistory(id)).toHaveLength(0);
  });

  it('clears everything except pinned items', async () => {
    const keep = await service.addItem(id, text('keep'));
    await service.setPinned(id, keep.id, true);
    await service.addItem(id, text('go'));
    await service.clearHistory(id);
    expect((await service.getHistory(id)).map((i) => i.content)).toEqual(['keep']);
  });
});
