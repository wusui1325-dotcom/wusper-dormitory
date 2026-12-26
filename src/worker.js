import { GameEngine } from './shared/engine.js';

export class MatchmakerDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.queue = []; // [{ ws, id, name, joinedAt }]
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response(JSON.stringify({ queued: this.queue.length }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const name = (url.searchParams.get('name') || '無名宿友').trim().slice(0, 16) || '無名宿友';
    const pid = (url.searchParams.get('pid') || crypto.randomUUID()).slice(0, 48);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    // Remove stale duplicate pid if any
    this.queue = this.queue.filter(q => q.id !== pid && q.ws.readyState === 1);

    const entry = { ws: server, id: pid, name, joinedAt: Date.now() };
    this.queue.push(entry);

    server.addEventListener('close', () => {
      this.queue = this.queue.filter(q => q.ws !== server);
      this.broadcastQueue();
    });
    server.addEventListener('error', () => {
      this.queue = this.queue.filter(q => q.ws !== server);
      this.broadcastQueue();
    });
    server.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ping') {
          server.send(JSON.stringify({ type: 'pong', count: this.queue.length }));
        }
      } catch {}
    });

    await this.tryMatch();
    this.broadcastQueue();

    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastQueue() {
    this.queue = this.queue.filter(q => q.ws.readyState === 1);
    const payload = JSON.stringify({ type: 'queue', count: this.queue.length });
    for (const q of this.queue) {
      try { q.ws.send(payload); } catch {}
    }
  }

  async tryMatch() {
    this.queue = this.queue.filter(q => q.ws.readyState === 1);
    while (this.queue.length >= 2) {
      const p1 = this.queue.shift();
      const p2 = this.queue.shift();
      const roomId = crypto.randomUUID().slice(0, 12);

      // Randomly assign one as Hunter and the other as Sleeper
      const p1IsHunter = Math.random() < 0.5;
      const role1 = p1IsHunter ? 'hunter' : 'sleeper';
      const role2 = p1IsHunter ? 'sleeper' : 'hunter';

      const humanPlayers = [
        { id: p1.id, name: p1.name, role: role1 },
        { id: p2.id, name: p2.name, role: role2 },
      ];

      // Initialize GameRoomDO
      const id = this.env.GAME_ROOM.idFromName(roomId);
      const stub = this.env.GAME_ROOM.get(id);
      await stub.fetch('https://internal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, humanPlayers }),
      });

      try {
        p1.ws.send(JSON.stringify({
          type: 'matched',
          roomId,
          playerId: p1.id,
          role: role1,
          opponentName: p2.name,
        }));
      } catch {}
      try {
        p2.ws.send(JSON.stringify({
          type: 'matched',
          roomId,
          playerId: p2.id,
          role: role2,
          opponentName: p1.name,
        }));
      } catch {}
    }
  }
}

export class GameRoomDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.engine = null;
    this.roomId = null;
    this.humanPlayers = [];
    this.sockets = new Map(); // pid -> ws
    this.ticker = null;
    this.lastTick = 0;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      const body = await request.json();
      this.roomId = body.roomId;
      this.humanPlayers = body.humanPlayers || [];
      this.engine = new GameEngine({
        mode: 'online',
        humanPlayers: this.humanPlayers,
        aiDifficulty: 'normal',
      });
      this.startLoop();
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response(JSON.stringify({
        ok: !!this.engine,
        phase: this.engine ? this.engine.phase : 'uninitialized',
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    if (!this.engine) {
      return new Response('Room not found', { status: 404 });
    }

    const pid = url.searchParams.get('pid') || '';
    const playerInfo = this.humanPlayers.find(p => p.id === pid);
    if (!playerInfo) {
      return new Response('Unauthorized player', { status: 403 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    const oldWs = this.sockets.get(pid);
    if (oldWs && oldWs.readyState === 1) {
      try { oldWs.close(1000, 'Reconnected'); } catch {}
    }
    this.sockets.set(pid, server);

    // Send initial metadata + snapshot
    server.send(JSON.stringify({
      type: 'init',
      roomId: this.roomId,
      playerId: pid,
      role: playerInfo.role,
      players: this.humanPlayers,
      state: this.engine.getSnapshot(),
    }));

    server.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'cmd' && msg.cmd && this.engine) {
          const res = this.engine.handleCommand(pid, msg.cmd);
          if (res && !res.ok && res.reason) {
            server.send(JSON.stringify({ type: 'toast', text: res.reason }));
          }
        } else if (msg.type === 'ping') {
          server.send(JSON.stringify({ type: 'pong', t: msg.t }));
        }
      } catch {}
    });

    server.addEventListener('close', () => {
      if (this.sockets.get(pid) === server) {
        this.sockets.delete(pid);
      }
      if (this.sockets.size === 0 && this.engine && this.engine.phase === 'ended') {
        this.stopLoop();
      }
    });

    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }

  startLoop() {
    if (this.ticker) return;
    this.lastTick = Date.now();
    this.ticker = setInterval(() => {
      if (!this.engine) { this.stopLoop(); return; }
      const now = Date.now();
      const dt = Math.min(0.1, (now - this.lastTick) / 1000);
      this.lastTick = now;

      this.engine.step(dt);
      const snap = JSON.stringify({ type: 'state', state: this.engine.getSnapshot() });
      for (const [pid, ws] of this.sockets.entries()) {
        if (ws.readyState === 1) {
          try { ws.send(snap); } catch {}
        } else {
          this.sockets.delete(pid);
        }
      }
      if (this.engine.phase === 'ended') {
        // Send one final state and stop after 2s
        setTimeout(() => this.stopLoop(), 2000);
      }
    }, 50);
  }

  stopLoop() {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true, service: 'wusper-dormitory' }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    if (url.pathname === '/ws/matchmaking') {
      const id = env.MATCHMAKER.idFromName('global-matchmaker-v1');
      return env.MATCHMAKER.get(id).fetch(request);
    }

    if (url.pathname.startsWith('/ws/room/')) {
      const roomId = url.pathname.slice('/ws/room/'.length).split('/')[0];
      if (!roomId) return new Response('Missing roomId', { status: 400 });
      const id = env.GAME_ROOM.idFromName(roomId);
      return env.GAME_ROOM.get(id).fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
