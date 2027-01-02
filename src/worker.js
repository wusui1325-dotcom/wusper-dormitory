import { GameEngine } from './shared/engine.js';
import { GAME_MODES, normalizeGameMode } from './shared/constants.js';

const MAX_WS_PAYLOAD_BYTES = 4096;
const CMD_RATE_LIMIT_PER_SEC = 45;
const MAX_CID_HISTORY = 64;
const IDLE_EMPTY_SHUTDOWN_MS = 45000;
const MODE_PREFIX = {
  classic: 'P',
  duo: 'D',
  duo_hunter: 'H',
  traitor: 'T',
  chaos_royale: 'C',
  blitz_box: 'B',
  infection: 'I',
  bounty_boss: 'R',
  swap_curse: 'S',
  blood_eclipse: 'E',
  gold_rush: 'G',
  iron_fortress: 'F',
};

const BRANCH_TO_CODE = { auto: 1, sniper: 2, cannon: 3, multi: 4, frost: 5 };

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

// True cryptographic multi-entropy Hunter draw:
// Generates independent 256-bit CSPRNG + SHA-256 mixed tickets for every seated player,
// eliminating modulo bias, seat-order bias, join-order bias, and ready-order bias.
async function drawTrueRandomHunter(seated) {
  if (seated.length <= 1) return { hunter: seated[0], shuffled: [...seated] };
  const roundSalt = new Uint8Array(32);
  crypto.getRandomValues(roundSalt);
  const enc = new TextEncoder();

  const scored = [];
  for (const m of seated) {
    const personalBytes = new Uint8Array(32);
    crypto.getRandomValues(personalBytes);
    const meta = enc.encode(`${crypto.randomUUID()}|${Date.now()}|${Math.floor((typeof performance !== 'undefined' ? performance.now() : 0) * 1000)}|${m.id}`);
    const material = new Uint8Array(roundSalt.length + personalBytes.length + meta.length);
    material.set(roundSalt, 0);
    material.set(personalBytes, roundSalt.length);
    material.set(meta, roundSalt.length + personalBytes.length);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', material));
    let ticket = 0n;
    for (let i = 0; i < digest.length; i++) {
      ticket = (ticket << 8n) | BigInt(digest[i]);
    }
    scored.push({ member: m, ticket });
  }

  scored.sort((a, b) => (a.ticket < b.ticket ? -1 : (a.ticket > b.ticket ? 1 : 0)));
  const winnerIdx = cryptoRandInt(scored.length);
  return {
    hunter: scored[winnerIdx].member,
    shuffled: scored.map(s => s.member),
  };
}

export class MatchmakerDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.gameMode = 'classic';
    this.pools = []; // [{ id, slots: Array(maxSlots).fill(null), starting: false }]
    this.nextPoolNum = 1;
  }

  getModeConfig() {
    return GAME_MODES[this.gameMode] || GAME_MODES.classic;
  }

  getMaxSlots() {
    return this.getModeConfig().maxPoolSlots || 7;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const reqMode = url.searchParams.get('mode');
    if (reqMode) {
      this.gameMode = normalizeGameMode(reqMode);
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      this.cleanupPools(null);
      const activeCount = this.pools.reduce((sum, p) => sum + p.slots.filter(Boolean).length, 0);
      return new Response(JSON.stringify({
        gameMode: this.gameMode,
        maxSlots: this.getMaxSlots(),
        pools: this.pools.length,
        players: activeCount,
      }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    const name = (url.searchParams.get('name') || '無名宿友').trim().slice(0, 16) || '無名宿友';
    const pid = (url.searchParams.get('pid') || crypto.randomUUID()).slice(0, 48);
    const maxSlots = this.getMaxSlots();
    const modeCfg = this.getModeConfig();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    this.cleanupPools(pid);

    let pool = this.pools.find(p => !p.starting && p.slots.some(s => s === null));
    if (!pool) {
      const prefix = MODE_PREFIX[this.gameMode] || 'P';
      pool = {
        id: `${prefix}${this.nextPoolNum++}`,
        slots: Array(maxSlots).fill(null),
        starting: false,
      };
      this.pools.push(pool);
    }

    const seatIdx = pool.slots.findIndex(s => s === null);
    const member = {
      ws: server,
      id: pid,
      name,
      ready: false,
      hunterVote: null,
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
        if (typeof ev.data !== 'string' || ev.data.length > MAX_WS_PAYLOAD_BYTES) return;
        const msg = JSON.parse(ev.data);
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'setReady') {
          if (pool.starting) return;
          member.ready = !!msg.ready;
          this.broadcastPool(pool);
          await this.checkPoolStart(pool);
        } else if (msg.type === 'toggleReady') {
          if (pool.starting) return;
          member.ready = !member.ready;
          this.broadcastPool(pool);
          await this.checkPoolStart(pool);
        } else if (msg.type === 'voteHunter' && modeCfg.allowHunterVote) {
          if (pool.starting) return;
          const targetId = typeof msg.targetId === 'string' ? msg.targetId : null;
          if (!targetId || member.hunterVote === targetId) {
            member.hunterVote = null;
          } else {
            const exists = pool.slots.some(m => m && m.ws.readyState === 1 && m.id === targetId);
            member.hunterVote = exists ? targetId : null;
          }
          this.broadcastPool(pool);
        } else if (msg.type === 'ping') {
          server.send(JSON.stringify({ type: 'pong', t: msg.t ?? Date.now() }));
        }
      } catch {}
    });

    this.broadcastPool(pool);
    return new Response(null, { status: 101, webSocket: client });
  }

  cleanupPools(duplicatePid = null) {
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const pool = this.pools[i];
      if (pool.starting) continue;
      let changed = false;
      for (let s = 0; s < pool.slots.length; s++) {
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
    for (let s = 0; s < pool.slots.length; s++) {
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

    if (!pool.starting) {
      this.broadcastPool(pool);
      await this.checkPoolStart(pool);
    }
  }

  broadcastPool(pool) {
    const modeCfg = this.getModeConfig();
    const seated = pool.slots.filter(m => m && m.ws.readyState === 1);
    const validIds = new Set(seated.map(m => m.id));
    const voteCounts = {};
    for (const m of seated) {
      if (!modeCfg.allowHunterVote || (m.hunterVote && !validIds.has(m.hunterVote))) {
        m.hunterVote = null;
      }
      if (m.hunterVote) {
        voteCounts[m.hunterVote] = (voteCounts[m.hunterVote] || 0) + 1;
      }
    }
    const payload = JSON.stringify({
      type: 'poolState',
      poolId: pool.id,
      gameMode: this.gameMode,
      allowHunterVote: !!modeCfg.allowHunterVote,
      maxSlots: pool.slots.length,
      seatedCount: seated.length,
      readyCount: seated.filter(m => m.ready).length,
      slots: pool.slots.map((m, idx) => (m && m.ws.readyState === 1)
        ? {
            seat: idx,
            id: m.id,
            name: m.name,
            ready: m.ready,
            hunterVote: m.hunterVote || null,
            votes: voteCounts[m.id] || 0,
          }
        : null),
    });
    for (const m of seated) {
      try { m.ws.send(payload); } catch {}
    }
  }

  async checkPoolStart(pool) {
    if (pool.starting || !this.pools.includes(pool)) return;

    for (let s = 0; s < pool.slots.length; s++) {
      if (pool.slots[s] && pool.slots[s].ws.readyState !== 1) {
        pool.slots[s] = null;
      }
    }

    const seated = pool.slots.filter(Boolean);
    if (seated.length < 2) return;
    if (!seated.every(m => m.ready)) return;

    // Atomic lock prevents race conditions during async CSPRNG & room /init
    pool.starting = true;

    try {
      const modeCfg = this.getModeConfig();
      const roomId = crypto.randomUUID().slice(0, 12);
      const hunterSpawnIdx = cryptoRandInt(4);
      const secondSpawnOffset = 1 + cryptoRandInt(3);
      const hunterSpawnIndices = [hunterSpawnIdx, (hunterSpawnIdx + secondSpawnOffset) % 4];

      let humanPlayers = [];
      let selectedByVote = false;

      if (modeCfg.onlineAllHunters) {
        const { shuffled } = await drawTrueRandomHunter(seated);
        humanPlayers = shuffled.map((m) => ({
          id: m.id,
          name: m.name,
          role: 'hunter',
        }));
      } else if (modeCfg.onlineAllSleepers) {
        const { shuffled } = await drawTrueRandomHunter(seated);
        humanPlayers = shuffled.map((m) => ({
          id: m.id,
          name: m.name,
          role: 'sleeper',
        }));
      } else if (modeCfg.isIronFortress) {
        const { shuffled } = await drawTrueRandomHunter(seated);
        const sleeperSlots = Math.min(2, Math.ceil(shuffled.length / 2));
        humanPlayers = shuffled.map((m, idx) => ({
          id: m.id,
          name: m.name,
          role: idx < sleeperSlots ? 'sleeper' : 'hunter',
        }));
      } else {
        const validIds = new Set(seated.map(m => m.id));
        const voteCounts = new Map();
        for (const m of seated) {
          if (m.hunterVote && validIds.has(m.hunterVote)) {
            voteCounts.set(m.hunterVote, (voteCounts.get(m.hunterVote) || 0) + 1);
          }
        }
        let maxVotes = 0;
        for (const cnt of voteCounts.values()) {
          if (cnt > maxVotes) maxVotes = cnt;
        }
        const { hunter: randomHunter, shuffled } = await drawTrueRandomHunter(seated);
        let hunter = randomHunter;
        if (maxVotes > 0) {
          selectedByVote = true;
          const topCandidates = seated.filter(m => (voteCounts.get(m.id) || 0) === maxVotes);
          if (topCandidates.length === 1) {
            hunter = topCandidates[0];
          } else {
            const tieDraw = await drawTrueRandomHunter(topCandidates);
            hunter = tieDraw.hunter;
          }
        }
        const hunterId = hunter.id;
        humanPlayers = shuffled.map((m) => ({
          id: m.id,
          name: m.name,
          role: m.id === hunterId ? 'hunter' : 'sleeper',
        }));
      }

      const roleById = new Map(humanPlayers.map(p => [p.id, p.role]));

      const id = this.env.GAME_ROOM.idFromName(roomId);
      const stub = this.env.GAME_ROOM.get(id);
      const initRes = await stub.fetch('https://internal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId,
          gameMode: this.gameMode,
          aiDifficulty: modeCfg.defaultAiDiff || 'normal',
          humanPlayers,
          hunterSpawnIdx,
          hunterSpawnIndices,
        }),
      });
      if (!initRes.ok) {
        throw new Error(`Room init failed: ${initRes.status}`);
      }

      const idx = this.pools.indexOf(pool);
      if (idx !== -1) this.pools.splice(idx, 1);

      for (let i = 0; i < seated.length; i++) {
        const m = seated[i];
        const role = roleById.get(m.id);
        try {
          m.ws.send(JSON.stringify({
            type: 'matched',
            roomId,
            gameMode: this.gameMode,
            playerId: m.id,
            role,
            selectedByVote,
            playerCount: seated.length,
            players: humanPlayers,
          }));
        } catch {}
      }
    } catch {
      // Recover cleanly on /init failure instead of stranding players
      pool.starting = false;
      for (const m of seated) {
        m.ready = false;
        try {
          m.ws.send(JSON.stringify({ type: 'toast', text: '房間建立暫時繁忙，請重新點擊準備' }));
        } catch {}
      }
      this.broadcastPool(pool);
    }
  }
}

export class GameRoomDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.engine = null;
    this.roomId = null;
    this.gameMode = 'classic';
    this.humanPlayers = [];
    // pid -> { ws, weak, lastEventSeq, roomHashes, framesSent, forceKeyframe, seenCids, rateCount, rateWindowStart }
    this.clients = new Map();
    this.ticker = null;
    this.endStopTimer = null;
    this.lastTick = 0;
    this.lastBroadcast = 0;
    this.broadcastSeq = 0;
    this.emptySince = null;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/init' && request.method === 'POST') {
      const body = await request.json();
      this.roomId = body.roomId;
      this.gameMode = normalizeGameMode(body.gameMode);
      this.humanPlayers = body.humanPlayers || [];
      const modeCfg = GAME_MODES[this.gameMode] || GAME_MODES.classic;
      this.engine = new GameEngine({
        mode: 'online',
        gameMode: this.gameMode,
        humanPlayers: this.humanPlayers,
        hunterSpawnIdx: typeof body.hunterSpawnIdx === 'number' ? body.hunterSpawnIdx : cryptoRandInt(4),
        hunterSpawnIndices: Array.isArray(body.hunterSpawnIndices) ? body.hunterSpawnIndices : null,
        aiDifficulty: body.aiDifficulty || modeCfg.defaultAiDiff || 'normal',
      });
      this.emptySince = Date.now();
      this.startLoop();
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response(JSON.stringify({
        ok: !!this.engine,
        gameMode: this.gameMode,
        phase: this.engine ? this.engine.phase : 'uninitialized',
        connected: this.clients.size,
      }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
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

    const prev = this.clients.get(pid);
    if (prev && prev.ws && prev.ws.readyState === 1) {
      try { prev.ws.close(1000, 'Reconnected'); } catch {}
    }

    const initSnap = this.engine.getSnapshot(pid);
    const initialVers = {};
    for (const r of this.engine.rooms) {
      initialVers[r.id] = r._ver || 1;
    }

    const clientEntry = {
      ws: server,
      weak: prev ? prev.weak : false,
      lastEventSeq: this.engine.eventSeq,
      roomVers: initialVers,
      framesSent: 0,
      forceKeyframe: false,
      seenCids: prev ? prev.seenCids : [],
      rateCount: 0,
      rateWindowStart: Date.now(),
    };
    this.clients.set(pid, clientEntry);
    this.emptySince = null;

    // Send full initial metadata + per-viewer snapshot
    server.send(JSON.stringify({
      type: 'init',
      roomId: this.roomId,
      gameMode: this.gameMode,
      playerId: pid,
      role: playerInfo.role,
      players: this.humanPlayers,
      state: initSnap,
    }));

    this.broadcastPeerStatus(pid, playerInfo.name, true);

    server.addEventListener('message', (ev) => {
      try {
        if (typeof ev.data !== 'string' || ev.data.length > MAX_WS_PAYLOAD_BYTES) return;
        const msg = JSON.parse(ev.data);
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'ping') {
          server.send(JSON.stringify({ type: 'pong', t: msg.t ?? Date.now() }));
          return;
        }
        if (msg.type === 'netMode') {
          clientEntry.weak = !!msg.weak;
          return;
        }
        if (msg.type === 'requestKeyframe') {
          clientEntry.forceKeyframe = true;
          return;
        }
        if (msg.type === 'cmd' && msg.cmd && this.engine) {
          // Sliding-window rate limit
          const now = Date.now();
          if (now - clientEntry.rateWindowStart >= 1000) {
            clientEntry.rateWindowStart = now;
            clientEntry.rateCount = 0;
          }
          clientEntry.rateCount++;
          if (clientEntry.rateCount > CMD_RATE_LIMIT_PER_SEC) return;

          // Deduplicate weak-network retried commands by cid
          const cid = typeof msg.cid === 'string' && msg.cid.length <= 48 ? msg.cid : null;
          if (cid) {
            if (clientEntry.seenCids.includes(cid)) {
              server.send(JSON.stringify({ type: 'ack', cid, ok: true, dup: true }));
              return;
            }
            clientEntry.seenCids.push(cid);
            if (clientEntry.seenCids.length > MAX_CID_HISTORY) clientEntry.seenCids.shift();
          }

          const res = this.engine.handleCommand(pid, msg.cmd);
          if (cid) {
            server.send(JSON.stringify({ type: 'ack', cid, ok: !!(res && res.ok), reason: res?.reason || '' }));
          }
          if (res && !res.ok && res.reason) {
            server.send(JSON.stringify({ type: 'toast', text: res.reason }));
          } else if (res && res.ok && msg.cmd.type !== 'move' && msg.cmd.type !== 'moveTo') {
            // Immediate low-latency state flush for interactive commands (build/upgrade/skills/pings)
            if (now - this.lastBroadcast >= 20) {
              this.lastBroadcast = now;
              this.broadcastSeq++;
              try { this.broadcastState(false); } catch {}
            }
          }
        }
      } catch {}
    });

    const handleDisconnect = () => {
      const cur = this.clients.get(pid);
      if (cur && cur.ws === server) {
        this.clients.delete(pid);
        this.broadcastPeerStatus(pid, playerInfo.name, false);
      }
      if (this.clients.size === 0) {
        this.emptySince = Date.now();
        if (this.engine && this.engine.phase === 'ended') {
          this.stopLoop();
        }
      }
    };

    server.addEventListener('close', handleDisconnect);
    server.addEventListener('error', handleDisconnect);

    if (this.engine.phase !== 'ended') {
      this.startLoop();
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcastPeerStatus(playerId, name, connected) {
    const payload = JSON.stringify({ type: 'peerStatus', playerId, name, connected });
    for (const [pid, c] of this.clients.entries()) {
      if (pid === playerId) continue;
      if (c.ws.readyState === 1) {
        try { c.ws.send(payload); } catch {}
      }
    }
  }

  startLoop() {
    if (this.ticker) return;
    this.lastTick = Date.now();
    this.lastBroadcast = 0;
    this.ticker = setInterval(() => {
      if (!this.engine) { this.stopLoop(); return; }
      const now = Date.now();

      // Auto-shutdown empty rooms after grace period (prevents leaked DO intervals)
      if (this.clients.size === 0) {
        if (!this.emptySince) this.emptySince = now;
        if (now - this.emptySince >= IDLE_EMPTY_SHUTDOWN_MS || this.engine.phase === 'ended') {
          this.stopLoop();
          return;
        }
      }

      const dt = Math.min(0.1, (now - this.lastTick) / 1000);
      this.lastTick = now;
      try {
        this.engine.step(dt);
      } catch (err) {
        console.error('[GameRoomDO.step]', err);
      }

      const isEnded = this.engine.phase === 'ended';
      // Broadcast at 20Hz (every 50ms) for normal clients, 10Hz for weak-net clients, always immediately on end
      if (isEnded || now - this.lastBroadcast >= 50) {
        this.lastBroadcast = now;
        this.broadcastSeq++;
        try {
          this.broadcastState(isEnded);
        } catch (err) {
          console.error('[GameRoomDO.broadcast]', err);
        }
      }

      if (isEnded && !this.endStopTimer) {
        this.endStopTimer = setTimeout(() => {
          this.endStopTimer = null;
          this.stopLoop();
        }, 2000);
      }
    }, 33);
  }

  broadcastState(forceAll = false) {
    if (this.clients.size === 0) return;
    const eng = this.engine;
    const allEvents = eng.events;

    // Compact projectile tuples [id, x, y, lv, branchCode] cut projectile JSON bandwidth by ~60%
    const compactProj = eng.projectiles.map(p => [
      p.id,
      Math.round(p.x),
      Math.round(p.y),
      p.lv,
      p.branch ? (BRANCH_TO_CODE[p.branch] || 0) : 0,
    ]);

    const base = {
      seq: this.broadcastSeq,
      gameMode: eng.gameMode,
      aiDifficulty: eng.aiDifficulty,
      elapsed: Math.round(eng.elapsed * 10) / 10,
      prepTimer: Math.max(0, Math.round(eng.prepTimer * 10) / 10),
      phase: eng.phase,
      winner: eng.winner,
      winReason: eng.winReason,
      sleepers: eng.sleepers.map(s => ({
        id: s.id,
        name: s.name,
        isAI: s.isAI,
        alive: s.alive,
        state: s.state,
        roomId: s.roomId,
        bedIdx: s.bedIdx,
        x: Math.round(s.x),
        y: Math.round(s.y),
        facing: Math.round(s.facing * 100) / 100,
        gold: Math.floor(s.gold),
        power: Math.floor(s.power),
        repairCd: Math.round(s.repairCd * 10) / 10,
        invulnTimer: Math.round((s.invulnTimer || 0) * 10) / 10,
        reviveCount: s.reviveCount || 0,
        dmgMult: s.dmgMult ?? 1.0,
      })),
      hunters: eng.hunters.map(h => eng.serializeHunter(h)),
      minions: eng.minions.map(m => ({
        id: m.id,
        sleeperId: m.sleeperId || null,
        baseName: m.baseName || m.name.replace('·倀鬼', ''),
        isHuman: !!m.isHuman,
        name: m.name,
        lv: m.lv,
        xp: Math.floor(m.xp),
        xpNext: m.xpNext,
        x: Math.round(m.x),
        y: Math.round(m.y),
        facing: Math.round(m.facing * 100) / 100,
        hp: Math.ceil(m.hp),
        maxHp: m.maxHp,
      })),
      clones: eng.clones.map(c => ({
        id: c.id,
        name: c.name,
        lv: c.lv,
        x: Math.round(c.x),
        y: Math.round(c.y),
        facing: Math.round(c.facing * 100) / 100,
        hp: Math.ceil(c.hp),
        maxHp: c.maxHp,
        ttl: Math.round(c.ttl * 10) / 10,
        maxTtl: c.maxTtl,
      })),
      drops: eng.drops.map(d => ({
        id: d.id,
        type: d.type,
        tx: d.tx,
        ty: d.ty,
        x: Math.round(d.x),
        y: Math.round(d.y),
        ttl: Math.ceil(d.ttl),
      })),
      pCompact: compactProj,
    };

    // Lazy per-room serialization cache: ONLY serialize rooms whose integer _ver actually changed!
    const serializedRoomCache = new Map();
    const getSerializedRoom = (r) => {
      let sr = serializedRoomCache.get(r.id);
      if (!sr) {
        sr = eng.serializeRoom(r);
        serializedRoomCache.set(r.id, sr);
      }
      return sr;
    };

    for (const [pid, c] of this.clients.entries()) {
      if (c.ws.readyState !== 1) {
        this.clients.delete(pid);
        continue;
      }
      // Weak-network clients receive 10Hz (every 2nd broadcast) unless forced
      if (!forceAll && c.weak && (this.broadcastSeq % 2 !== 0)) continue;

      c.framesSent++;
      const sendFull = forceAll || c.forceKeyframe || (c.framesSent % 100 === 0);
      c.forceKeyframe = false;

      const newEvents = allEvents.filter(e => e.seq > c.lastEventSeq);
      if (newEvents.length > 0) {
        c.lastEventSeq = newEvents[newEvents.length - 1].seq;
      }

      const modeState = eng.serializeModeState(pid);
      let wireState;
      if (sendFull) {
        const allRooms = eng.rooms.map(r => {
          c.roomVers[r.id] = r._ver || 1;
          return getSerializedRoom(r);
        });
        wireState = {
          ...base,
          modeState,
          rooms: allRooms,
          events: newEvents,
        };
      } else {
        const roomsDelta = [];
        for (let i = 0; i < eng.rooms.length; i++) {
          const r = eng.rooms[i];
          const v = r._ver || 1;
          if (c.roomVers[r.id] !== v) {
            c.roomVers[r.id] = v;
            roomsDelta.push(getSerializedRoom(r));
          }
        }
        wireState = {
          ...base,
          modeState,
          delta: true,
          events: newEvents,
        };
        if (roomsDelta.length > 0) wireState.roomsDelta = roomsDelta;
      }

      try {
        c.ws.send(JSON.stringify({ type: 'state', state: wireState }));
      } catch {
        this.clients.delete(pid);
      }
    }
  }

  stopLoop() {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    if (this.endStopTimer) {
      clearTimeout(this.endStopTimer);
      this.endStopTimer = null;
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({
        ok: true,
        service: 'wusper-dormitory',
        version: '20270102-1',
        modes: Object.keys(GAME_MODES),
      }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    if (url.pathname === '/api/modes-status') {
      const modeKeys = Object.keys(GAME_MODES);
      const counts = {};
      await Promise.all(modeKeys.map(async (m) => {
        try {
          const id = env.MATCHMAKER.idFromName(`global-matchmaker-v3-${m}`);
          const res = await env.MATCHMAKER.get(id).fetch(`https://internal/ws/matchmaking?mode=${m}`);
          const data = await res.json();
          counts[m] = data.players || 0;
        } catch {
          counts[m] = 0;
        }
      }));
      return new Response(JSON.stringify({ ok: true, counts }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
        },
      });
    }

    if (url.pathname === '/ws/matchmaking') {
      const gameMode = normalizeGameMode(url.searchParams.get('mode'));
      const id = env.MATCHMAKER.idFromName(`global-matchmaker-v3-${gameMode}`);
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
