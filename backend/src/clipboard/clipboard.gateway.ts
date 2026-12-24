import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { BadRequestException, ForbiddenException, HttpException, Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ClipboardService, Requester, publicItem } from './clipboard.service';
import { Member, PairingService, SessionRecord, cleanLabel } from '../pairing/pairing.service';
import { SESSION_HOURS } from '../pairing/dto';
import { FilesService } from '../files/files.service';
import { PushService } from '../push/push.service';
import { EditClipboardItemDto, MAX_CONTENT, PushClipboardItemDto } from './dto/clipboard-item.dto';

interface DiffPanelState {
  open: boolean;
  their: string;
  your: string;
  theirBy: string | null;
  yourBy: string | null;
  compared: { by: string; at: number } | null;
}

interface Room {
  /** socket id -> member id */
  sockets: Map<string, string>;
  diff: DiffPanelState;
  /** When the owner's last tab closed, or null while they are here. */
  ownerLeftAt: number | null;
}

type Reply<T = object> = Promise<({ ok: true } & T) | { ok: false; message: string; status: number }>;

// A refresh or a tunnel shouldn't cost the host their role.
const HOST_GRACE_MS = 60_000;
const emptyDiff = (): DiffPanelState => ({ open: false, their: '', your: '', theirBy: null, yourBy: null, compared: null });

/**
 * Everything live. A socket proves once, in room:join, that its device was let
 * into the session; every later message uses that, never what the client says
 * about itself. All answers come back as { ok, message }.
 */
@WebSocketGateway({
  cors: { origin: process.env.CORS_ORIGIN || 'http://localhost:3000' },
})
export class ClipboardGateway implements OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(ClipboardGateway.name);
  private rooms = new Map<string, Room>();

  constructor(
    private readonly clipboardService: ClipboardService,
    private readonly pairingService: PairingService,
    private readonly files: FilesService,
    private readonly push: PushService,
  ) {}

  // ---- Who is asking ---------------------------------------------------------

  private async run<T extends object>(client: Socket, work: () => Promise<T | void>): Reply<T> {
    try {
      return { ok: true, ...((await work()) as T) };
    } catch (err) {
      if (!(err instanceof HttpException)) this.logger.error((err as Error).stack || String(err));
      const known = err instanceof HttpException;
      return { ok: false, message: known ? err.message : 'Something went wrong. Try again.', status: known ? err.getStatus() : 500 };
    }
  }

  /** Checked again on each message, so a removed device or ended session stops at once. */
  private async whoIs(client: Socket) {
    const { sessionId, token } = client.data;
    const { session, member } = await this.pairingService.authorize(sessionId, token);
    const by: Requester = { memberId: member.memberId, isHost: this.isHost(session, member.memberId) };
    return { session, member, by, sessionId: session.sessionId };
  }

  private async host(client: Socket) {
    const me = await this.whoIs(client);
    if (!me.by.isHost) throw new ForbiddenException('Only the host can do this.');
    return me;
  }

  private isHost(session: SessionRecord, memberId: string): boolean {
    return Boolean(session.userId) || this.hostOf(session) === memberId;
  }

  /** The owner, or whoever has been here longest once the owner is really gone. */
  private hostOf(session: SessionRecord): string | null {
    const room = this.rooms.get(session.sessionId);
    if (!room) return session.ownerId;
    const here = Array.from(room.sockets.values());
    const ownerAway = !here.includes(session.ownerId) && (room.ownerLeftAt === null || Date.now() - room.ownerLeftAt >= HOST_GRACE_MS);
    return ownerAway && here.length ? here[0] : session.ownerId;
  }

  // ---- Telling everyone --------------------------------------------------------

  private async sendDevices(sessionId: string) {
    const session = await this.pairingService.getSession(sessionId).catch(() => null);
    if (!session) return;
    const online = new Set(this.rooms.get(sessionId)?.sockets.values());
    const members = await this.pairingService.listMembers(sessionId);
    this.server.to(sessionId).emit(
      'devices:update',
      members.map((m) => ({ ...m, online: online.has(m.memberId), isHost: this.isHost(session, m.memberId) })),
    );
  }

  private sendSession(session: SessionRecord) {
    this.server.to(session.sessionId).emit('session:update', sessionView(session));
  }

  private async sendHistory(sessionId: string) {
    const items = await this.clipboardService.getHistory(sessionId);
    this.server.to(sessionId).emit('history:sync', items.map(publicItem));
  }

  /** Adds an item and tells every device, wherever it was sent from. */
  async publish(session: SessionRecord, member: Member, dto: PushClipboardItemDto) {
    if (session.encrypted && !dto.encrypted) {
      throw new BadRequestException('This session is encrypted. Send from a device that has its key.');
    }
    if (dto.type === 'image' || dto.type === 'file') {
      const file = await this.files.inSession(dto.fileUrl, session.sessionId);
      if (!file) throw new BadRequestException('Upload the file to this session first.');
    }
    const ttl = Math.ceil((session.expiresAt - Date.now()) / 1000);
    const item = await this.clipboardService.addItem(session.sessionId, dto, member, Math.max(1, ttl));
    this.server.to(session.sessionId).emit('clipboard:new', publicItem(item));
    const kind = { text: 'text', url: 'link', image: 'image', file: 'file' }[item.type];
    this.push
      .notify(session.sessionId, member.memberId, `New ${item.burn ? 'one-time item' : kind} from ${member.label}`)
      .catch((err) => this.logger.warn(`Push failed: ${err.message}`));
    return item;
  }

  // ---- Coming and going ----------------------------------------------------------

  @SubscribeMessage('room:join')
  onJoin(@ConnectedSocket() client: Socket, @MessageBody() payload: { sessionId: string; token: string; deviceLabel?: string }) {
    return this.run(client, async () => {
      const { session, member } = await this.pairingService.authorize(payload?.sessionId, payload?.token);
      const { sessionId } = session;
      const label = cleanLabel(payload.deviceLabel || member.label);
      if (label !== member.label) await this.pairingService.renameMember(sessionId, member.memberId, label);
      if (client.data.sessionId && client.data.sessionId !== sessionId) await this.leaveRoom(client);

      client.data.sessionId = sessionId;
      client.data.token = payload.token;
      client.data.memberId = member.memberId;
      client.join(sessionId);
      if (!this.rooms.has(sessionId)) {
        // Just started, or the server restarted: give the owner time to be back.
        this.rooms.set(sessionId, { sockets: new Map(), diff: emptyDiff(), ownerLeftAt: Date.now() });
        this.recheckHost(sessionId);
      }
      const room = this.rooms.get(sessionId);
      const wasHere = Array.from(room.sockets.values()).includes(member.memberId);
      room.sockets.set(client.id, member.memberId);
      if (member.memberId === session.ownerId) room.ownerLeftAt = null;

      const items = await this.clipboardService.getHistory(sessionId);
      if (!wasHere) client.to(sessionId).emit('device:joined', { label });
      await this.sendDevices(sessionId);
      return { session: sessionView(session), memberId: member.memberId, items: items.map(publicItem), diff: room.diff };
    });
  }

  private recheckHost(sessionId: string) {
    setTimeout(() => this.sendDevices(sessionId).catch(() => undefined), HOST_GRACE_MS + 500).unref();
  }

  private async leaveRoom(client: Socket) {
    const { sessionId, memberId } = client.data;
    client.data = {};
    const room = this.rooms.get(sessionId);
    if (!room?.sockets.delete(client.id)) return;
    client.leave(sessionId);
    client.to(sessionId).emit('p2p:gone', { socketId: client.id });
    if (!room.sockets.size) {
      this.rooms.delete(sessionId);
      return;
    }
    if (!Array.from(room.sockets.values()).includes(memberId)) {
      const session = await this.pairingService.getSession(sessionId).catch(() => null);
      if (session?.ownerId === memberId) {
        room.ownerLeftAt = Date.now();
        this.recheckHost(sessionId);
      }
    }
    await this.sendDevices(sessionId);
  }

  handleDisconnect(client: Socket) {
    this.leaveRoom(client).catch((err) => this.logger.warn(err.message));
  }

  /** Takes a device out for good; its token stops working everywhere. */
  private async expel(sessionId: string, memberId: string, event?: string) {
    await this.pairingService.removeMember(sessionId, memberId);
    const room = this.rooms.get(sessionId);
    for (const [socketId, id] of Array.from(room?.sockets ?? [])) {
      if (id !== memberId) continue;
      const socket = this.server.sockets.sockets.get(socketId);
      if (event) socket?.emit(event);
      if (socket) await this.leaveRoom(socket);
    }
  }

  @SubscribeMessage('device:kick')
  onKick(@ConnectedSocket() client: Socket, @MessageBody() payload: { memberId: string }) {
    return this.run(client, async () => {
      const me = await this.host(client);
      if (payload?.memberId === me.member.memberId) throw new BadRequestException('Use Leave to remove this device.');
      await this.expel(me.sessionId, String(payload?.memberId), 'device:kicked');
      // The removed device knows the old code, so it changes too.
      this.sendSession(await this.pairingService.rotateCode(me.sessionId));
      await this.sendDevices(me.sessionId);
    });
  }

  @SubscribeMessage('device:leave')
  onLeave(@ConnectedSocket() client: Socket) {
    return this.run(client, async () => {
      const { session, member } = await this.whoIs(client);
      await this.expel(session.sessionId, member.memberId);
      if (session.ownerId === member.memberId) {
        const next = this.rooms.get(session.sessionId)?.sockets.values().next().value ?? null;
        await this.pairingService.setOwner(session.sessionId, next);
      }
      await this.sendDevices(session.sessionId);
    });
  }

  @SubscribeMessage('device:rename')
  onRename(@ConnectedSocket() client: Socket, @MessageBody() payload: { label: string }) {
    return this.run(client, async () => {
      const { sessionId, member } = await this.whoIs(client);
      await this.pairingService.renameMember(sessionId, member.memberId, payload?.label);
      await this.sendDevices(sessionId);
    });
  }

  // ---- Session settings, for the host ----------------------------------------------

  @SubscribeMessage('session:newCode')
  onNewCode(@ConnectedSocket() client: Socket) {
    return this.run(client, async () => {
      const { sessionId } = await this.host(client);
      this.sendSession(await this.pairingService.rotateCode(sessionId));
    });
  }

  @SubscribeMessage('session:lock')
  onLock(@ConnectedSocket() client: Socket, @MessageBody() payload: { locked: boolean }) {
    return this.run(client, async () => {
      const { sessionId } = await this.host(client);
      this.sendSession(await this.pairingService.setLocked(sessionId, payload?.locked === true));
    });
  }

  @SubscribeMessage('session:duration')
  onDuration(@ConnectedSocket() client: Socket, @MessageBody() payload: { hours: number }) {
    return this.run(client, async () => {
      const { sessionId } = await this.host(client);
      if (!SESSION_HOURS.includes(payload?.hours)) throw new BadRequestException('Choose 1 hour, 24 hours or 7 days.');
      this.sendSession(await this.pairingService.setDuration(sessionId, payload.hours));
    });
  }

  // ---- Items ---------------------------------------------------------------------

  private async checked<T extends object>(type: new () => T, payload: unknown): Promise<T> {
    const dto = plainToInstance(type, payload ?? {});
    const errors = await validate(dto, { whitelist: true });
    if (errors.length) throw new BadRequestException(Object.values(errors[0].constraints || {})[0] || 'That could not be sent.');
    return dto;
  }

  @SubscribeMessage('clipboard:push')
  onPush(@ConnectedSocket() client: Socket, @MessageBody() payload: PushClipboardItemDto) {
    return this.run(client, async () => {
      const { session, member } = await this.whoIs(client);
      const item = await this.publish(session, member, await this.checked(PushClipboardItemDto, payload));
      return { itemId: item.id };
    });
  }

  @SubscribeMessage('clipboard:edit')
  onEdit(@ConnectedSocket() client: Socket, @MessageBody() payload: { itemId: string } & EditClipboardItemDto) {
    return this.run(client, async () => {
      const { sessionId, by } = await this.whoIs(client);
      const itemId = payload?.itemId;
      await this.clipboardService.editItem(sessionId, itemId, await this.checked(EditClipboardItemDto, payload), by);
      await this.sendHistory(sessionId);
    });
  }

  @SubscribeMessage('clipboard:reveal')
  onReveal(@ConnectedSocket() client: Socket, @MessageBody() payload: { itemId: string }) {
    return this.run(client, async () => {
      const { sessionId, by, member } = await this.whoIs(client);
      const item = await this.clipboardService.reveal(sessionId, payload?.itemId, by);
      client.to(sessionId).emit('clipboard:burned', { itemId: item.id, by: member.label });
      return { item };
    });
  }

  @SubscribeMessage('clipboard:pin')
  onPin(@ConnectedSocket() client: Socket, @MessageBody() payload: { itemId: string; pinned: boolean }) {
    return this.run(client, async () => {
      const { sessionId } = await this.whoIs(client);
      await this.clipboardService.setPinned(sessionId, payload?.itemId, payload?.pinned);
      await this.sendHistory(sessionId);
    });
  }

  @SubscribeMessage('clipboard:delete')
  onDelete(@ConnectedSocket() client: Socket, @MessageBody() payload: { itemId: string }) {
    return this.run(client, async () => {
      const { sessionId, by } = await this.whoIs(client);
      await this.clipboardService.deleteItem(sessionId, payload?.itemId, by);
      await this.sendHistory(sessionId);
    });
  }

  @SubscribeMessage('clipboard:clear')
  onClear(@ConnectedSocket() client: Socket) {
    return this.run(client, async () => {
      const { sessionId } = await this.host(client);
      await this.clipboardService.clearHistory(sessionId);
      await this.sendHistory(sessionId);
    });
  }

  // ---- Notifications ---------------------------------------------------------------

  @SubscribeMessage('push:subscribe')
  onSubscribe(@ConnectedSocket() client: Socket, @MessageBody() payload: { subscription: unknown | null }) {
    return this.run(client, async () => {
      const { session, sessionId, member } = await this.whoIs(client);
      if (!payload?.subscription) return this.push.unsubscribe(sessionId, member.memberId);
      const ttl = Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 1000));
      await this.push.subscribe(sessionId, member.memberId, payload.subscription, ttl);
    });
  }

  // ---- Diff checker ------------------------------------------------------------------
  // In an encrypted session both sides arrive encrypted, so comparing happens
  // in the browsers; the server only passes the text along.

  private async changeDiff(client: Socket, change: (state: DiffPanelState, label: string) => DiffPanelState, others = false) {
    const { sessionId, member } = await this.whoIs(client);
    const room = this.rooms.get(sessionId);
    if (!room) return;
    room.diff = change(room.diff, member.label);
    (others ? client.to(sessionId) : this.server.to(sessionId)).emit('diff:state', room.diff);
  }

  @SubscribeMessage('diff:open')
  onDiffOpen(@ConnectedSocket() client: Socket) {
    return this.run(client, () => this.changeDiff(client, (s) => ({ ...s, open: true })));
  }

  @SubscribeMessage('diff:close')
  onDiffClose(@ConnectedSocket() client: Socket) {
    return this.run(client, () => this.changeDiff(client, () => emptyDiff()));
  }

  @SubscribeMessage('diff:clear')
  onDiffClear(@ConnectedSocket() client: Socket) {
    return this.run(client, () => this.changeDiff(client, () => ({ ...emptyDiff(), open: true })));
  }

  @SubscribeMessage('diff:update')
  onDiffUpdate(@ConnectedSocket() client: Socket, @MessageBody() payload: { side: 'their' | 'your'; content: string }) {
    return this.run(client, async () => {
      const { side, content } = payload || ({} as typeof payload);
      if ((side !== 'their' && side !== 'your') || typeof content !== 'string') throw new BadRequestException('Nothing to compare.');
      if (content.length > MAX_CONTENT) throw new BadRequestException('That text is too long to compare (500 KB at most).');
      // The sender already shows what they typed, so only the others are told.
      await this.changeDiff(client, (s, label) => ({ ...s, open: true, compared: null, [side]: content, [`${side}By`]: content ? label : null }), true);
    });
  }

  @SubscribeMessage('diff:compare')
  onDiffCompare(@ConnectedSocket() client: Socket) {
    return this.run(client, () => this.changeDiff(client, (s, by) => ({ ...s, compared: { by, at: Date.now() } })));
  }

  // ---- Direct transfers ----------------------------------------------------------------
  // The file goes from browser to browser; only the introduction passes here.

  @SubscribeMessage('p2p:offer')
  onOffer(@ConnectedSocket() client: Socket, @MessageBody() payload: { id: string; name: string; size: number; encrypted?: boolean }) {
    return this.run(client, async () => {
      const { sessionId, member } = await this.whoIs(client);
      client.to(sessionId).emit('p2p:offer', {
        id: String(payload?.id).slice(0, 64), name: String(payload?.name).slice(0, 1000), size: Number(payload?.size) || 0,
        encrypted: !!payload?.encrypted, from: client.id, label: member.label,
      });
    });
  }

  @SubscribeMessage('p2p:signal')
  onSignal(@ConnectedSocket() client: Socket, @MessageBody() payload: { to: string; id: string; data: unknown }) {
    return this.run(client, async () => {
      const { sessionId, member } = await this.whoIs(client);
      if (!this.rooms.get(sessionId)?.sockets.has(payload?.to)) throw new BadRequestException('That device has left.');
      this.server.to(payload.to).emit('p2p:signal', { from: client.id, label: member.label, id: payload.id, data: payload.data });
    });
  }
}

function sessionView({ sessionId, expiresAt, encrypted, locked, code, userId }: SessionRecord) {
  return { sessionId, expiresAt, encrypted, locked, code, personal: Boolean(userId) };
}
