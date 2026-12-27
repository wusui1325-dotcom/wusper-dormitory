import {
  TILE_SIZE, MAP_COLS, MAP_ROWS, WORLD_W, WORLD_H,
  PREP_SECONDS, SLEEPER_COUNT,
  T_HALL, T_WALL, T_ROOM, T_DOOR, T_BED, T_HEAL,
  ROOM_DEFS, HUNTER_SPAWNS, SLEEPER_SPAWNS, DROP_SPAWN_TILES, AI_NAMES,
  BED_LEVELS, DOOR_LEVELS, TURRET_LEVELS, CONSOLE_LEVELS, MINE_LEVELS, REPAIR_LEVELS,
  GADGET_DEFS, HUNTER_DROP_DEFS, HUNTER_LEVELS, MINION_LEVELS, MINION_XP_DOOR_HIT, MINION_XP_DOOR_BREAK,
  HUNTER_XP_DOOR_HIT, HUNTER_XP_KILL, HUNTER_XP_BUILDING_DESTROY, HUNTER_XP_RELIC_SMASH,
  HUNTER_DROP_INTERVAL, HUNTER_DROP_TTL, HUNTER_DROP_MAX,
  MYSTERY_BOX_COST, MYSTERY_BOX_CD,
  SKILL_REPAIR_CD, SKILL_FRENZY_CD, SKILL_FRENZY_DUR, SKILL_SHOCK_CD, SKILL_SHOCK_DUR,
  SKILL_SHADOW_CD, SKILL_SHADOW_DUR, SKILL_SIPHON_CD, SKILL_SIPHON_DUR,
  getHunterLevelSpec, getMinionLevelSpec,
  createMapGrid, isDoorOutsideTile,
} from './constants.js?v=20261227-7';

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }
function tileCenter(tx, ty) { return { x: (tx + 0.5) * TILE_SIZE, y: (ty + 0.5) * TILE_SIZE }; }

export class GameEngine {
  constructor(config = {}) {
    this.grid = createMapGrid();
    this.mode = config.mode || 'training';
    this.aiDifficulty = config.aiDifficulty || 'normal';
    this.elapsed = 0;
    this.prepTimer = PREP_SECONDS;
    this.phase = 'prep';
    this.winner = null;
    this.winReason = '';
    this.events = [];
    this.eventSeq = 0;
    this.nextBldId = 1;
    this.nextProjId = 1;
    this.nextDropId = 1;
    this.nextMinionId = 1;

    this.rooms = ROOM_DEFS.map(def => ({
      id: def.id,
      name: def.name,
      x: def.x, y: def.y, w: def.w, h: def.h,
      door: [...def.door],
      bed: [...def.bed],
      facing: def.facing,
      ownerId: null,
      hasGrave: false,
      doorClosed: false,
      doorBroken: false,
      doorLv: 1,
      doorHp: DOOR_LEVELS[1].hp,
      doorMaxHp: DOOR_LEVELS[1].hp,
      bedLv: 1,
      shieldTimer: 0,
      shieldCd: 0,
      trapCd: 0,
      guillotineCd: 0,
      coilCd: 0,
      mysteryCd: 0,
      overdriveTimer: 0,
      repairBurstTimer: 0,
      buildings: {},
    }));

    // Original mechanic 1: 2 random rooms have a Lucky Shrine/Grave (+20% gold output!)
    const roomOrder = this.rooms.map(r => r.id).sort(() => Math.random() - 0.5);
    for (let i = 0; i < 2; i++) {
      const r = this.rooms[roomOrder[i]];
      r.hasGrave = true;
      // Place grave in a corner opposite the bed
      const gx = r.bed[0] === r.x ? r.x + r.w - 1 : r.x;
      const gy = r.bed[1] === r.y ? r.y + r.h - 1 : r.y;
      r.buildings[`${gx},${gy}`] = {
        id: this.nextBldId++,
        type: 'grave',
        lv: 1,
        tx: gx,
        ty: gy,
        angle: 0,
        fireCd: 0,
        stunTimer: 0,
      };
    }

    // Original mechanic 2: 4 random rooms spawn 1-2 abandoned fixtures (inheritable or smashable by Hunter!)
    const relicPool = ['console', 'turret', 'mine'];
    for (let i = 2; i < 6; i++) {
      const r = this.rooms[roomOrder[i]];
      const count = Math.random() < 0.45 ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const candidates = [];
        for (let y = r.y; y < r.y + r.h; y++) {
          for (let x = r.x; x < r.x + r.w; x++) {
            if (x === r.bed[0] && y === r.bed[1]) continue;
            if (!r.buildings[`${x},${y}`]) candidates.push({ tx: x, ty: y });
          }
        }
        if (candidates.length === 0) break;
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        const bType = relicPool[Math.floor(Math.random() * relicPool.length)];
        r.buildings[`${pick.tx},${pick.ty}`] = {
          id: this.nextBldId++,
          type: bType,
          lv: 1,
          tx: pick.tx,
          ty: pick.ty,
          angle: 0,
          fireCd: 0,
          stunTimer: 0,
          abandoned: true,
        };
      }
    }

    const humans = config.humanPlayers || [];
    const humanHunter = humans.find(p => p.role === 'hunter') || null;
    const humanSleepers = humans.filter(p => p.role === 'sleeper');

    const usedNames = new Set(humans.map(h => h.name));
    const pool = AI_NAMES.filter(n => !usedNames.has(n));
    const pickAiName = (idx) => pool[idx % pool.length] || `宿友 ${idx + 1}`;

    this.sleepers = [];
    for (let i = 0; i < SLEEPER_COUNT; i++) {
      const sp = SLEEPER_SPAWNS[i];
      const pos = tileCenter(sp.tx, sp.ty);
      const human = humanSleepers[i] || null;
      this.sleepers.push({
        id: human ? human.id : `ai_s_${i}`,
        name: human ? human.name : pickAiName(i),
        isAI: !human,
        alive: true,
        state: 'walking',
        roomId: null,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        facing: Math.PI / 2,
        speed: 148,
        gold: 0,
        power: 0,
        ecoTimer: 0,
        repairCd: 0,
        inputDx: 0,
        inputDy: 0,
        moveTarget: null,
        aiTargetRoomId: null,
        aiPath: [],
        aiStartDelay: 0.7 + Math.random() * 1.1,
        aiThinkCd: 1.5 + Math.random() * 1.2,
      });
    }

    const spawnIdx = typeof config.hunterSpawnIdx === 'number'
      ? config.hunterSpawnIdx % HUNTER_SPAWNS.length
      : Math.floor(Math.random() * HUNTER_SPAWNS.length);
    const hSpawn = HUNTER_SPAWNS[spawnIdx];
    const hPos = tileCenter(hSpawn.tx, hSpawn.ty);
    const lv1 = HUNTER_LEVELS[1];

    this.hunter = {
      id: humanHunter ? humanHunter.id : 'ai_hunter',
      name: humanHunter ? humanHunter.name : '獵夢者',
      isAI: !humanHunter,
      spawnIdx,
      alive: true,
      locked: true,
      x: hPos.x,
      y: hPos.y,
      facing: Math.PI / 2,
      lv: 1,
      xp: 0,
      xpNext: lv1.xpNext,
      hp: lv1.maxHp,
      maxHp: lv1.maxHp,
      atk: lv1.atk,
      speed: lv1.speed,
      buffs: {
        axe: 0, amulet: 0, armor: 0, hourglass: 0, boots: 0,
        vamp_fang: 0, iron_cloak: 0, corrode_claw: 0, soul_lantern: 0, blink_charm: 0, thunder_core: 0,
      },
      atkCd: 0,
      hitCount: 0,
      lastDamageTime: -99,
      frenzyTimer: 0,
      frenzyCd: 0,
      shockCd: 0,
      shadowTimer: 0,
      shadowCd: 0,
      siphonTimer: 0,
      siphonCd: 0,
      stunTimer: 0,
      rootTimer: 0,
      healing: false,
      healTickTimer: 0,
      kills: 0,
      inputDx: 0,
      inputDy: 0,
      moveTarget: null,
      aiMode: 'hunt',
      aiTargetRoomId: null,
      aiPath: [],
      aiThinkCd: 0.5,
      aiDoorTimer: 0,
      aiDoorStartHp: 0,
      aiRoomCooldowns: {},
    };

    this.projectiles = [];
    this.drops = [];       // [{ id, type, tx, ty, x, y, ttl }]
    this.minions = [];     // Fallen sleeper 倀鬼 assistants
    this.pendingMinions = []; // [{ name, x, y, timer }]
    this.dropTimer = 14;
    this.ecoAccum = 0;

    // AI sleepers prefer lucky grave rooms or larger rooms slightly
    const shuffledRoomIds = ROOM_DEFS.map(r => r.id).sort(() => Math.random() - 0.5);
    let rIdx = 0;
    for (const s of this.sleepers) {
      if (s.isAI) {
        s.aiTargetRoomId = shuffledRoomIds[rIdx++ % shuffledRoomIds.length];
      }
    }
  }

  pushEvent(type, payload = {}) {
    this.eventSeq++;
    this.events.push({ seq: this.eventSeq, type, ...payload });
    if (this.events.length > 60) this.events.shift();
  }

  getSleeper(id) { return this.sleepers.find(s => s.id === id) || null; }
  getRoom(id) { return this.rooms.find(r => r.id === id) || null; }

  getHunterEffectiveMaxHp() {
    const base = getHunterLevelSpec(this.hunter.lv).maxHp;
    return Math.floor(base * (1 + this.hunter.buffs.armor * 0.15));
  }

  getHunterEffectiveAtk() {
    const base = getHunterLevelSpec(this.hunter.lv).atk;
    return Math.floor(base * (1 + this.hunter.buffs.axe * 0.12));
  }

  getHunterEffectiveSpeed() {
    const base = getHunterLevelSpec(this.hunter.lv).speed;
    return Math.round(base * (1 + this.hunter.buffs.boots * 0.08));
  }

  getHunterSkillCdMult() {
    return 1 - Math.min(0.40, (this.hunter.buffs.blink_charm || 0) * 0.10);
  }

  isSleeperInsideOrExitingRoom(sleeperId, room) {
    if (!sleeperId || !room) return false;
    const s = this.getSleeper(sleeperId);
    if (!s || !s.alive || s.state !== 'walking') return false;
    const stx = Math.floor(s.x / TILE_SIZE);
    const sty = Math.floor(s.y / TILE_SIZE);
    // Inside the room interior
    if (stx >= room.x && stx < room.x + room.w && sty >= room.y && sty < room.y + room.h) {
      return true;
    }
    // Currently overlapping the doorway tile while stepping out (hitbox radius r = 16)
    const dc = tileCenter(room.door[0], room.door[1]);
    const overlapLim = TILE_SIZE * 0.5 + 16;
    if (Math.abs(s.x - dc.x) < overlapLim && Math.abs(s.y - dc.y) < overlapLim) {
      return true;
    }
    return false;
  }

  isTileWalkableFor(tx, ty, entityType, sleeperId = null) {
    if (tx < 0 || tx >= MAP_COLS || ty < 0 || ty >= MAP_ROWS) return false;
    const t = this.grid[ty][tx];
    if (t === T_WALL) return false;
    if (t === T_DOOR) {
      const room = this.rooms.find(r => r.door[0] === tx && r.door[1] === ty);
      if (!room) return true;
      if (room.doorBroken || !room.doorClosed) return true;
      // Allow a walking sleeper who was already inside (or in the doorway) when the door closed to exit freely
      if (entityType === 'sleeper' && this.isSleeperInsideOrExitingRoom(sleeperId, room)) {
        return true;
      }
      return false;
    }
    return true;
  }

  findPath(startTx, startTy, goalTx, goalTy, entityType, sleeperId = null) {
    if (startTx === goalTx && startTy === goalTy) return [];
    const visited = new Uint8Array(MAP_COLS * MAP_ROWS);
    const parent = new Int16Array(MAP_COLS * MAP_ROWS).fill(-1);
    const q = [];
    const startIdx = startTy * MAP_COLS + startTx;
    visited[startIdx] = 1;
    q.push(startIdx);

    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    let found = -1;
    let head = 0;
    while (head < q.length) {
      const cur = q[head++];
      const cx = cur % MAP_COLS;
      const cy = (cur / MAP_COLS) | 0;
      if (cx === goalTx && cy === goalTy) { found = cur; break; }
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= MAP_COLS || ny < 0 || ny >= MAP_ROWS) continue;
        const nIdx = ny * MAP_COLS + nx;
        if (visited[nIdx]) continue;
        if (nx === goalTx && ny === goalTy) {
          visited[nIdx] = 1;
          parent[nIdx] = cur;
          found = nIdx;
          break;
        }
        if (this.isTileWalkableFor(nx, ny, entityType, sleeperId)) {
          visited[nIdx] = 1;
          parent[nIdx] = cur;
          q.push(nIdx);
        }
      }
      if (found !== -1) break;
    }
    if (found === -1) return [];
    const path = [];
    let cur = found;
    while (cur !== -1 && cur !== startIdx) {
      path.push({ tx: cur % MAP_COLS, ty: (cur / MAP_COLS) | 0 });
      cur = parent[cur];
    }
    path.reverse();
    return path;
  }

  moveEntity(ent, dx, dy, speed, dt, entityType) {
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const ndx = dx / len;
    const ndy = dy / len;
    ent.facing = Math.atan2(ndy, ndx);
    const stepX = ndx * speed * dt;
    const stepY = ndy * speed * dt;
    const r = 16;

    const canStand = (px, py) => {
      const corners = [
        [px - r, py - r], [px + r, py - r],
        [px - r, py + r], [px + r, py + r],
      ];
      for (const [cx, cy] of corners) {
        const tx = Math.floor(cx / TILE_SIZE);
        const ty = Math.floor(cy / TILE_SIZE);
        if (!this.isTileWalkableFor(tx, ty, entityType, ent.id)) return false;
      }
      return true;
    };

    if (canStand(ent.x + stepX, ent.y)) ent.x += stepX;
    if (canStand(ent.x, ent.y + stepY)) ent.y += stepY;
    ent.x = clamp(ent.x, TILE_SIZE, WORLD_W - TILE_SIZE);
    ent.y = clamp(ent.y, TILE_SIZE, WORLD_H - TILE_SIZE);
  }

  handleCommand(playerId, cmd) {
    if (this.phase === 'ended') return { ok: false, reason: '對局已結束' };

    if (this.hunter.id === playerId) {
      if (cmd.type === 'move') {
        this.hunter.inputDx = clamp(Number(cmd.dx) || 0, -1, 1);
        this.hunter.inputDy = clamp(Number(cmd.dy) || 0, -1, 1);
        if (this.hunter.inputDx !== 0 || this.hunter.inputDy !== 0) {
          this.hunter.moveTarget = null;
        }
        return { ok: true };
      }
      if (cmd.type === 'moveTo') {
        this.hunter.moveTarget = { x: clamp(Number(cmd.x) || 0, 0, WORLD_W), y: clamp(Number(cmd.y) || 0, 0, WORLD_H) };
        return { ok: true };
      }
      if (cmd.type === 'hunterSkill') {
        return this.castHunterSkill(cmd.skill);
      }
      return { ok: false };
    }

    const s = this.getSleeper(playerId);
    if (!s || !s.alive) return { ok: false, reason: '角色已陣亡（觀戰中）' };

    if (cmd.type === 'move') {
      if (s.state !== 'walking') return { ok: false };
      s.inputDx = clamp(Number(cmd.dx) || 0, -1, 1);
      s.inputDy = clamp(Number(cmd.dy) || 0, -1, 1);
      if (s.inputDx !== 0 || s.inputDy !== 0) s.moveTarget = null;
      return { ok: true };
    }
    if (cmd.type === 'moveTo') {
      if (s.state !== 'walking') return { ok: false };
      s.moveTarget = { x: clamp(Number(cmd.x) || 0, 0, WORLD_W), y: clamp(Number(cmd.y) || 0, 0, WORLD_H) };
      return { ok: true };
    }

    if (s.state !== 'sleeping' || s.roomId === null) {
      return { ok: false, reason: '請先進入宿舍上床關門' };
    }
    const room = this.getRoom(s.roomId);
    if (!room) return { ok: false };

    if (cmd.type === 'upgradeBed') return this.upgradeBed(s, room);
    if (cmd.type === 'upgradeDoor') return this.upgradeDoor(s, room);
    if (cmd.type === 'repairDoor') return this.activateDoorRepair(s, room);
    if (cmd.type === 'build') return this.buildAt(s, room, cmd.tx, cmd.ty, cmd.bType);
    if (cmd.type === 'upgradeBuilding') return this.upgradeBuilding(s, room, cmd.tx, cmd.ty);
    if (cmd.type === 'sellBuilding') return this.sellBuilding(s, room, cmd.tx, cmd.ty);
    if (cmd.type === 'rollMysteryBox') return this.rollMysteryBox(s, room);

    return { ok: false };
  }

  upgradeBed(s, room) {
    const next = BED_LEVELS[room.bedLv + 1];
    if (!next) return { ok: false, reason: '床鋪已達最高等級' };
    if (room.doorLv < next.reqDoor) {
      return { ok: false, reason: `需要房門達到 Lv.${next.reqDoor}` };
    }
    if (s.gold < next.costGold || s.power < next.costPower) {
      return { ok: false, reason: '資源不足' };
    }
    s.gold -= next.costGold;
    s.power -= next.costPower;
    room.bedLv++;
    this.pushEvent('upgrade', { roomId: room.id, what: 'bed', lv: room.bedLv, tx: room.bed[0], ty: room.bed[1] });
    return { ok: true };
  }

  upgradeDoor(s, room) {
    if (room.doorBroken) return { ok: false, reason: '房門已被摧毀' };
    const next = DOOR_LEVELS[room.doorLv + 1];
    if (!next) return { ok: false, reason: '房門已達最高等級' };
    if (s.gold < next.costGold || s.power < next.costPower) {
      return { ok: false, reason: '資源不足' };
    }
    s.gold -= next.costGold;
    s.power -= next.costPower;
    room.doorLv++;
    room.doorMaxHp = next.hp;
    room.doorHp = next.hp;
    this.pushEvent('upgrade', { roomId: room.id, what: 'door', lv: room.doorLv, tx: room.door[0], ty: room.door[1] });
    return { ok: true };
  }

  activateDoorRepair(s, room) {
    if (room.doorBroken) return { ok: false, reason: '房門已被摧毀' };
    if (s.repairCd > 0) return { ok: false, reason: '維修冷卻中' };
    s.repairCd = SKILL_REPAIR_CD;
    room.repairBurstTimer = 4.0;
    this.pushEvent('repairSkill', { roomId: room.id, tx: room.door[0], ty: room.door[1] });
    return { ok: true };
  }

  buildAt(s, room, tx, ty, bType) {
    if (tx < room.x || tx >= room.x + room.w || ty < room.y || ty >= room.y + room.h) {
      return { ok: false, reason: '只能在自己宿舍地板上建造' };
    }
    if (tx === room.bed[0] && ty === room.bed[1]) return { ok: false, reason: '該格為床鋪' };
    const key = `${tx},${ty}`;
    if (room.buildings[key]) return { ok: false, reason: '該格已有設施' };

    let costGold = 0, costPower = 0;
    if (bType === 'turret') {
      costGold = TURRET_LEVELS[1].costGold;
      costPower = TURRET_LEVELS[1].costPower;
    } else if (bType === 'console') {
      if (room.bedLv < CONSOLE_LEVELS[1].reqBed) {
        return { ok: false, reason: `需要床鋪 Lv.${CONSOLE_LEVELS[1].reqBed}` };
      }
      costGold = CONSOLE_LEVELS[1].costGold;
    } else if (bType === 'repair') {
      const count = Object.values(room.buildings).filter(b => b.type === 'repair').length;
      if (count >= 4) return { ok: false, reason: '維修台最多建造 4 座' };
      costPower = REPAIR_LEVELS[1].costPower;
    } else if (bType === 'mine') {
      costPower = MINE_LEVELS[1].costPower;
    } else if (GADGET_DEFS[bType]) {
      const g = GADGET_DEFS[bType];
      const count = Object.values(room.buildings).filter(b => b.type === bType).length;
      if (count >= g.maxPerRoom) return { ok: false, reason: `${g.name}每房限建 1 座` };
      costGold = g.costGold;
      costPower = g.costPower;
    } else {
      return { ok: false, reason: '未知建築類型' };
    }

    if (s.gold < costGold || s.power < costPower) {
      return { ok: false, reason: '資源不足' };
    }
    s.gold -= costGold;
    s.power -= costPower;
    room.buildings[key] = {
      id: this.nextBldId++,
      type: bType,
      lv: 1,
      tx,
      ty,
      angle: 0,
      fireCd: 0,
      stunTimer: 0,
    };
    this.pushEvent('build', { roomId: room.id, bType, tx, ty });
    return { ok: true };
  }

  upgradeBuilding(s, room, tx, ty) {
    const key = `${tx},${ty}`;
    const b = room.buildings[key];
    if (!b) return { ok: false, reason: '該格無設施' };

    let table = null;
    if (b.type === 'turret') table = TURRET_LEVELS;
    else if (b.type === 'console') table = CONSOLE_LEVELS;
    else if (b.type === 'mine') table = MINE_LEVELS;
    else if (b.type === 'repair') table = REPAIR_LEVELS;
    else return { ok: false, reason: '該設施無法升級' };

    const next = table[b.lv + 1];
    if (!next) return { ok: false, reason: '已達最高等級' };
    if (next.reqBed && room.bedLv < next.reqBed) {
      return { ok: false, reason: `需要床鋪 Lv.${next.reqBed}` };
    }
    if (s.gold < (next.costGold || 0) || s.power < (next.costPower || 0)) {
      return { ok: false, reason: '資源不足' };
    }
    s.gold -= (next.costGold || 0);
    s.power -= (next.costPower || 0);
    b.lv++;
    this.pushEvent('upgrade', { roomId: room.id, what: b.type, lv: b.lv, tx, ty });
    return { ok: true };
  }

  sellBuilding(s, room, tx, ty) {
    const key = `${tx},${ty}`;
    const b = room.buildings[key];
    if (!b) return { ok: false };
    if (b.type === 'grave') return { ok: false, reason: '聚財古碑無法拆除' };
    let refundGold = 0, refundPower = 0;
    if (b.type === 'turret') {
      refundGold = Math.floor(TURRET_LEVELS[b.lv].costGold * 0.5);
      refundPower = Math.floor(TURRET_LEVELS[b.lv].costPower * 0.5);
    } else if (b.type === 'console') {
      refundGold = Math.floor(CONSOLE_LEVELS[b.lv].costGold * 0.5);
    } else if (b.type === 'mine') {
      refundPower = Math.floor(MINE_LEVELS[b.lv].costPower * 0.5);
    } else if (b.type === 'repair') {
      refundPower = Math.floor(REPAIR_LEVELS[b.lv].costPower * 0.5);
    } else if (GADGET_DEFS[b.type]) {
      refundGold = Math.floor(GADGET_DEFS[b.type].costGold * 0.5);
      refundPower = Math.floor(GADGET_DEFS[b.type].costPower * 0.5);
    }
    s.gold += refundGold;
    s.power += refundPower;
    delete room.buildings[key];
    this.pushEvent('sell', { roomId: room.id, tx, ty });
    return { ok: true };
  }

  // Original Mystery Box (魔盒) roll mechanic!
  rollMysteryBox(s, room) {
    const box = Object.values(room.buildings).find(b => b.type === 'mystery_box');
    if (!box) return { ok: false, reason: '房內沒有神秘魔盒' };
    if (room.mysteryCd > 0) return { ok: false, reason: `魔盒冷卻中（${Math.ceil(room.mysteryCd)}s）` };
    if (s.gold < MYSTERY_BOX_COST) return { ok: false, reason: `需要 ${MYSTERY_BOX_COST} 金開啟魔盒` };

    s.gold -= MYSTERY_BOX_COST;
    room.mysteryCd = MYSTERY_BOX_CD;

    const r = Math.random();
    const bc = tileCenter(box.tx, box.ty);
    let msg = '';
    if (r < 0.24) {
      // Free random building placed in an empty tile!
      const empty = [];
      for (let y = room.y; y < room.y + room.h; y++) {
        for (let x = room.x; x < room.x + room.w; x++) {
          if (x === room.bed[0] && y === room.bed[1]) continue;
          if (!room.buildings[`${x},${y}`]) empty.push({ tx: x, ty: y });
        }
      }
      if (empty.length > 0) {
        const spot = empty[Math.floor(Math.random() * empty.length)];
        const rewards = [
          { type: 'mine', lv: 1, label: '免費銅礦機' },
          { type: 'repair', lv: 1, label: '免費維修台' },
          { type: 'console', lv: 1, label: '免費遊戲機' },
          { type: 'turret', lv: 2, label: '免費二級炮台' },
        ];
        const pick = rewards[Math.floor(Math.random() * rewards.length)];
        room.buildings[`${spot.tx},${spot.ty}`] = {
          id: this.nextBldId++,
          type: pick.type,
          lv: pick.lv,
          tx: spot.tx,
          ty: spot.ty,
          angle: 0,
          fireCd: 0,
          stunTimer: 0,
        };
        msg = `魔盒開出「${pick.label}」！`;
      } else {
        const bonus = Math.max(60, BED_LEVELS[room.bedLv].gps * 10);
        s.gold += bonus;
        msg = `房間已滿，魔盒折現 +${bonus} 金！`;
      }
    } else if (r < 0.46) {
      const bonus = Math.max(45, BED_LEVELS[room.bedLv].gps * 12);
      s.gold += bonus;
      msg = `魔盒開出橫財 +${bonus} 金！`;
    } else if (r < 0.64) {
      s.power += 64;
      msg = '魔盒開出高壓電池 +64 電！';
    } else if (r < 0.80) {
      if (!room.doorBroken) {
        room.doorHp = Math.min(room.doorMaxHp, room.doorHp + Math.floor(room.doorMaxHp * 0.40));
      }
      msg = '魔盒觸發「宿舍祝福」，房門回復 40% 血量！';
    } else if (r < 0.92) {
      room.overdriveTimer = 6.0;
      msg = '魔盒觸發「炮台超載」，全房炮台 6 秒內攻速 +60%！';
    } else {
      this.grantHunterXp(25);
      msg = '魔盒開出空盒驚魂，驚動了獵夢者（+25 XP）！';
    }

    this.pushEvent('mysteryResult', { roomId: room.id, sleeperId: s.id, text: msg, x: bc.x, y: bc.y });
    return { ok: true };
  }

  damageHunter(dmg, ownerId, source = 'turret') {
    if (!this.hunter.alive || this.phase === 'ended' || dmg <= 0) return false;
    const h = this.hunter;
    let reduction = Math.min(0.48, (h.buffs.iron_cloak || 0) * 0.08);
    if (h.lv >= 3) reduction += 0.12;
    if (h.shadowTimer > 0) reduction += 0.25;
    reduction = Math.min(0.70, reduction);
    const finalDmg = Math.max(1, Math.floor(dmg * (1 - reduction)));
    h.lastDamageTime = this.elapsed;
    h.hp = Math.max(0, h.hp - finalDmg);
    if (this.hunter.hp <= 0) {
      this.hunter.alive = false;
      this.phase = 'ended';
      this.winner = 'sleepers';
      const killer = this.getSleeper(ownerId);
      const srcLabel = source === 'guillotine' ? '的處決斷頭台' :
                       source === 'spikes' ? '的門前倒刺' :
                       source === 'coil' ? '的電磁線圈' : '的防線';
      this.winReason = killer ? `${killer.name} ${srcLabel}擊殺了獵夢者！` : '躺平者防線成功擊殺獵夢者！';
      this.pushEvent('hunterKilled', { killerName: killer ? killer.name : '', source });
      return true;
    }
    return false;
  }

  castHunterSkill(skill) {
    const h = this.hunter;
    if (!h.alive || h.locked || (h.stunTimer > 0 && skill !== 'shadow_step')) return { ok: false };
    const cdr = this.getHunterSkillCdMult();

    if (skill === 'frenzy') {
      if (h.frenzyCd > 0) return { ok: false, reason: '狂暴冷卻中' };
      h.frenzyCd = Math.round(SKILL_FRENZY_CD * cdr * 10) / 10;
      h.frenzyTimer = SKILL_FRENZY_DUR;
      this.pushEvent('hunterSkill', { skill: 'frenzy', x: h.x, y: h.y });
      this.checkTalismanCounter();
      return { ok: true };
    }
    if (skill === 'shock') {
      if (h.shockCd > 0) return { ok: false, reason: '震懾冷卻中' };
      h.shockCd = Math.round(SKILL_SHOCK_CD * cdr * 10) / 10;
      const shockRange = 6.5 * TILE_SIZE;
      let stunnedCount = 0;
      for (const room of this.rooms) {
        for (const b of Object.values(room.buildings)) {
          if (b.type === 'turret') {
            const c = tileCenter(b.tx, b.ty);
            if (dist(h.x, h.y, c.x, c.y) <= shockRange) {
              b.stunTimer = SKILL_SHOCK_DUR;
              stunnedCount++;
            }
          }
        }
      }
      this.pushEvent('hunterSkill', { skill: 'shock', x: h.x, y: h.y, stunnedCount });
      this.checkTalismanCounter();
      return { ok: true };
    }
    if (skill === 'shadow_step') {
      if (h.shadowCd > 0) return { ok: false, reason: '暗影突襲冷卻中' };
      h.shadowCd = Math.round(SKILL_SHADOW_CD * cdr * 10) / 10;
      h.shadowTimer = SKILL_SHADOW_DUR;
      h.stunTimer = 0;
      h.rootTimer = 0;
      this.pushEvent('hunterSkill', { skill: 'shadow_step', x: h.x, y: h.y });
      return { ok: true };
    }
    if (skill === 'blood_siphon') {
      if (h.siphonCd > 0) return { ok: false, reason: '嗜血汲取冷卻中' };
      h.siphonCd = Math.round(SKILL_SIPHON_CD * cdr * 10) / 10;
      h.siphonTimer = SKILL_SIPHON_DUR;
      const instantHeal = Math.floor(h.maxHp * 0.18);
      h.hp = Math.min(h.maxHp, h.hp + instantHeal);
      this.pushEvent('hunterSkill', { skill: 'blood_siphon', x: h.x, y: h.y, heal: instantHeal });
      this.checkTalismanCounter();
      return { ok: true };
    }
    return { ok: false };
  }

  checkTalismanCounter() {
    const h = this.hunter;
    for (const room of this.rooms) {
      if (!room.ownerId || room.doorBroken) continue;
      const hasTalisman = Object.values(room.buildings).some(b => b.type === 'talisman');
      if (!hasTalisman) continue;
      const dc = tileCenter(room.door[0], room.door[1]);
      if (dist(h.x, h.y, dc.x, dc.y) <= 5.5 * TILE_SIZE) {
        if (Math.random() < 0.30) {
          if (h.shadowTimer > 0) return;
          const dur = h.lv >= 12 ? 1.5 : 3.0;
          h.stunTimer = Math.max(h.stunTimer, dur);
          this.pushEvent('talismanStun', { roomId: room.id, x: h.x, y: h.y });
          return;
        }
      }
    }
  }

  grantHunterXp(amount) {
    const h = this.hunter;
    const scaled = Math.round(amount * (1 + h.buffs.hourglass * 0.20));
    h.xp += scaled;
    while (h.xp >= h.xpNext) {
      h.xp -= h.xpNext;
      h.lv++;
      const stats = getHunterLevelSpec(h.lv);
      const newMaxHp = this.getHunterEffectiveMaxHp();
      const hpGain = Math.max(0, newMaxHp - h.maxHp);
      h.maxHp = newMaxHp;
      h.atk = this.getHunterEffectiveAtk();
      h.speed = this.getHunterEffectiveSpeed();
      h.xpNext = stats.xpNext;
      h.hp = Math.min(h.maxHp, h.hp + hpGain + Math.floor(h.maxHp * 0.25));
      this.pushEvent('hunterLevelUp', { lv: h.lv, x: h.x, y: h.y });
    }
  }

  spawnHunterDrop() {
    if (this.drops.length >= HUNTER_DROP_MAX) return;
    const occupied = new Set(this.drops.map(d => `${d.tx},${d.ty}`));
    const free = DROP_SPAWN_TILES.filter(t => !occupied.has(`${t.tx},${t.ty}`));
    if (free.length === 0) return;
    const spot = free[Math.floor(Math.random() * free.length)];
    const types = Object.keys(HUNTER_DROP_DEFS);
    const type = types[Math.floor(Math.random() * types.length)];
    const pos = tileCenter(spot.tx, spot.ty);
    const drop = { id: this.nextDropId++, type, tx: spot.tx, ty: spot.ty, x: pos.x, y: pos.y, ttl: HUNTER_DROP_TTL };
    this.drops.push(drop);
    this.pushEvent('hunterDropSpawn', { type, name: HUNTER_DROP_DEFS[type].name, x: pos.x, y: pos.y });
  }

  applyHunterDrop(drop) {
    const h = this.hunter;
    const def = HUNTER_DROP_DEFS[drop.type];
    if (!def) return;
    let stacks = 1;
    if (drop.type === 'book') {
      this.grantHunterXp(140);
    } else {
      if (typeof h.buffs[drop.type] !== 'number') h.buffs[drop.type] = 0;
      if (h.buffs[drop.type] < 6) h.buffs[drop.type]++;
      stacks = h.buffs[drop.type];
      if (drop.type === 'axe') {
        h.atk = this.getHunterEffectiveAtk();
      } else if (drop.type === 'boots') {
        h.speed = this.getHunterEffectiveSpeed();
      } else if (drop.type === 'armor') {
        const oldMax = h.maxHp;
        h.maxHp = this.getHunterEffectiveMaxHp();
        h.hp = Math.min(h.maxHp, h.hp + Math.max(60, h.maxHp - oldMax) + Math.floor(h.maxHp * 0.12));
      }
    }
    this.pushEvent('hunterDropPickup', {
      type: drop.type,
      name: def.name,
      desc: def.desc,
      stacks,
      x: h.x,
      y: h.y,
    });
  }

  // ---- Main simulation step ----
  step(dt) {
    if (this.phase === 'ended') return;
    dt = Math.min(dt, 0.1);
    this.elapsed += dt;

    // 1. Prep countdown & timed hallway drops
    if (this.phase === 'prep') {
      this.prepTimer -= dt;
      if (this.prepTimer <= 0) {
        this.prepTimer = 0;
        this.phase = 'hunt';
        this.hunter.locked = false;
        this.pushEvent('huntStart', { spawnIdx: this.hunter.spawnIdx });
      }
    } else if (this.phase === 'hunt') {
      this.dropTimer -= dt;
      if (this.dropTimer <= 0) {
        this.dropTimer = HUNTER_DROP_INTERVAL;
        this.spawnHunterDrop();
      }
      // Expire timed drops (25s TTL like original)
      for (let i = this.drops.length - 1; i >= 0; i--) {
        this.drops[i].ttl -= dt;
        if (this.drops[i].ttl <= 0) this.drops.splice(i, 1);
      }
    }

    // 2. Pending 倀鬼 spawns
    for (let i = this.pendingMinions.length - 1; i >= 0; i--) {
      const pm = this.pendingMinions[i];
      pm.timer -= dt;
      if (pm.timer <= 0) {
        this.pendingMinions.splice(i, 1);
        const mLv = Math.max(1, Math.floor(pm.lv || 1));
        const mSpec = getMinionLevelSpec(mLv);
        this.minions.push({
          id: this.nextMinionId++,
          name: `${pm.name}·倀鬼`,
          lv: mLv,
          xp: pm.xp || 0,
          xpNext: mSpec.xpNext,
          x: pm.x,
          y: pm.y,
          facing: Math.PI / 2,
          hp: mSpec.maxHp,
          maxHp: mSpec.maxHp,
          atk: mSpec.atk,
          speed: mSpec.speed,
          atkCd: 0,
          hitCount: 0,
          aiTargetRoomId: null,
          aiPath: [],
          aiThinkCd: 0.4,
        });
        this.pushEvent('minionSpawn', { name: `${pm.name}·倀鬼`, lv: mLv, x: pm.x, y: pm.y });
      }
    }

    // 3. Update sleepers
    for (const s of this.sleepers) {
      if (!s.alive) continue;
      if (s.repairCd > 0) s.repairCd = Math.max(0, s.repairCd - dt);

      if (s.state === 'walking') {
        if (s.isAI) {
          this.updateAiSleeperWalking(s, dt);
        } else {
          if (s.inputDx !== 0 || s.inputDy !== 0) {
            this.moveEntity(s, s.inputDx, s.inputDy, s.speed, dt, 'sleeper');
          } else if (s.moveTarget) {
            const d = dist(s.x, s.y, s.moveTarget.x, s.moveTarget.y);
            if (d < 8) {
              s.moveTarget = null;
            } else {
              this.moveEntity(s, s.moveTarget.x - s.x, s.moveTarget.y - s.y, s.speed, dt, 'sleeper');
            }
          }
        }
        this.checkAutoBed(s);
      } else if (s.state === 'sleeping') {
        if (s.isAI) {
          this.updateAiSleeperEconomy(s, dt);
        }
      }
    }

    // 4. Economy tick (exact per-sleeper 1.00s cadence, with Lucky Grave +20% gold bonus!)
    for (const s of this.sleepers) {
      if (!s.alive || s.state !== 'sleeping' || s.roomId === null) continue;
      s.ecoTimer = (s.ecoTimer || 0) + dt;
      while (s.ecoTimer >= 1.0) {
        s.ecoTimer -= 1.0;
        const room = this.getRoom(s.roomId);
        if (!room) break;

        const mult = room.hasGrave ? 1.20 : 1.0;
        const bedGold = Math.ceil(BED_LEVELS[room.bedLv].gps * mult);
        let gps = bedGold;
        let pps = 0;
        let repairPct = 0;
        const mines = [];
        const consoles = [];
        for (const b of Object.values(room.buildings)) {
          if (b.type === 'console') {
            const pAmt = CONSOLE_LEVELS[b.lv].pps;
            pps += pAmt;
            consoles.push([b.tx, b.ty, pAmt]);
          } else if (b.type === 'mine') {
            const mAmt = Math.ceil(MINE_LEVELS[b.lv].gps * mult);
            gps += mAmt;
            mines.push([b.tx, b.ty, mAmt]);
          } else if (b.type === 'repair') {
            repairPct += REPAIR_LEVELS[b.lv].healPct;
          }
        }
        s.gold += gps;
        s.power += pps;
        this.pushEvent('incomeTick', {
          roomId: room.id,
          bedTx: room.bed[0],
          bedTy: room.bed[1],
          bedGold,
          mines,
          consoles,
        });
        if (!room.doorBroken && room.doorClosed && repairPct > 0 && room.doorHp < room.doorMaxHp) {
          room.doorHp = Math.min(room.doorMaxHp, room.doorHp + room.doorMaxHp * repairPct);
        }
      }
    }

    // 5. Room timers, gadgets & turrets (targeting Hunter OR 倀鬼 minions!)
    for (const room of this.rooms) {
      if (room.shieldTimer > 0) room.shieldTimer = Math.max(0, room.shieldTimer - dt);
      if (room.shieldCd > 0) room.shieldCd = Math.max(0, room.shieldCd - dt);
      if (room.trapCd > 0) room.trapCd = Math.max(0, room.trapCd - dt);
      if (room.guillotineCd > 0) room.guillotineCd = Math.max(0, room.guillotineCd - dt);
      if (room.coilCd > 0) room.coilCd = Math.max(0, room.coilCd - dt);
      if (room.mysteryCd > 0) room.mysteryCd = Math.max(0, room.mysteryCd - dt);
      if (room.overdriveTimer > 0) room.overdriveTimer = Math.max(0, room.overdriveTimer - dt);
      if (room.repairBurstTimer > 0) {
        room.repairBurstTimer = Math.max(0, room.repairBurstTimer - dt);
        if (!room.doorBroken && room.doorHp < room.doorMaxHp) {
          room.doorHp = Math.min(room.doorMaxHp, room.doorHp + room.doorMaxHp * (0.35 / 4.0) * dt);
        }
      }

      if (!room.ownerId) continue;
      const owner = this.getSleeper(room.ownerId);
      if (!owner || !owner.alive) continue;

      const bList = Object.values(room.buildings);
      const hasAtm = bList.some(b => b.type === 'atm');
      const hasTrap = bList.some(b => b.type === 'trap');
      const hasGuillotine = bList.some(b => b.type === 'guillotine');
      const hasWatchtower = bList.some(b => b.type === 'watchtower');
      const hasAccelerator = bList.some(b => b.type === 'accelerator');
      const coilBld = bList.find(b => b.type === 'coil');

      const dc = tileCenter(room.door[0], room.door[1]);
      const hDistToDoor = dist(this.hunter.x, this.hunter.y, dc.x, dc.y);

      if (hasTrap && room.trapCd <= 0 && !this.hunter.locked && this.hunter.alive &&
          this.hunter.hp / this.hunter.maxHp <= 0.35 && hDistToDoor <= 5.5 * TILE_SIZE) {
        room.trapCd = 20;
        if (this.hunter.shadowTimer <= 0) {
          this.hunter.rootTimer = Math.max(this.hunter.rootTimer, this.hunter.lv >= 12 ? 1.75 : 3.5);
        }
        this.pushEvent('netTrap', { roomId: room.id, x: this.hunter.x, y: this.hunter.y });
      }

      if (hasGuillotine && room.guillotineCd <= 0 && !this.hunter.locked && this.hunter.alive &&
          this.hunter.hp / this.hunter.maxHp <= 0.20 && hDistToDoor <= 5.5 * TILE_SIZE) {
        room.guillotineCd = 18;
        const gDmg = Math.max(50, Math.floor(this.hunter.maxHp * 0.10));
        this.pushEvent('guillotineStrike', { roomId: room.id, dmg: gDmg, x: this.hunter.x, y: this.hunter.y });
        if (this.damageHunter(gDmg, owner.id, 'guillotine')) return;
      }

      // Original Electromagnetic Coil: proximity pulse + scales turret fire rate!
      let coilSpeedBonus = 0;
      if (coilBld && !this.hunter.locked && this.hunter.alive && hDistToDoor <= 4.5 * TILE_SIZE) {
        const proximity = clamp(1 - hDistToDoor / (4.5 * TILE_SIZE), 0.15, 1.0);
        coilSpeedBonus = 0.40 * proximity;
        if (room.coilCd <= 0) {
          room.coilCd = 1.0;
          const cDmg = Math.max(18, Math.floor(this.hunter.hp * (0.008 + 0.012 * proximity)));
          const cc = tileCenter(coilBld.tx, coilBld.ty);
          this.pushEvent('coilShock', {
            roomId: room.id,
            dmg: cDmg,
            fx: cc.x, fy: cc.y,
            tx: this.hunter.x, ty: this.hunter.y,
          });
          if (this.damageHunter(cDmg, owner.id, 'coil')) return;
        }
      }

      // Original Particle Accelerator (+50% speed), Coil proximity boost, Mystery Box overdrive (+60%)
      const rangeMult = hasWatchtower ? 1.25 : 1.0;
      const speedMult = (hasAccelerator ? 1.50 : 1.0) + coilSpeedBonus + (room.overdriveTimer > 0 ? 0.60 : 0);

      for (const b of bList) {
        if (b.type !== 'turret') continue;
        if (b.stunTimer > 0) {
          b.stunTimer = Math.max(0, b.stunTimer - dt);
          continue;
        }
        if (b.fireCd > 0) b.fireCd = Math.max(0, b.fireCd - dt);
        if (this.hunter.locked) continue;

        const tSpec = TURRET_LEVELS[b.lv];
        const maxRangePx = tSpec.range * rangeMult * TILE_SIZE;
        const bc = tileCenter(b.tx, b.ty);

        // Pick target: prioritize Hunter if in range, else nearest 倀鬼 minion
        let targetKind = null;
        let targetEnt = null;
        if (this.hunter.alive && dist(bc.x, bc.y, this.hunter.x, this.hunter.y) <= maxRangePx) {
          targetKind = 'hunter';
          targetEnt = this.hunter;
        } else if (this.minions.length > 0) {
          let bestD = maxRangePx;
          for (const m of this.minions) {
            const md = dist(bc.x, bc.y, m.x, m.y);
            if (md <= bestD) { bestD = md; targetKind = 'minion'; targetEnt = m; }
          }
        }

        if (targetEnt) {
          b.angle = Math.atan2(targetEnt.y - bc.y, targetEnt.x - bc.x);
          if (b.fireCd <= 0) {
            const dreadSlow = (this.hunter.alive && !this.hunter.locked && this.hunter.lv >= 9 && dist(bc.x, bc.y, this.hunter.x, this.hunter.y) <= 4.5 * TILE_SIZE) ? 0.80 : 1.0;
            b.fireCd = tSpec.rate / Math.max(0.4, speedMult * dreadSlow);
            this.projectiles.push({
              id: this.nextProjId++,
              x: bc.x + Math.cos(b.angle) * 18,
              y: bc.y + Math.sin(b.angle) * 18,
              targetKind,
              targetId: targetKind === 'minion' ? targetEnt.id : 'hunter',
              dmg: tSpec.dmg,
              lv: b.lv,
              ownerId: owner.id,
              speed: 520,
            });
            if (hasAtm && targetKind === 'hunter') {
              owner.gold += Math.max(1, Math.floor(Math.pow(2, b.lv - 1) * 0.5));
            }
          }
        }
      }
    }

    // 6. Update Projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      let target = null;
      if (p.targetKind === 'hunter') {
        target = this.hunter.alive ? this.hunter : null;
      } else {
        target = this.minions.find(m => m.id === p.targetId) || null;
      }
      if (!target) { this.projectiles.splice(i, 1); continue; }

      const dx = target.x - p.x;
      const dy = target.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d <= p.speed * dt + 14) {
        this.projectiles.splice(i, 1);
        if (p.targetKind === 'hunter') {
          if (this.damageHunter(p.dmg, p.ownerId, 'turret')) return;
        } else {
          const mRed = target.lv >= 3 ? 0.12 : 0;
          target.hp -= Math.max(1, Math.floor(p.dmg * (1 - mRed)));
          if (target.hp <= 0) {
            const idx = this.minions.indexOf(target);
            if (idx !== -1) this.minions.splice(idx, 1);
            // Respawn minion at Hunter's gate after 22s
            const hSp = HUNTER_SPAWNS[this.hunter.spawnIdx];
            const spPos = tileCenter(hSp.tx, hSp.ty);
            this.pendingMinions.push({ name: target.name.replace('·倀鬼', ''), lv: target.lv, xp: target.xp, x: spPos.x, y: spPos.y, timer: 22 });
            this.pushEvent('minionBanished', { name: target.name, x: target.x, y: target.y });
          }
        }
      } else {
        p.x += (dx / d) * p.speed * dt;
        p.y += (dy / d) * p.speed * dt;
      }
    }

    // 7. Update 倀鬼 Minions
    if (this.phase === 'hunt') {
      for (const m of this.minions) {
        this.updateMinion(m, dt);
        if (this.phase === 'ended') return;
      }
    }

    // 8. Update Hunter
    if (this.hunter.alive && !this.hunter.locked) {
      this.updateHunter(dt);
    }
  }

  grantMinionXp(m, amount) {
    m.xp += amount;
    while (m.xp >= m.xpNext) {
      m.xp -= m.xpNext;
      m.lv += 1;
      const spec = getMinionLevelSpec(m.lv);
      const hpRatio = m.maxHp > 0 ? m.hp / m.maxHp : 1;
      m.maxHp = spec.maxHp;
      m.hp = Math.min(m.maxHp, Math.ceil(m.maxHp * Math.min(1, hpRatio + 0.4)));
      m.atk = spec.atk;
      m.speed = spec.speed;
      m.xpNext = spec.xpNext;
      this.pushEvent('minionLevelUp', { name: m.name, lv: m.lv, x: m.x, y: m.y });
    }
  }

  updateMinion(m, dt) {
    if (m.atkCd > 0) m.atkCd = Math.max(0, m.atkCd - dt);
    m.aiThinkCd -= dt;

    const lanternMult = 1 + (this.hunter.buffs.soul_lantern || 0) * 0.15;
    const effSpeed = Math.round(m.speed * lanternMult);

    const curTx = Math.floor(m.x / TILE_SIZE);
    const curTy = Math.floor(m.y / TILE_SIZE);

    let targetRoom = this.getRoom(m.aiTargetRoomId);
    if (!targetRoom || !targetRoom.ownerId || !this.getSleeper(targetRoom.ownerId)?.alive || targetRoom.doorBroken) {
      const occupied = this.rooms.filter(r => r.ownerId && this.getSleeper(r.ownerId)?.alive && !r.doorBroken);
      if (occupied.length === 0) return;
      occupied.sort((a, b) => dist(m.x, m.y, a.door[0] * TILE_SIZE, a.door[1] * TILE_SIZE) - dist(m.x, m.y, b.door[0] * TILE_SIZE, b.door[1] * TILE_SIZE));
      targetRoom = occupied[0];
      m.aiTargetRoomId = targetRoom.id;
      m.aiPath = [];
    }

    const outside = isDoorOutsideTile(targetRoom);
    const outCenter = tileCenter(outside.tx, outside.ty);
    const d = dist(m.x, m.y, outCenter.x, outCenter.y);

    if (d > 22) {
      if (m.aiThinkCd <= 0 || m.aiPath.length === 0) {
        m.aiThinkCd = 0.8;
        m.aiPath = this.findPath(curTx, curTy, outside.tx, outside.ty, 'hunter');
      }
      this.followPath(m, effSpeed, dt, 'hunter');
    } else if (m.atkCd <= 0) {
      m.atkCd = 1.25;
      m.hitCount = (m.hitCount || 0) + 1;
      const dc = tileCenter(targetRoom.door[0], targetRoom.door[1]);
      m.facing = Math.atan2(dc.y - m.y, dc.x - m.x);

      let mDmg = Math.floor(m.atk * lanternMult);
      const isCrit = (m.lv >= 6 && m.hitCount % 3 === 0);
      if (isCrit) mDmg = Math.floor(mDmg * 1.5);
      if (m.lv >= 9) mDmg += Math.floor(targetRoom.doorMaxHp * 0.01);

      if (targetRoom.shieldTimer <= 0) {
        targetRoom.doorHp = Math.max(0, targetRoom.doorHp - mDmg);
      }
      if (m.lv >= 12) {
        m.hp = Math.min(m.maxHp, m.hp + Math.floor(m.maxHp * 0.02));
      }
      this.grantHunterXp(6);
      this.grantMinionXp(m, MINION_XP_DOOR_HIT);
      this.pushEvent('doorHit', {
        roomId: targetRoom.id,
        dmg: targetRoom.shieldTimer > 0 ? 0 : mDmg,
        tx: targetRoom.door[0],
        ty: targetRoom.door[1],
        ax: m.x,
        ay: m.y,
        isCrit,
        isMinion: true,
      });
      if (targetRoom.doorHp <= 0) {
        targetRoom.doorBroken = true;
        targetRoom.doorClosed = false;
        this.grantMinionXp(m, MINION_XP_DOOR_BREAK);
        this.pushEvent('doorBreak', {
          roomId: targetRoom.id,
          roomName: targetRoom.name,
          tx: targetRoom.door[0],
          ty: targetRoom.door[1],
        });
      }
    }
  }

  checkAutoBed(s) {
    for (const room of this.rooms) {
      if (room.ownerId !== null || room.doorBroken) continue;
      const tx = Math.floor(s.x / TILE_SIZE);
      const ty = Math.floor(s.y / TILE_SIZE);
      if (tx < room.x || tx >= room.x + room.w || ty < room.y || ty >= room.y + room.h) continue;
      const bc = tileCenter(room.bed[0], room.bed[1]);
      if (dist(s.x, s.y, bc.x, bc.y) <= 1.35 * TILE_SIZE) {
        room.ownerId = s.id;
        room.doorClosed = true;
        s.state = 'sleeping';
        s.roomId = room.id;
        s.x = bc.x;
        s.y = bc.y;
        s.inputDx = 0;
        s.inputDy = 0;
        s.moveTarget = null;
        s.gold += 30;
        s.ecoTimer = 0.85;
        // Claim any pre-spawned abandoned fixtures inside the room!
        let inherited = 0;
        for (const b of Object.values(room.buildings)) {
          if (b.abandoned) {
            b.abandoned = false;
            inherited++;
          }
        }
        // Prompt any other walking AI sleepers targeting or inside this room to reroute out immediately
        for (const other of this.sleepers) {
          if (other.id === s.id || !other.alive || other.state !== 'walking') continue;
          if (other.isAI && (other.aiTargetRoomId === room.id || this.isSleeperInsideOrExitingRoom(other.id, room))) {
            other.aiTargetRoomId = null;
            other.aiPath = [];
          }
        }
        this.pushEvent('bedClaim', {
          sleeperId: s.id,
          name: s.name,
          roomId: room.id,
          roomName: room.name,
          hasGrave: room.hasGrave,
          inherited,
        });
        return;
      }
    }
  }

  updateHunter(dt) {
    const h = this.hunter;
    if (h.atkCd > 0) h.atkCd = Math.max(0, h.atkCd - dt);
    if (h.frenzyTimer > 0) h.frenzyTimer = Math.max(0, h.frenzyTimer - dt);
    if (h.frenzyCd > 0) h.frenzyCd = Math.max(0, h.frenzyCd - dt);
    if (h.shockCd > 0) h.shockCd = Math.max(0, h.shockCd - dt);
    if (h.shadowTimer > 0) h.shadowTimer = Math.max(0, h.shadowTimer - dt);
    if (h.shadowCd > 0) h.shadowCd = Math.max(0, h.shadowCd - dt);
    if (h.siphonTimer > 0) h.siphonTimer = Math.max(0, h.siphonTimer - dt);
    if (h.siphonCd > 0) h.siphonCd = Math.max(0, h.siphonCd - dt);
    if (h.stunTimer > 0) h.stunTimer = Math.max(0, h.stunTimer - dt);
    if (h.rootTimer > 0) h.rootTimer = Math.max(0, h.rootTimer - dt);
    // Lv.3 Passive「厚皮耐打」: out-of-combat regen after 5s
    if (h.lv >= 3 && (this.elapsed - (h.lastDamageTime || -99)) >= 5.0 && h.hp < h.maxHp) {
      h.hp = Math.min(h.maxHp, h.hp + h.maxHp * 0.015 * dt);
    }

    h.healing = false;
    for (const sp of HUNTER_SPAWNS) {
      const sc = tileCenter(sp.tx, sp.ty);
      if (dist(h.x, h.y, sc.x, sc.y) <= 1.9 * TILE_SIZE) {
        h.healing = true;
        break;
      }
    }
    if (h.healing) {
      h.healTickTimer = (h.healTickTimer || 0) + dt;
      while (h.healTickTimer >= 0.5) {
        h.healTickTimer -= 0.5;
        if (h.hp < h.maxHp) {
          const healAmt = Math.ceil(h.maxHp * 0.125);
          const actual = Math.min(h.maxHp - h.hp, healAmt);
          h.hp = Math.min(h.maxHp, h.hp + healAmt);
          if (actual > 0) {
            this.pushEvent('hunterHeal', { x: h.x, y: h.y, amt: Math.ceil(actual) });
          }
        }
      }
    } else {
      h.healTickTimer = 0;
    }

    // Hallway drops pickup
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const dr = this.drops[i];
      if (dist(h.x, h.y, dr.x, dr.y) <= 0.95 * TILE_SIZE) {
        this.drops.splice(i, 1);
        this.applyHunterDrop(dr);
      }
    }

    // Smash abandoned fixtures in unoccupied rooms, OR destroy buildings on contact after door is broken!
    for (const room of this.rooms) {
      if (room.ownerId === null) {
        for (const [key, b] of Object.entries(room.buildings)) {
          if (!b.abandoned) continue;
          const bc = tileCenter(b.tx, b.ty);
          if (dist(h.x, h.y, bc.x, bc.y) <= 1.15 * TILE_SIZE) {
            delete room.buildings[key];
            this.grantHunterXp(HUNTER_XP_RELIC_SMASH);
            this.pushEvent('relicSmash', { x: bc.x, y: bc.y, ax: h.x, ay: h.y, xp: HUNTER_XP_RELIC_SMASH });
            break;
          }
        }
      } else if (room.doorBroken) {
        for (const [key, b] of Object.entries(room.buildings)) {
          if (b.type === 'grave') continue;
          const bc = tileCenter(b.tx, b.ty);
          if (dist(h.x, h.y, bc.x, bc.y) <= 1.05 * TILE_SIZE) {
            delete room.buildings[key];
            this.grantHunterXp(HUNTER_XP_BUILDING_DESTROY);
            this.pushEvent('buildingDestroyed', {
              roomId: room.id,
              buildingType: b.type,
              x: bc.x,
              y: bc.y,
              ax: h.x,
              ay: h.y,
              xp: HUNTER_XP_BUILDING_DESTROY,
            });
            break;
          }
        }
      }
    }

    if (h.stunTimer > 0) return;

    const moveSpeed = h.speed * (h.frenzyTimer > 0 ? 1.18 : 1.0) * (h.shadowTimer > 0 ? 1.42 : 1.0);
    if (h.rootTimer <= 0) {
      if (h.isAI) {
        this.updateAiHunter(dt, moveSpeed);
      } else {
        if (h.inputDx !== 0 || h.inputDy !== 0) {
          this.moveEntity(h, h.inputDx, h.inputDy, moveSpeed, dt, 'hunter');
        } else if (h.moveTarget) {
          const d = dist(h.x, h.y, h.moveTarget.x, h.moveTarget.y);
          if (d < 10) {
            h.moveTarget = null;
          } else {
            this.moveEntity(h, h.moveTarget.x - h.x, h.moveTarget.y - h.y, moveSpeed, dt, 'hunter');
          }
        }
      }
    }

    // Combat check 1: Kill exposed sleeper
    for (const s of this.sleepers) {
      if (!s.alive) continue;
      let vulnerable = (s.state === 'walking');
      if (s.state === 'sleeping' && s.roomId !== null) {
        const room = this.getRoom(s.roomId);
        if (room && (room.doorBroken || !room.doorClosed)) vulnerable = true;
      }
      if (vulnerable && dist(h.x, h.y, s.x, s.y) <= 1.05 * TILE_SIZE) {
        this.killSleeper(s);
        if (this.phase === 'ended') return;
      }
    }

    // Combat check 2: Attack adjacent closed door
    if (h.atkCd <= 0) {
      let targetRoom = null;
      let bestDist = 1.48 * TILE_SIZE;
      for (const room of this.rooms) {
        if (!room.ownerId || !room.doorClosed || room.doorBroken) continue;
        const dc = tileCenter(room.door[0], room.door[1]);
        const d = dist(h.x, h.y, dc.x, dc.y);
        if (d <= bestDist) {
          bestDist = d;
          targetRoom = room;
        }
      }
      if (targetRoom) {
        const bList = Object.values(targetRoom.buildings);
        const hasFridge = bList.some(b => b.type === 'fridge');
        const hasSpikes = bList.some(b => b.type === 'spikes');
        let interval = (h.frenzyTimer > 0 ? 0.54 : 1.0) / (1 + h.buffs.amulet * 0.10);
        if (hasFridge) interval *= 1.25;
        h.atkCd = interval;

        h.hitCount = (h.hitCount || 0) + 1;
        let dmg = Math.floor(h.atk * (h.frenzyTimer > 0 ? 1.35 : 1.0) * (h.siphonTimer > 0 ? 1.25 : 1.0));
        let isCrit = false;
        // Lv.6 Passive「破甲重擊」: every 3rd hit deals 1.6x crit
        if (h.lv >= 6 && h.hitCount % 3 === 0) {
          dmg = Math.floor(dmg * 1.6);
          isCrit = true;
        }
        // Relic「雷暴核心」: every 4th hit deals 1.8x shock crit & suppresses room repair
        if ((h.buffs.thunder_core || 0) > 0 && h.hitCount % 4 === 0) {
          dmg = Math.floor(dmg * (1.55 + Math.min(0.6, h.buffs.thunder_core * 0.25)));
          targetRoom.repairBurstTimer = Math.max(0, targetRoom.repairBurstTimer - 1.5);
          isCrit = true;
        }
        // Relic「蝕鐵利爪」+ Lv.9 Passive「恐懼威壓」: % max-door-HP shred
        const pctShred = (h.buffs.corrode_claw || 0) * 0.012 + (h.lv >= 9 ? 0.015 : 0);
        if (pctShred > 0) {
          dmg += Math.floor(targetRoom.doorMaxHp * pctShred);
        }

        const dc = tileCenter(targetRoom.door[0], targetRoom.door[1]);
        h.facing = Math.atan2(dc.y - h.y, dc.x - h.x);

        const hasShield = bList.some(b => b.type === 'shield');
        if (hasShield && targetRoom.shieldCd <= 0 && targetRoom.shieldTimer <= 0 &&
            (targetRoom.doorHp - dmg) / targetRoom.doorMaxHp < 0.30) {
          targetRoom.shieldTimer = 3.0;
          targetRoom.shieldCd = 25.0;
          this.pushEvent('shieldTrigger', { roomId: targetRoom.id, tx: targetRoom.door[0], ty: targetRoom.door[1] });
        }

        if (targetRoom.shieldTimer <= 0) {
          targetRoom.doorHp = Math.max(0, targetRoom.doorHp - dmg);
          // Lifesteal:「吸血尖牙」+「嗜血汲取」+ Lv.12「夢魘降臨」
          let healAmt = 0;
          if ((h.buffs.vamp_fang || 0) > 0) healAmt += Math.floor(h.maxHp * 0.015 * h.buffs.vamp_fang);
          if (h.siphonTimer > 0) healAmt += Math.floor(dmg * 0.45);
          if (h.lv >= 12) healAmt += Math.floor(h.maxHp * 0.02);
          if (healAmt > 0) h.hp = Math.min(h.maxHp, h.hp + healAmt);
        }

        if (hasSpikes) {
          const spikeDmg = Math.max(10, Math.floor(h.maxHp * 0.01));
          this.pushEvent('spikesHit', { roomId: targetRoom.id, dmg: spikeDmg, x: h.x, y: h.y });
          if (this.damageHunter(spikeDmg, targetRoom.ownerId, 'spikes')) return;
        }

        this.grantHunterXp(HUNTER_XP_DOOR_HIT);
        this.pushEvent('doorHit', {
          roomId: targetRoom.id,
          dmg: targetRoom.shieldTimer > 0 ? 0 : dmg,
          tx: targetRoom.door[0],
          ty: targetRoom.door[1],
          ax: h.x,
          ay: h.y,
          isCrit,
          isMinion: false,
        });

        if (targetRoom.doorHp <= 0) {
          targetRoom.doorBroken = true;
          targetRoom.doorClosed = false;
          this.pushEvent('doorBreak', {
            roomId: targetRoom.id,
            roomName: targetRoom.name,
            tx: targetRoom.door[0],
            ty: targetRoom.door[1],
          });
        }
      }
    }
  }

  killSleeper(s) {
    s.alive = false;
    s.state = 'dead';
    this.hunter.kills++;
    this.hunter.hp = Math.min(this.hunter.maxHp, this.hunter.hp + Math.floor(this.hunter.maxHp * 0.30));

    let bonusBuildingXp = 0;
    let destroyedCount = 0;
    if (s.roomId !== null) {
      const room = this.getRoom(s.roomId);
      if (room) {
        const nonGrave = Object.values(room.buildings).filter(b => b.type !== 'grave');
        destroyedCount = nonGrave.length;
        bonusBuildingXp = destroyedCount * HUNTER_XP_BUILDING_DESTROY;
        room.buildings = {};
      }
    }
    this.grantHunterXp(HUNTER_XP_KILL + bonusBuildingXp);

    // Original mechanic: Surviving sleepers receive "節哀順變" condolence gold bonus!
    const condolence = 30 + Math.floor(this.elapsed * 0.5);
    for (const other of this.sleepers) {
      if (other.alive) other.gold += condolence;
    }

    // Original mechanic: Fallen sleeper rises as 倀鬼 minion after 3.5s!
    this.pendingMinions.push({ name: s.name, x: s.x, y: s.y, timer: 3.5 });

    this.pushEvent('sleeperKilled', {
      sleeperId: s.id,
      name: s.name,
      x: s.x,
      y: s.y,
      destroyedCount,
      condolence,
      xpGained: HUNTER_XP_KILL + bonusBuildingXp,
    });

    const remaining = this.sleepers.filter(x => x.alive).length;
    const humanSleepers = this.sleepers.filter(x => !x.isAI);
    const allHumanSleepersDead = this.mode === 'online' && humanSleepers.length > 0 && humanSleepers.every(x => !x.alive);

    if (allHumanSleepersDead) {
      this.phase = 'ended';
      this.winner = 'hunter';
      this.winReason = humanSleepers.length === 1
        ? `躺平者玩家 ${s.name} 已陣亡，獵夢者 ${this.hunter.name} 直接獲勝！`
        : `所有躺平者玩家皆已陣亡，獵夢者 ${this.hunter.name} 直接獲勝！`;
      this.pushEvent('hunterWin', { name: this.hunter.name });
    } else if (remaining === 0) {
      this.phase = 'ended';
      this.winner = 'hunter';
      this.winReason = `${this.hunter.name} 獵殺了所有 6 名躺平者！`;
      this.pushEvent('hunterWin', { name: this.hunter.name });
    }
  }

  // ---- AI Sleeper (human-equivalent pacing & rules) ----
  updateAiSleeperWalking(s, dt) {
    if (s.aiStartDelay > 0) {
      s.aiStartDelay = Math.max(0, s.aiStartDelay - dt);
      return;
    }
    let targetRoom = this.getRoom(s.aiTargetRoomId);
    if (!targetRoom || targetRoom.ownerId !== null || targetRoom.doorBroken) {
      let best = null, bestD = Infinity;
      for (const r of this.rooms) {
        if (r.ownerId !== null || r.doorBroken) continue;
        const bc = tileCenter(r.bed[0], r.bed[1]);
        const d = dist(s.x, s.y, bc.x, bc.y);
        if (d < bestD) { bestD = d; best = r; }
      }
      targetRoom = best;
      s.aiTargetRoomId = best ? best.id : null;
      s.aiPath = [];
    }
    if (!targetRoom) return;

    const curTx = Math.floor(s.x / TILE_SIZE);
    const curTy = Math.floor(s.y / TILE_SIZE);
    if (s.aiPath.length === 0) {
      s.aiPath = this.findPath(curTx, curTy, targetRoom.bed[0], targetRoom.bed[1], 'sleeper', s.id);
    }
    if (s.aiPath.length > 0) {
      const next = s.aiPath[0];
      const nc = tileCenter(next.tx, next.ty);
      if (dist(s.x, s.y, nc.x, nc.y) < 10) {
        s.aiPath.shift();
      } else {
        this.moveEntity(s, nc.x - s.x, nc.y - s.y, s.speed, dt, 'sleeper');
      }
    } else {
      const bc = tileCenter(targetRoom.bed[0], targetRoom.bed[1]);
      this.moveEntity(s, bc.x - s.x, bc.y - s.y, s.speed, dt, 'sleeper');
    }
  }

  updateAiSleeperEconomy(s, dt) {
    s.aiThinkCd -= dt;
    if (s.aiThinkCd > 0) return;
    // Human-like decision cadence (strictly 1 action per cycle, routed through handleCommand)
    const baseCd = this.aiDifficulty === 'hard' ? 1.45 : 2.15;
    s.aiThinkCd = baseCd + Math.random() * (this.aiDifficulty === 'hard' ? 0.75 : 1.05);

    const room = this.getRoom(s.roomId);
    if (!room || room.doorBroken) return;

    const dc = tileCenter(room.door[0], room.door[1]);
    const doorRatio = room.doorHp / Math.max(1, room.doorMaxHp);
    // Only react to Hunter when actually close/visible outside door or actively damaging door
    const hunterVisible = !this.hunter.locked && (
      dist(this.hunter.x, this.hunter.y, dc.x, dc.y) < 3.5 * TILE_SIZE || doorRatio < 0.92
    );

    // Normal-difficulty bots occasionally hesitate / save resources like real players
    if (this.aiDifficulty !== 'hard' && !hunterVisible && Math.random() < 0.22) {
      return;
    }

    // Strictly 1 command per think cycle via the exact same handleCommand gate as human players
    if (doorRatio < 0.55 && s.repairCd <= 0) {
      if (this.handleCommand(s.id, { type: 'repairDoor' }).ok) return;
    }
    if (hunterVisible && doorRatio < 0.48) {
      if (this.handleCommand(s.id, { type: 'upgradeDoor' }).ok) return;
    }

    const buildings = Object.values(room.buildings);
    const turrets = buildings.filter(b => b.type === 'turret');
    const consoles = buildings.filter(b => b.type === 'console');
    const repairs = buildings.filter(b => b.type === 'repair');
    const mines = buildings.filter(b => b.type === 'mine');

    const findEmptyTile = (preferNearDoor = false) => {
      const candidates = [];
      for (let y = room.y; y < room.y + room.h; y++) {
        for (let x = room.x; x < room.x + room.w; x++) {
          if (x === room.bed[0] && y === room.bed[1]) continue;
          if (!room.buildings[`${x},${y}`]) {
            const d = Math.hypot(x - room.door[0], y - room.door[1]);
            candidates.push({ tx: x, ty: y, d });
          }
        }
      }
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => preferNearDoor ? a.d - b.d : b.d - a.d);
      return candidates[0];
    };

    const desiredTurrets = hunterVisible ? (this.aiDifficulty === 'hard' ? 4 : 3) : (room.bedLv >= 4 ? 3 : 2);
    if (turrets.length < desiredTurrets) {
      const tile = findEmptyTile(true);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'turret' }).ok) return;
    }

    if (hunterVisible && turrets.length > 0) {
      turrets.sort((a, b) => a.lv - b.lv);
      if (this.handleCommand(s.id, { type: 'upgradeBuilding', tx: turrets[0].tx, ty: turrets[0].ty }).ok) return;
    }

    const nextBed = BED_LEVELS[room.bedLv + 1];
    if (nextBed) {
      if (room.doorLv < nextBed.reqDoor) {
        if (this.handleCommand(s.id, { type: 'upgradeDoor' }).ok) return;
      } else {
        if (this.handleCommand(s.id, { type: 'upgradeBed' }).ok) return;
      }
    }

    const maxConsoles = this.aiDifficulty === 'hard' ? 2 : 1;
    if (room.bedLv >= 4 && consoles.length < maxConsoles) {
      const tile = findEmptyTile(false);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'console' }).ok) return;
    }
    if (consoles.length > 0 && s.gold >= 500) {
      consoles.sort((a, b) => a.lv - b.lv);
      if (consoles[0].lv < 3 && this.handleCommand(s.id, { type: 'upgradeBuilding', tx: consoles[0].tx, ty: consoles[0].ty }).ok) return;
    }
    const maxRepairs = this.aiDifficulty === 'hard' ? 2 : 1;
    if (repairs.length < maxRepairs && s.power >= 64) {
      const tile = findEmptyTile(false);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'repair' }).ok) return;
    }
    if (mines.length < 1 && s.power >= 128) {
      const tile = findEmptyTile(false);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'mine' }).ok) return;
    }
    if (s.power >= 128) {
      const priorityGadgets = ['spikes', 'fridge', 'shield', 'watchtower', 'accelerator', 'talisman', 'coil', 'trap', 'guillotine', 'atm'];
      for (const gId of priorityGadgets) {
        if (!buildings.some(b => b.type === gId) && s.power >= (GADGET_DEFS[gId].costPower || 0)) {
          const tile = findEmptyTile(false);
          if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: gId }).ok) return;
          break;
        }
      }
    }
    if (turrets.length > 0) {
      turrets.sort((a, b) => a.lv - b.lv);
      this.handleCommand(s.id, { type: 'upgradeBuilding', tx: turrets[0].tx, ty: turrets[0].ty });
    }
  }

  // ---- AI Hunter (human-equivalent perception, pacing & command restrictions) ----
  updateAiHunter(dt, moveSpeed) {
    const h = this.hunter;
    h.aiThinkCd -= dt;
    if (!h.aiRoomCooldowns) h.aiRoomCooldowns = {};
    for (const rid of Object.keys(h.aiRoomCooldowns)) {
      h.aiRoomCooldowns[rid] -= dt;
      if (h.aiRoomCooldowns[rid] <= 0) delete h.aiRoomCooldowns[rid];
    }

    if (h.hp / h.maxHp < 0.28) {
      if (h.aiMode !== 'heal' && h.aiTargetRoomId !== null) {
        h.aiRoomCooldowns[h.aiTargetRoomId] = 22;
      }
      h.aiMode = 'heal';
    } else if (h.aiMode === 'heal' && h.hp / h.maxHp >= 0.88) {
      h.aiMode = 'hunt';
      h.aiTargetRoomId = null;
      h.aiDoorTimer = 0;
      h.aiPath = [];
    }

    const curTx = Math.floor(h.x / TILE_SIZE);
    const curTy = Math.floor(h.y / TILE_SIZE);

    if (h.aiMode === 'heal') {
      let bestSp = HUNTER_SPAWNS[0], bestD = Infinity;
      for (const sp of HUNTER_SPAWNS) {
        const sc = tileCenter(sp.tx, sp.ty);
        const d = dist(h.x, h.y, sc.x, sc.y);
        if (d < bestD) { bestD = d; bestSp = sp; }
      }
      if (h.aiThinkCd <= 0 || h.aiPath.length === 0) {
        h.aiThinkCd = 1.0;
        h.aiPath = this.findPath(curTx, curTy, bestSp.tx, bestSp.ty, 'hunter');
      }
      this.followPath(h, moveSpeed, dt, 'hunter');
      return;
    }

    // Grab visible nearby hallway equipment drop within realistic viewport range (4.8 tiles)
    let nearDrop = null, nearDropD = 4.8 * TILE_SIZE;
    for (const dr of this.drops) {
      const d = dist(h.x, h.y, dr.x, dr.y);
      if (d < nearDropD) { nearDropD = d; nearDrop = dr; }
    }
    if (nearDrop) {
      if (h.aiThinkCd <= 0 || h.aiPath.length === 0) {
        h.aiThinkCd = 0.8;
        h.aiPath = this.findPath(curTx, curTy, nearDrop.tx, nearDrop.ty, 'hunter');
      }
      this.followPath(h, moveSpeed, dt, 'hunter');
      return;
    }

    // Chase exposed sleepers (walking in hallway or broken door)
    let exposedTarget = null, bestExpD = Infinity;
    for (const s of this.sleepers) {
      if (!s.alive) continue;
      let exposed = (s.state === 'walking');
      if (s.state === 'sleeping' && s.roomId !== null) {
        const r = this.getRoom(s.roomId);
        if (r && (r.doorBroken || !r.doorClosed)) exposed = true;
      }
      if (exposed) {
        const d = dist(h.x, h.y, s.x, s.y);
        if (d < bestExpD) { bestExpD = d; exposedTarget = s; }
      }
    }

    if (exposedTarget) {
      const gx = Math.floor(exposedTarget.x / TILE_SIZE);
      const gy = Math.floor(exposedTarget.y / TILE_SIZE);
      if (h.aiThinkCd <= 0 || h.aiPath.length === 0) {
        h.aiThinkCd = 0.7;
        h.aiPath = this.findPath(curTx, curTy, gx, gy, 'hunter');
      }
      this.followPath(h, moveSpeed, dt, 'hunter');
      return;
    }

    // Early game (Lv <= 2): smash nearby visible abandoned relics in empty rooms (5.2 tiles)
    if (h.lv <= 2) {
      let bestRelic = null, bestRD = 5.2 * TILE_SIZE;
      for (const room of this.rooms) {
        if (room.ownerId !== null) continue;
        for (const b of Object.values(room.buildings)) {
          if (!b.abandoned) continue;
          const bc = tileCenter(b.tx, b.ty);
          const d = dist(h.x, h.y, bc.x, bc.y);
          if (d < bestRD) { bestRD = d; bestRelic = b; }
        }
      }
      if (bestRelic) {
        if (h.aiThinkCd <= 0 || h.aiPath.length === 0) {
          h.aiThinkCd = 0.85;
          h.aiPath = this.findPath(curTx, curTy, bestRelic.tx, bestRelic.ty, 'hunter');
        }
        this.followPath(h, moveSpeed, dt, 'hunter');
        return;
      }
    }

    // Target selection using ONLY externally visible room info (distance, door level, door HP bar — no X-ray turret DPS cheating!)
    let targetRoom = this.getRoom(h.aiTargetRoomId);
    h.aiDoorTimer += dt;

    const targetInvalid = !targetRoom || !targetRoom.ownerId || !this.getSleeper(targetRoom.ownerId)?.alive || targetRoom.doorBroken;
    const stalledOnStrongDoor = targetRoom && h.aiDoorTimer > 11.0 && (targetRoom.doorHp / Math.max(1, targetRoom.doorMaxHp)) > 0.65;
    const maxEngageExceeded = h.aiDoorTimer > 18;

    if (targetInvalid || stalledOnStrongDoor || maxEngageExceeded) {
      if (targetRoom && !targetInvalid && (stalledOnStrongDoor || maxEngageExceeded)) {
        h.aiRoomCooldowns[targetRoom.id] = 20;
      }
      const occupied = this.rooms.filter(r => r.ownerId && this.getSleeper(r.ownerId)?.alive && !r.doorBroken);
      if (occupied.length > 0) {
        const scoreRoom = (r) => {
          const dc = tileCenter(r.door[0], r.door[1]);
          const travel = dist(h.x, h.y, dc.x, dc.y);
          const hpRatio = r.doorHp / Math.max(1, r.doorMaxHp);
          const toughness = r.doorLv * 90 + hpRatio * 220;
          const finishBonus = hpRatio < 0.42 ? -360 : 0;
          const cdPenalty = (h.aiRoomCooldowns[r.id] || 0) * 90;
          const jitter = (Math.random() - 0.5) * 180;
          return travel * 0.65 + toughness + cdPenalty + finishBonus + jitter;
        };
        occupied.sort((a, b) => scoreRoom(a) - scoreRoom(b));
        targetRoom = occupied[0];
        h.aiTargetRoomId = targetRoom.id;
        h.aiDoorStartHp = targetRoom.doorHp;
        h.aiDoorTimer = 0;
        h.aiPath = [];
      }
    }

    if (!targetRoom) return;
    const outside = isDoorOutsideTile(targetRoom);
    const outCenter = tileCenter(outside.tx, outside.ty);
    const distToDoor = dist(h.x, h.y, outCenter.x, outCenter.y);

    if (distToDoor > 18) {
      if (h.aiThinkCd <= 0 || h.aiPath.length === 0) {
        h.aiThinkCd = 0.9;
        h.aiPath = this.findPath(curTx, curTy, outside.tx, outside.ty, 'hunter');
      }
      this.followPath(h, moveSpeed, dt, 'hunter');
    } else if (h.aiThinkCd <= 0) {
      // Human-paced skill casting through the exact same handleCommand pipeline
      h.aiThinkCd = 1.15 + Math.random() * 0.65;
      if (h.siphonCd <= 0 && h.hp / h.maxHp < 0.62) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'blood_siphon' });
      } else if (h.frenzyCd <= 0 && targetRoom.doorHp > h.atk * 2.5) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'frenzy' });
      } else if (h.shockCd <= 0 && h.hp / h.maxHp < 0.78) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'shock' });
      } else if (h.shadowCd <= 0 && (h.rootTimer > 0 || h.hp / h.maxHp < 0.45)) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'shadow_step' });
      }
    }
  }
  followPath(ent, speed, dt, entityType) {
    if (ent.aiPath.length > 0) {
      const next = ent.aiPath[0];
      const nc = tileCenter(next.tx, next.ty);
      if (dist(ent.x, ent.y, nc.x, nc.y) < 12) {
        ent.aiPath.shift();
      } else {
        this.moveEntity(ent, nc.x - ent.x, nc.y - ent.y, speed, dt, entityType);
      }
    }
  }

  getSnapshot() {
    return {
      elapsed: Math.round(this.elapsed * 10) / 10,
      prepTimer: Math.max(0, Math.round(this.prepTimer * 10) / 10),
      phase: this.phase,
      winner: this.winner,
      winReason: this.winReason,
      sleepers: this.sleepers.map(s => ({
        id: s.id,
        name: s.name,
        isAI: s.isAI,
        alive: s.alive,
        state: s.state,
        roomId: s.roomId,
        x: Math.round(s.x),
        y: Math.round(s.y),
        facing: Math.round(s.facing * 100) / 100,
        gold: Math.floor(s.gold),
        power: Math.floor(s.power),
        repairCd: Math.round(s.repairCd * 10) / 10,
      })),
      hunter: {
        id: this.hunter.id,
        name: this.hunter.name,
        isAI: this.hunter.isAI,
        spawnIdx: this.hunter.spawnIdx,
        alive: this.hunter.alive,
        locked: this.hunter.locked,
        x: Math.round(this.hunter.x),
        y: Math.round(this.hunter.y),
        facing: Math.round(this.hunter.facing * 100) / 100,
        lv: this.hunter.lv,
        xp: Math.floor(this.hunter.xp),
        xpNext: this.hunter.xpNext,
        hp: Math.ceil(this.hunter.hp),
        maxHp: this.hunter.maxHp,
        atk: this.hunter.atk,
        buffs: { ...this.hunter.buffs },
        frenzyTimer: Math.round(this.hunter.frenzyTimer * 10) / 10,
        frenzyCd: Math.round(this.hunter.frenzyCd * 10) / 10,
        shockCd: Math.round(this.hunter.shockCd * 10) / 10,
        shadowTimer: Math.round(this.hunter.shadowTimer * 10) / 10,
        shadowCd: Math.round(this.hunter.shadowCd * 10) / 10,
        siphonTimer: Math.round(this.hunter.siphonTimer * 10) / 10,
        siphonCd: Math.round(this.hunter.siphonCd * 10) / 10,
        stunTimer: Math.round(this.hunter.stunTimer * 10) / 10,
        rootTimer: Math.round(this.hunter.rootTimer * 10) / 10,
        healing: this.hunter.healing,
        kills: this.hunter.kills,
      },
      minions: this.minions.map(m => ({
        id: m.id,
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
      rooms: this.rooms.map(r => ({
        id: r.id,
        ownerId: r.ownerId,
        hasGrave: r.hasGrave,
        doorClosed: r.doorClosed,
        doorBroken: r.doorBroken,
        doorLv: r.doorLv,
        doorHp: Math.ceil(r.doorHp),
        doorMaxHp: r.doorMaxHp,
        bedLv: r.bedLv,
        shieldTimer: Math.round(r.shieldTimer * 10) / 10,
        mysteryCd: Math.round(r.mysteryCd * 10) / 10,
        overdriveTimer: Math.round(r.overdriveTimer * 10) / 10,
        repairBurstTimer: Math.round(r.repairBurstTimer * 10) / 10,
        buildings: Object.values(r.buildings).map(b => ({
          id: b.id,
          type: b.type,
          lv: b.lv,
          tx: b.tx,
          ty: b.ty,
          angle: Math.round(b.angle * 100) / 100,
          stunTimer: Math.round(b.stunTimer * 10) / 10,
          abandoned: !!b.abandoned,
        })),
      })),
      drops: this.drops.map(d => ({
        id: d.id,
        type: d.type,
        tx: d.tx,
        ty: d.ty,
        x: Math.round(d.x),
        y: Math.round(d.y),
        ttl: Math.ceil(d.ttl),
      })),
      projectiles: this.projectiles.map(p => ({
        id: p.id,
        x: Math.round(p.x),
        y: Math.round(p.y),
        lv: p.lv,
      })),
      events: this.events.slice(-16),
    };
  }
}
