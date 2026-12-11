import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { PairingService } from '../pairing/pairing.service';

interface Peer {
  socketId: string;
  deviceId: string;
  label: string;
  room: string;
  sessionId?: string; // set when the device is already inside a session
}

// "Nearby" = devices that reach the server from the same public IP
// (same Wi-Fi / router). No GPS, no permissions needed.
@WebSocketGateway({
  cors: { origin: process.env.CORS_ORIGIN || 'http://localhost:3000' },
})
export class NearbyGateway implements OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private peers = new Map<string, Peer>(); // socketId -> Peer
  private pending = new Map<
    string,
    { fromSocketId: string; room: string; sessionId: string | null; joinSessionId?: string }
  >(); // requestId -> request

  constructor(private readonly pairingService: PairingService) {}

  private roomOf(client: Socket): string {
    const xff = client.handshake.headers['x-forwarded-for'];
    const raw = (Array.isArray(xff) ? xff[0] : xff) || client.handshake.address || 'unknown';
    let ip = raw.split(',')[0].trim().replace('::ffff:', '');
    if (ip.includes(':')) ip = ip.split(':').slice(0, 4).join(':'); // IPv6 -> /64 prefix
    // Server on the same LAN (local dev): every device shows its own private
    // IP (192.168.1.5, .6, ...), so group them by the subnet instead.
    const m = ip.match(/^(10\.\d+\.\d+|192\.168\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+)\.\d+$/);
    if (m) ip = `lan-${m[1]}`;
    return `nearby:${ip}`;
  }

  private emitList(room: string) {
    const inRoom = Array.from(this.peers.values()).filter((p) => p.room === room);
    const free = inRoom.filter((p) => !p.sessionId);

    // Count each physical browser once, however many tabs it has open.
    const sessionDevices = new Map<string, Map<string, string>>(); // sessionId -> deviceId -> label
    inRoom.forEach((p) => {
      if (!p.sessionId) return;
      if (!sessionDevices.has(p.sessionId)) sessionDevices.set(p.sessionId, new Map());
      sessionDevices.get(p.sessionId).set(p.deviceId, p.label);
    });
    const sessions = Array.from(sessionDevices, ([sessionId, devs]) => ({
      sessionId,
      count: devs.size,
      names: Array.from(devs.values()),
    }));

    // One card per deviceId (latest tab represents it).
    const byDevice = new Map<string, Peer>();
    free.forEach((p) => byDevice.set(p.deviceId, p));

    for (const me of free) {
      this.server.to(me.socketId).emit('nearby:list', {
        devices: Array.from(byDevice.values())
          .filter((p) => p.deviceId !== me.deviceId)
          .map((p) => ({ socketId: p.socketId, label: p.label })),
        sessions,
      });
    }
  }

  private remove(client: Socket) {
    const peer = this.peers.get(client.id);
    if (!peer) return;
    this.peers.delete(client.id);
    client.leave(peer.room);
    this.emitList(peer.room);
  }

  handleDisconnect(client: Socket) {
    this.remove(client);
  }

  @SubscribeMessage('nearby:announce')
  onAnnounce(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { deviceId?: string; label?: string; sessionId?: string },
  ) {
    const room = this.roomOf(client);
    this.peers.set(client.id, {
      socketId: client.id,
      deviceId: payload?.deviceId || client.id,
      label: (payload?.label || 'Device').slice(0, 60),
      room,
      sessionId: payload?.sessionId || undefined,
    });
    client.join(room);
    this.emitList(room);
  }

  @SubscribeMessage('nearby:leave')
  onLeave(@ConnectedSocket() client: Socket) {
    this.remove(client);
  }

  // A -> B (one) or A -> all : "I want to connect"
  @SubscribeMessage('nearby:connect')
  onConnect(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { toSocketIds: string[] },
  ) {
    const me = this.peers.get(client.id);
    if (!me) return { ok: false };
    const targets = (payload?.toSocketIds || [])
      .map((id) => this.peers.get(id))
      .filter((t) => t && !t.sessionId && t.room === me.room && t.socketId !== me.socketId);
    if (!targets.length) return { ok: false };

    const requestId = uuidv4();
    this.pending.set(requestId, {
      fromSocketId: me.socketId,
      room: me.room,
      sessionId: null,
    });
    setTimeout(() => this.pending.delete(requestId), 60_000);

    for (const t of targets) {
      this.server.to(t.socketId).emit('nearby:request', {
        requestId,
        fromLabel: me.label,
      });
    }
    return { ok: true };
  }

  // B -> A : accept / decline. First accept creates the session; every
  // later accept of the same request joins that same session.
  @SubscribeMessage('nearby:respond')
  async onRespond(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { requestId: string; accept: boolean },
  ) {
    const me = this.peers.get(client.id);
    const req = this.pending.get(payload?.requestId);
    if (!me || !req || me.room !== req.room) return { ok: false, expired: true };
    if (req.joinSessionId) return { ok: false };

    if (!payload.accept) {
      this.server.to(req.fromSocketId).emit('nearby:declined', { byLabel: me.label });
      return { ok: true };
    }

    if (!req.sessionId) {
      const { sessionId } = await this.pairingService.createSession({
        origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
      });
      req.sessionId = sessionId;
      // Requester joins first so it becomes host.
      this.server.to(req.fromSocketId).emit('nearby:accepted', { sessionId });
      setTimeout(
        () => this.server.to(me.socketId).emit('nearby:accepted', { sessionId }),
        400,
      );
    } else {
      this.server.to(me.socketId).emit('nearby:accepted', { sessionId: req.sessionId });
    }
    return { ok: true };
  }

  // Free device -> members of an existing session: "let me in"
  @SubscribeMessage('nearby:joinSession')
  onJoinSession(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { sessionId: string },
  ) {
    const me = this.peers.get(client.id);
    if (!me || me.sessionId) return { ok: false };
    const members = Array.from(this.peers.values()).filter(
      (p) => p.room === me.room && p.sessionId === payload?.sessionId,
    );
    if (!members.length) return { ok: false };

    const requestId = uuidv4();
    this.pending.set(requestId, {
      fromSocketId: me.socketId,
      room: me.room,
      sessionId: payload.sessionId,
      joinSessionId: payload.sessionId,
    });
    setTimeout(() => this.pending.delete(requestId), 60_000);

    for (const m of members) {
      this.server
        .to(m.socketId)
        .emit('nearby:joinRequest', { requestId, fromLabel: me.label });
    }
    return { ok: true };
  }

  // Session member -> joiner: accept / decline (any member can answer)
  @SubscribeMessage('nearby:respondJoin')
  onRespondJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { requestId: string; accept: boolean },
  ) {
    const me = this.peers.get(client.id);
    const req = this.pending.get(payload?.requestId);
    if (!me || !req || !req.joinSessionId) return { ok: false, expired: true };
    if (me.room !== req.room || me.sessionId !== req.joinSessionId) return { ok: false };

    this.pending.delete(payload.requestId);
    if (payload.accept) {
      this.server
        .to(req.fromSocketId)
        .emit('nearby:accepted', { sessionId: req.joinSessionId });
    } else {
      this.server.to(req.fromSocketId).emit('nearby:declined', { byLabel: me.label });
    }
    return { ok: true };
  }
}
