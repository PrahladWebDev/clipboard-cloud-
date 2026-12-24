import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import * as request from 'supertest';
import { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/mail/mail.service';

// Real HTTP and socket calls, end to end. Needs MongoDB, and Redis for the
// real store (see docker-compose.yml): `docker compose up -d redis mongo`.
describe('Clipboard Cloud API (e2e)', () => {
  let app: INestApplication;
  let url: string;
  const http = () => request(app.getHttpServer());
  const mails: string[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    jest.spyOn(ThrottlerGuard.prototype, 'canActivate').mockResolvedValue(true);
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ enabled: true, send: async (_to: string, _s: string, text: string) => void mails.push(text) })
      .compile();
    app = fixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api');
    await app.listen(0);
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await app.close();
  });

  type Who = { sessionId: string; token: string; memberId: string; code: string };
  const create = async (body = {}): Promise<Who> => (await http().post('/api/pairing/create').send(body).expect(201)).body;
  const join = async (code: string, deviceLabel = 'Phone'): Promise<Who> =>
    (await http().post('/api/pairing/join').send({ code, deviceLabel }).expect(201)).body;
  const headers = (w: Who) => ({ 'x-session-id': w.sessionId, 'x-member-token': w.token });
  const ask = (s: Socket, event: string, payload: object = {}): Promise<any> => s.timeout(4000).emitWithAck(event, payload);
  const next = (s: Socket, event: string): Promise<any> =>
    new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`no ${event}`)), 4000);
      s.once(event, (data) => { clearTimeout(timer); ok(data); });
    });
  async function connect(w: Who) {
    const s = io(url, { transports: ['websocket'], forceNew: true });
    sockets.push(s);
    const state = await ask(s, 'room:join', w);
    expect(state.ok).toBe(true);
    return { s, state };
  }
  const upload = (w: Who, name: string, data: string) =>
    http().post('/api/files/upload').set(headers(w)).attach('file', Buffer.from(data), name);

  describe('sessions', () => {
    it('checks codes and shows strangers nothing', async () => {
      const a = await create({ hours: 1 });
      const b = await join(a.code);
      expect(b.sessionId).toBe(a.sessionId);
      await http().post('/api/pairing/join').send({ code: '000000' }).expect(404);
      await http().post('/api/pairing/join').send({ code: 'abc' }).expect(400);
      await http().post('/api/pairing/create').send({ hours: 9999 }).expect(400);
      expect(Object.keys((await http().get(`/api/pairing/${a.sessionId}`).expect(200)).body).sort()).toEqual(['encrypted', 'expiresAt', 'locked']);
      await http().get('/api/clipboard/items').expect(401);
      await http().get('/api/clipboard/items').set(headers({ ...a, token: 'guess' })).expect(401);

      const s = io(url, { transports: ['websocket'], forceNew: true });
      sockets.push(s);
      expect((await ask(s, 'room:join', { sessionId: a.sessionId, token: 'guess' })).ok).toBe(false);
      for (const event of ['clipboard:push', 'clipboard:clear', 'clipboard:pin', 'diff:open', 'diff:update', 'p2p:signal']) {
        expect((await ask(s, event, { sessionId: a.sessionId, type: 'text', content: 'x' })).ok).toBe(false);
      }
    });

    it('syncs items, and keeps ownership across a reconnect', async () => {
      const a = await create({ deviceLabel: 'Laptop' });
      const b = await join(a.code);
      const one = await connect(a);
      const two = await connect(b);
      const arrived = next(one.s, 'clipboard:new');
      const { itemId } = await ask(two.s, 'clipboard:push', { type: 'text', content: 'hello', deviceLabel: 'Fake name' });
      expect(await arrived).toMatchObject({ content: 'hello', deviceLabel: 'Phone', senderId: b.memberId });

      two.s.disconnect();
      const again = await connect(b);
      expect(again.state.items).toHaveLength(1);
      expect(await ask(again.s, 'clipboard:edit', { itemId, type: 'text', content: 'edited' })).toEqual({ ok: true });
      expect((await ask(again.s, 'clipboard:clear')).ok).toBe(false); // not the host
      const synced = next(one.s, 'history:sync');
      expect(await ask(again.s, 'clipboard:delete', { itemId })).toEqual({ ok: true });
      expect(await synced).toEqual([]);
    });

    it('hands a one-time item to one device only', async () => {
      const a = await create();
      const one = await connect(a);
      const two = await connect(await join(a.code));
      const three = await connect(await join(a.code));
      const seen = next(two.s, 'clipboard:new');
      const { itemId } = await ask(one.s, 'clipboard:push', { type: 'text', content: 'otp 991', burn: true });
      expect((await seen).content).toBe('');
      const answers = await Promise.all([two, three].map((d) => ask(d.s, 'clipboard:reveal', { itemId })));
      expect(answers.filter((r) => r.ok).map((r) => r.item.content)).toEqual(['otp 991']);
    });

    it('shuts a removed device out completely', async () => {
      const a = await create();
      const b = await join(a.code);
      const one = await connect(a);
      const two = await connect(b);
      expect((await ask(two.s, 'device:kick', { memberId: a.memberId })).ok).toBe(false);
      const kicked = next(two.s, 'device:kicked');
      const update = next(one.s, 'session:update');
      expect(await ask(one.s, 'device:kick', { memberId: b.memberId })).toEqual({ ok: true });
      await kicked;
      expect((await update).code).not.toBe(a.code);
      expect((await ask(two.s, 'clipboard:push', { type: 'text', content: 'still here' })).ok).toBe(false);
      expect((await ask(two.s, 'room:join', b)).ok).toBe(false);
      await http().get('/api/clipboard/items').set(headers(b)).expect(401);
      await http().post('/api/pairing/join').send({ code: a.code }).expect(404);
    });

    it('locks, and refuses plain text when encrypted', async () => {
      const a = await create({ encrypted: true });
      const one = await connect(a);
      await ask(one.s, 'session:lock', { locked: true });
      await http().post('/api/pairing/join').send({ code: a.code }).expect(403);
      expect((await ask(one.s, 'clipboard:push', { type: 'text', content: 'plain' })).ok).toBe(false);
      expect((await ask(one.s, 'clipboard:push', { type: 'text', content: 'c2VjcmV0', encrypted: true })).ok).toBe(true);
    });

    it('takes items over HTTP, for the extension', async () => {
      const a = await create();
      const one = await connect(a);
      const arrived = next(one.s, 'clipboard:new');
      await http().post('/api/clipboard/items').set(headers(await join(a.code, 'Chrome'))).send({ type: 'url', content: 'https://x.dev' }).expect(201);
      expect(await arrived).toMatchObject({ type: 'url', deviceLabel: 'Chrome' });
      const { body } = await http().get('/api/clipboard/ice').set(headers(a)).expect(200);
      expect(body.iceServers.length).toBeGreaterThan(0);
    });

    it('shares the diff checker and passes direct transfers on', async () => {
      const a = await create();
      const one = await connect(a);
      const two = await connect(await join(a.code));
      const state = next(two.s, 'diff:state');
      await ask(one.s, 'diff:update', { side: 'their', content: 'abc' });
      expect(await state).toMatchObject({ open: true, their: 'abc' });
      const offer = next(two.s, 'p2p:offer');
      await ask(one.s, 'p2p:offer', { id: 't1', name: 'film.mp4', size: 9e8 });
      const { from } = await offer;
      const signal = next(one.s, 'p2p:signal');
      await ask(two.s, 'p2p:signal', { to: from, id: 't1', data: { accept: true } });
      expect(await signal).toMatchObject({ id: 't1', data: { accept: true } });
    });
  });

  describe('files', () => {
    it('only open to the session that shared them', async () => {
      const a = await create();
      const stranger = await create();
      await http().post('/api/files/upload').attach('file', Buffer.from('x'), 'a.txt').expect(401);
      await upload(a, 'virus.exe', 'x').expect(400);
      const { body } = await upload(a, 'नोट.html', '<script>1</script>').expect(201);
      expect(body.fileName).toBe('नोट.html');
      const ok = await http().get(body.fileUrl).query({ sessionId: a.sessionId, t: a.token }).expect(200);
      expect(ok.headers['content-disposition']).toMatch(/^attachment/); // never runs as a page
      await http().get(body.fileUrl).query({ sessionId: a.sessionId }).expect(401);
      await http().get(body.fileUrl).query({ sessionId: stranger.sessionId, t: stranger.token }).expect(403);
      const other = await connect(stranger);
      expect((await ask(other.s, 'clipboard:push', { type: 'file', content: '', fileUrl: body.fileUrl })).ok).toBe(false);
    });
  });

  describe('accounts', () => {
    const email = `Test-${Date.now()}@example.com`;
    let jwt: string;
    const auth = () => ({ Authorization: `Bearer ${jwt}` });

    it('registers and logs in, whatever the case of the email', async () => {
      const res = await http().post('/api/auth/register').send({ email, password: 'super-secret-123' }).expect(201);
      jwt = res.body.accessToken;
      await http().post('/api/auth/register').send({ email: email.toLowerCase(), password: 'super-secret-123' }).expect(409);
      await http().post('/api/auth/login').send({ email, password: 'super-secret-123' }).expect(201);
      await http().post('/api/auth/login').send({ email, password: 'wrong-password' }).expect(401);
      expect((await http().get('/api/auth/me').set(auth()).expect(200)).body.email).toBe(email.toLowerCase());
    });

    it('saves, files and deletes snippets', async () => {
      await http().get('/api/account/snippets').expect(401);
      const { body } = await http().post('/api/account/snippets').set(auth())
        .send({ type: 'text', content: 'saved forever', folder: ' Work ', tags: ['#Redis', 'redis', 'ops'] }).expect(201);
      expect(body).toMatchObject({ folder: 'Work', tags: ['redis', 'ops'] });
      const moved = await http().patch(`/api/account/snippets/${body._id}`).set(auth()).send({ folder: '' }).expect(200);
      expect(moved.body).toMatchObject({ folder: '', tags: ['redis', 'ops'] });
      await http().patch('/api/account/snippets/not-an-id').set(auth()).send({}).expect(404);
      await http().delete(`/api/account/snippets/${body._id}`).set(auth()).expect(200);
    });

    it('keeps its own copy of a saved file', async () => {
      const a = await create();
      const file = (await upload(a, 'plan.txt', 'the plan').expect(201)).body;
      const save = { type: 'file', content: '', fileName: 'plan.txt', fileUrl: file.fileUrl, sessionId: a.sessionId };
      await http().post('/api/account/snippets').set(auth()).send({ ...save, memberToken: 'guess' }).expect(401);
      const { body } = await http().post('/api/account/snippets').set(auth()).send({ ...save, memberToken: a.token }).expect(201);
      expect(body.savedName).toBeUndefined();
      await http().get(body.fileUrl).expect(200);
      await http().get(body.fileUrl.replace(/sig=.*/, 'sig=nope')).expect(403);
      await http().delete(`/api/account/snippets/${body._id}`).set(auth()).expect(200);
      await http().get(body.fileUrl).expect(404);
    });

    it('opens the same private clipboard on every device', async () => {
      const a = (await http().post('/api/account/devices').set(auth()).send({ deviceLabel: 'Laptop' }).expect(201)).body;
      const b = (await http().post('/api/account/devices').set(auth()).send({ deviceLabel: 'Phone' }).expect(201)).body;
      expect(b.sessionId).toBe(a.sessionId);
      const { state } = await connect(b);
      expect(state.session).toMatchObject({ personal: true, code: null });
    });

    it('resets a password once and ends old logins', async () => {
      await http().post('/api/auth/forgot').send({ email: 'nobody@example.com' }).expect(201);
      expect(mails).toHaveLength(0);
      await http().post('/api/auth/forgot').send({ email }).expect(201);
      const token = /#(\S+)/.exec(mails[0])[1];
      await new Promise((r) => setTimeout(r, 1100)); // logins are timed in whole seconds
      await http().post('/api/auth/reset').send({ token, password: 'brand-new-pass' }).expect(201);
      await http().post('/api/auth/reset').send({ token, password: 'brand-new-pass' }).expect(400);
      await http().get('/api/auth/me').set(auth()).expect(401);
      await http().post('/api/auth/login').send({ email, password: 'brand-new-pass' }).expect(201);
    });
  });
});
