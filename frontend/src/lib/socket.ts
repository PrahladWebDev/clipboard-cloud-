import { io, Socket } from 'socket.io-client';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:4000';

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) socket = io(SOCKET_URL, { transports: ['websocket', 'polling'], autoConnect: true });
  return socket;
}

export type Answer = { ok: boolean; message?: string; status?: number; [more: string]: any };

/** Sends a message and waits for the server's answer. Never rejects. */
export async function ask(event: string, payload: object = {}): Promise<Answer> {
  try {
    return (await getSocket().timeout(10_000).emitWithAck(event, payload)) as Answer;
  } catch {
    return { ok: false, message: 'The server did not answer. Check your connection and try again.' };
  }
}
