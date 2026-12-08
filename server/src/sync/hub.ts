import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';

/**
 * Holds every open WebSocket of the instance and tells clients when to sync.
 * It carries no data: a client that hears "sync" pulls over HTTP as usual.
 * Sockets hibernate, so an idle instance costs nothing.
 */
export class Hub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  override async fetch(request: Request): Promise<Response> {
    const userId = request.headers.get('x-todont-user');
    if (!userId || request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [userId]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Tell these users' clients that there is something new at `seq`. */
  async poke(userIds: string[], seq: number): Promise<void> {
    const msg = JSON.stringify({ t: 'sync', seq });
    for (const u of userIds) {
      for (const ws of this.ctx.getWebSockets(u)) {
        try {
          ws.send(msg);
        } catch {
          // The socket is on its way out; its close handler deals with it.
        }
      }
    }
  }

  /** Tell every connected client to sync: used when the list of accounts changes. */
  async pokeAll(): Promise<void> {
    const msg = JSON.stringify({ t: 'sync', seq: 0 });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        // closing
      }
    }
  }

  /** Close a user's sockets, for example after their account is removed. */
  async drop(userId: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets(userId)) ws.close(4001, 'signed out');
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // already closed
    }
  }
}
