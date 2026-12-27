import { GameEngine } from './shared/engine.js';

const MAX_POOL_SLOTS = 7;

// Unbiased cryptographic random integer in [0, max) using rejection sampling
function cryptoRandInt(max) {
  if (max <= 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return val % max;
}

export class MatchmakerDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.pools = []; // [{ id, slots: Array(7).fill(null) }]
    this.nextPoolNum = 1;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      const activeCount = this.pools.reduce((sum, p) => sum + p.slots.filter(Boolean).length, 0);
      return new Response(JSON.stringify({ pools: this.pools.length, players: activeCount }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const name = (url.searchParams.get('name') || '無名宿友').trim().slice(0, 16) || '無名宿友';
    const pid = (url.searchParams.get('pid') || crypto.randomUUID()).slice(0, 48);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    // Clean any stale sockets & duplicate pids across all pools
    this.cleanupPools(pid);

    // Always place incoming player into the first existing pool with an empty slot;
    // only create a new pool when all existing pools are full (7/7).
    let pool = this.pools.find(p => p.slots.some(s => s === null));
    if (!pool) {
      pool = {
        id: `P${this.nextPoolNum++}`,
        slots: Array(MAX_POOL_SLOTS).fill(null),
      };
      this.pools.push(pool);
    }

    const seatIdx = pool.slots.findIndex(s => s === null);
    const member = {
      ws: server,
      id: pid,
      name,
      ready: false, // Default NOT ready on entry
      seat: seatIdx,
      joinedAt: Date.now(),
    };
    pool.slots[seatIdx] = member;

    const handleLeave = () => {
      this.removeMember(pool, server);
    };

    server.addEventListener('close', handleLeave);
    server.addEventListener('error', handleLeave);
    server.addEventListener('message', async (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'setReady') {
          member.ready = !!msg.ready;
          this.broadcastPool(pool);
          await this.checkPoolStart(pool);
        } else if (msg.type === 'toggleReady') {
          member.ready = !member.ready;
          this.broadcastPool(pool);
          await this.checkPoolStart(pool);
        } else if (msg.type === 'ping') {
          server.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {}
    });

    this.broadcastPool(pool);
    return new Response(null, { status: 101, webSocket: client });
  }

  cleanupPools(duplicatePid = null) {
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const pool = this.pools[i];
      let changed = false;
      for (let s = 0; s < MAX_POOL_SLOTS; s++) {
        const m = pool.slots[s];
        if (!m) continue;
        if (m.ws.readyState !== 1 || (duplicatePid && m.id === duplicatePid)) {
          if (duplicatePid && m.id === duplicatePid && m.ws.readyState === 1) {
            try { m.ws.close(1000, 'Replaced'); } catch {}
          }
          pool.slots[s] = null;
          changed = true;
        }
      }
      if (pool.slots.every(s => s === null)) {
        this.pools.splice(i, 1);
      } else if (changed) {
        this.broadcastPool(pool);
      }
    }
  }

  async removeMember(pool, ws) {
    let removed = false;
    for (let s = 0; s < MAX_POOL_SLOTS; s++) {
      if (pool.slots[s] && pool.slots[s].ws === ws) {
        pool.slots[s] = null;
        removed = true;
      }
    }
    if (!removed) return;

    if (pool.slots.every(s => s === null)) {
      const idx = this.pools.indexOf(pool);
      if (idx !== -1) this.pools.splice(idx, 1);
      return;
    }

    this.broadcastPool(pool);
    await this.checkPoolStart(pool);
  }

  broadcastPool(pool) {
    const seated = pool.slots.filter(m => m && m.ws.readyState === 1);
    const payload = JSON.stringify({
      type: 'poolState',
      poolId: pool.id,
      maxSlots: MAX_POOL_SLOTS,
      seatedCount: seated.length,
      readyCount: seated.filter(m => m.ready).length,
      slots: pool.slots.map((m, idx) => (m && m.ws.readyState === 1)
        ? { seat: idx, id: m.id, name: m.name, ready: m.ready }
        : null),
    });
    for (const m of seated) {
      try { m.ws.send(payload); } catch {}
    }
  }

  async checkPoolStart(pool) {
    if (!this.pools.includes(pool)) return;

    // Clean any closed sockets in this pool
    for (let s = 0; s < MAX_POOL_SLOTS; s++) {
      if (pool.slots[s] && pool.slots[s].ws.readyState !== 1) {
        pool.slots[s] = null;
      }
    }

    const seated = pool.slots.filter(Boolean);
    if (seated.length < 2) return;
    if (!seated.every(m => m.ready)) return;

    // All seated players (>= 2) are ready -> launch immediately!
    const idx = this.pools.indexOf(pool);
    if (idx !== -1) this.pools.splice(idx, 1);

    const roomId = crypto.randomUUID().slice(0, 12);

    // CSPRNG Fisher-Yates shuffle + unbiased CSPRNG draw so every player has an exact uniform 1/N chance
    const order = seated.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = cryptoRandInt(i + 1);
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
    const hunterId = order[cryptoRandInt(order.length)].id;

    const humanPlayers = seated.map((m) => ({
      id: m.id,
      name: m.name,
      role: m.id === hunterId ? 'hunter' : 'sleeper',
    }));

    const id = this.env.GAME_ROOM.idFromName(roomId);
    const stub = this.env.GAME_ROOM.get(id);
    await stub.fetch('https://internal/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, humanPlayers }),
    });

    for (let i = 0; i < seated.length; i++) {
      const m = seated[i];
      const role = humanPlayers[i].role;
      try {
        m.ws.send(JSON.stringify({
          type: 'matched',
          roomId,
          playerId: m.id,
          role,
          playerCount: seated.length,
          players: humanPlayers,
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
        setTimeout(() => this.stopLoop(), 2000);
      }
    }, 33);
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
      const id = env.MATCHMAKER.idFromName('global-matchmaker-v2');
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
