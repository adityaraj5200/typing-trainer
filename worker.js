import { DurableObject } from 'cloudflare:workers';
import { randomPassage } from './docs/content.js';

const ROOM_TTL = 30 * 60_000;
const MAX_PLAYERS = 8;

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const room = url.pathname.match(/^\/race\/([a-f0-9]{24})$/)?.[1];
    if (!room) return new Response('Race service', { status: 404 });
    if (env.SITE_ORIGIN && request.headers.get('Origin') !== env.SITE_ORIGIN) {
      return new Response('Origin denied', { status: 403 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
  }
};

export class RaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.race = await ctx.storage.get('race');
    });
  }

  async fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    const url = new URL(request.url);
    const name = url.searchParams.get('name')?.trim().slice(0, 24);
    if (!name) return new Response('Name required', { status: 400 });
    const creating = url.searchParams.get('create') === '1';
    const id = crypto.randomUUID();
    if (creating && !this.race) {
      this.race = { host: id, startAt: 0, passage: '', round: 0 };
      await this.ctx.storage.put('race', this.race);
      await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL);
    } else if (!this.race || creating) {
      return new Response('Room unavailable', { status: 404 });
    }
    const connected = this.ctx.getWebSockets().filter(peer => peer.readyState === 1);
    if (connected.length >= MAX_PLAYERS) {
      return new Response('Room full', { status: 409 });
    }
    if (!connected.length && !creating) {
      this.race = { host: id, startAt: 0, passage: '', round: 0 };
      await this.ctx.storage.put('race', this.race);
      await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL);
    }
    const {0: client, 1: server} = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, name, progress: 0, finishedAt: 0, lastUpdate: 0 });
    server.send(JSON.stringify({ type: 'welcome', id }));
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, raw) {
    if (!this.race || typeof raw !== 'string' || raw.length > 500) return;
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data || typeof data !== 'object') return;
    const player = socket.deserializeAttachment();
    const now = Date.now();
    if (data.type === 'start' && player.id === this.race.host) {
      const players = this.ctx.getWebSockets();
      const racing = this.race.startAt && now - this.race.startAt < 180_000
        && players.some(peer => !peer.deserializeAttachment().finishedAt);
      if (players.length < 2 || racing) return;
      this.race = {
        host: player.id, startAt: now + 3500,
        passage: randomPassage(this.race.passage), round: this.race.round + 1
      };
      for (const peer of players) {
        peer.serializeAttachment({ ...peer.deserializeAttachment(), progress: 0, finishedAt: 0, lastUpdate: 0 });
      }
      await this.ctx.storage.put('race', this.race);
      await this.ctx.storage.setAlarm(now + ROOM_TTL);
      this.broadcast();
      return;
    }
    if (data.type !== 'progress' || data.round !== this.race.round || !this.race.startAt
        || now < this.race.startAt || now - this.race.startAt >= 180_000 || player.finishedAt
        || !Number.isInteger(data.progress) || data.progress <= player.progress
        || data.progress > this.race.passage.length) return;
    const finished = data.progress === this.race.passage.length;
    if (!finished && now - player.lastUpdate < 150) return;
    socket.serializeAttachment({
      ...player, progress: data.progress, lastUpdate: now, finishedAt: finished ? now : 0
    });
    this.broadcast();
  }

  async webSocketClose(socket) {
    if (!this.race) return;
    const remaining = this.ctx.getWebSockets().filter(peer => peer !== socket && peer.readyState === 1);
    if (socket.deserializeAttachment()?.id === this.race.host && remaining.length) {
      this.race.host = remaining[0].deserializeAttachment().id;
      await this.ctx.storage.put('race', this.race);
    }
    this.broadcast(socket);
  }

  webSocketError(socket) {
    socket.close(1011, 'Connection error');
    return this.webSocketClose(socket);
  }

  async alarm() {
    this.race = undefined;
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, 'Room expired');
    await this.ctx.storage.deleteAll();
  }

  broadcast(exclude) {
    const sockets = this.ctx.getWebSockets().filter(socket => socket !== exclude && socket.readyState === 1);
    const players = sockets.map(socket => {
      const { id, name, progress, finishedAt } = socket.deserializeAttachment();
      return { id, name, progress, finishedAt };
    });
    const message = JSON.stringify({ type: 'state', ...this.race, now: Date.now(), players });
    for (const socket of sockets) socket.send(message);
  }
}
