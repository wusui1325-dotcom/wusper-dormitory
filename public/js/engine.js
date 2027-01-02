import {
  TILE_SIZE, MAP_COLS, MAP_ROWS, WORLD_W, WORLD_H,
  PREP_SECONDS, SLEEPER_COUNT,
  T_HALL, T_WALL, T_ROOM, T_DOOR, T_BED, T_HEAL,
  ROOM_DEFS, HUNTER_SPAWNS, SLEEPER_SPAWNS, DROP_SPAWN_TILES, AI_NAMES,
  BED_LEVELS, DOOR_LEVELS, TURRET_LEVELS, TURRET_BRANCHES, TURRET_BRANCH_UNLOCK_LV, getTurretEffectiveStats, CONSOLE_LEVELS, MINE_LEVELS, REPAIR_LEVELS,
  GADGET_DEFS, HUNTER_DROP_DEFS, HUNTER_LEVELS, MINION_LEVELS, MINION_XP_DOOR_HIT, MINION_XP_DOOR_BREAK,
  HUNTER_XP_DOOR_HIT, HUNTER_XP_KILL, HUNTER_XP_BUILDING_DESTROY, HUNTER_XP_RELIC_SMASH,
  HUNTER_DROP_INTERVAL, HUNTER_DROP_TTL, HUNTER_DROP_MAX,
  MYSTERY_BOX_COST, MYSTERY_BOX_CD,
  SKILL_REPAIR_CD, SKILL_FRENZY_CD, SKILL_FRENZY_DUR, SKILL_SHOCK_CD, SKILL_SHOCK_DUR,
  SKILL_SHADOW_CD, SKILL_SHADOW_DUR, SKILL_SIPHON_CD, SKILL_SIPHON_DUR,
  SKILL_CLONE_CD, SKILL_CLONE_DUR,
  getHunterLevelSpec, getMinionLevelSpec, getTurretCumulativeCost,
  GAME_MODES, normalizeGameMode, DUO_ROOM_ID, getRoomDefsForMode, getRoomBedCoords,
  CHAOS_ROULETTE_INTERVAL, CHAOS_BOUNTY_INTERVAL, CHAOS_LURE_COST_GOLD, CHAOS_LURE_CD,
  CHAOS_SIPHON_COST_POWER, CHAOS_SIPHON_CD,
  TRAITOR_FEED_CD, TRAITOR_BLACKOUT_CD, TRAITOR_AWAKEN_TIME, TRAITOR_ACCUSE_CD,
  INFECTION_DAWN_SECONDS, INFECTION_FLARE_COST_GOLD, INFECTION_FLARE_CD,
  RAID_SUPPLY_COST_GOLD, RAID_SUPPLY_CD, RAID_HORN_COST_POWER, RAID_HORN_CD,
  SWAP_INTERVAL, SWAP_ANCHOR_COST_GOLD, SWAP_ANCHOR_CD, SWAP_FORCE_COST_POWER, SWAP_FORCE_CD,
  ECLIPSE_MAX_WAVES, ECLIPSE_REST_SECONDS, ECLIPSE_DROP_COST_GOLD, ECLIPSE_DROP_CD,
  ECLIPSE_OVERLOAD_COST_POWER, ECLIPSE_OVERLOAD_CD,
  GOLD_RUSH_TARGET, GOLD_RUSH_BOOST_COST_GOLD, GOLD_RUSH_BOOST_CD,
  GOLD_RUSH_FREEZE_COST_POWER, GOLD_RUSH_FREEZE_CD,
  FORTRESS_FORTIFY_COST_GOLD, FORTRESS_FORTIFY_CD, FORTRESS_ASSAULT_CD,
  createMapGrid, isDoorOutsideTile, isTileInRoom, getRoomInteriorTiles,
} from './constants.js?v=20270102-1';

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(x1, y1, x2, y2) { return Math.hypot(x2 - x1, y2 - y1); }
function tileCenter(tx, ty) { return { x: (tx + 0.5) * TILE_SIZE, y: (ty + 0.5) * TILE_SIZE }; }

export class GameEngine {
  constructor(config = {}) {
    this.gameMode = normalizeGameMode(config.gameMode);
    this.modeConfig = GAME_MODES[this.gameMode];
    this.roomDefs = getRoomDefsForMode(this.gameMode);
    this.grid = createMapGrid(this.gameMode);
    this.mode = config.mode || 'training';
    this.aiDifficulty = config.aiDifficulty || this.modeConfig.defaultAiDiff || 'normal';
    this.elapsed = 0;
    this.prepTimer = this.modeConfig.prepSeconds || PREP_SECONDS;
    this.phase = 'prep';
    this.winner = null;
    this.winReason = '';
    this.events = [];
    this.eventSeq = 0;
    this.nextBldId = 1;
    this.nextProjId = 1;
    this.nextDropId = 1;
    this.nextMinionId = 1;
    this._bfsVisited = new Uint8Array(MAP_COLS * MAP_ROWS);
    this._bfsParent = new Int16Array(MAP_COLS * MAP_ROWS);
    this._bfsQueue = new Int16Array(MAP_COLS * MAP_ROWS);
    this._doorByTile = new Map();
    this._pingCdByPlayer = {};

    this.rooms = this.roomDefs.map(def => {
      const bedCoords = getRoomBedCoords(def);
      return {
        id: def.id,
        name: def.name,
        isDuo: !!def.isDuo,
        x: def.x, y: def.y, w: def.w, h: def.h,
        rects: def.rects ? def.rects.map(rc => [...rc]) : [[def.x, def.y, def.w, def.h]],
        innerWalls: def.innerWalls ? def.innerWalls.map(w => [...w]) : [],
        door: [...def.door],
        bed: [...bedCoords[0]],
        beds: bedCoords.map((coord, idx) => ({
          idx,
          tx: coord[0],
          ty: coord[1],
          ownerId: null,
          bedLv: 1,
        })),
        facing: def.facing,
        ownerId: null,
        everOccupied: false,
        sharedGold: 0,
        sharedPower: 0,
        roomEcoTimer: 0,
        hasGrave: false,
        doorClosed: false,
        doorBroken: false,
        doorRebuildCd: 0,
        doorLv: 1,
        doorHp: DOOR_LEVELS[1].hp,
        doorMaxHp: DOOR_LEVELS[1].hp,
        bedLv: 1,
        ownerDead: false,
        shieldTimer: 0,
        shieldCd: 0,
        trapCd: 0,
        guillotineCd: 0,
        coilCd: 0,
        bellCd: 0,
        smithCd: 18,
        mysteryCd: 0,
        mysteryDudStreak: 0,
        overdriveTimer: 0,
        repairBurstTimer: 0,
        buildings: {},
        _ver: 1,
        _bCache: null,
      };
    });

    this._roomById = new Map();
    for (const r of this.rooms) {
      this._roomById.set(r.id, r);
      this._doorByTile.set(r.door[1] * MAP_COLS + r.door[0], r);
    }

    // Original mechanic 1: 2 random rooms have a Lucky Shrine/Grave (+20% gold output!)
    const roomOrder = this.rooms.map(r => r.id).sort(() => Math.random() - 0.5);
    for (let i = 0; i < 2; i++) {
      const r = this.rooms[roomOrder[i]];
      r.hasGrave = true;
      // Place grave on the interior tile farthest from both bed and door
      const interior = getRoomInteriorTiles(r).filter(t => !r.beds.some(b => b.tx === t.tx && b.ty === t.ty));
      interior.sort((a, b) => {
        const da = Math.hypot(a.tx - r.bed[0], a.ty - r.bed[1]) + Math.hypot(a.tx - r.door[0], a.ty - r.door[1]) * 0.5;
        const db = Math.hypot(b.tx - r.bed[0], b.ty - r.bed[1]) + Math.hypot(b.tx - r.door[0], b.ty - r.door[1]) * 0.5;
        return db - da;
      });
      const gx = interior[0].tx;
      const gy = interior[0].ty;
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
        for (const { tx: x, ty: y } of getRoomInteriorTiles(r)) {
          if (r.beds.some(b => b.tx === x && b.ty === y)) continue;
          if (!r.buildings[`${x},${y}`]) candidates.push({ tx: x, ty: y });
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
    let humanHunters = humans.filter(p => p.role === 'hunter');
    let humanSleepers = humans.filter(p => p.role === 'sleeper');
    let preferredTraitorId = null;
    if (this.gameMode === 'traitor' && humanHunters.length > 0) {
      // In Traitor mode, selecting Hunter/Traitor role makes that human the secret Traitor sleeper
      preferredTraitorId = humanHunters[0].id;
      humanSleepers = [...humanSleepers, ...humanHunters];
      humanHunters = [];
    }

    const usedNames = new Set(humans.map(h => h.name));
    const pool = AI_NAMES.filter(n => !usedNames.has(n));
    const pickAiName = (idx) => pool[idx % pool.length] || `宿友 ${idx + 1}`;

    const totalSleepers = this.modeConfig.sleeperCount || SLEEPER_COUNT;
    this.sleepers = [];
    for (let i = 0; i < totalSleepers; i++) {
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
        bedIdx: null,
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
        invulnTimer: 0,
        reviveCount: 0,
        dmgMult: 1.0,
        inputDx: 0,
        inputDy: 0,
        moveTarget: null,
        aiTargetRoomId: null,
        aiPath: [],
        aiDifficulty: null,
        isDuoRoommate: false,
        aiStartDelay: 0.7 + Math.random() * 1.1,
        aiThinkCd: 1.5 + Math.random() * 1.2,
      });
    }

    this._sleeperById = new Map();
    for (const s of this.sleepers) this._sleeperById.set(s.id, s);

    const hunterCount = this.modeConfig.hunterCount || 1;
    const baseSpawnIdx = typeof config.hunterSpawnIdx === 'number'
      ? config.hunterSpawnIdx % HUNTER_SPAWNS.length
      : Math.floor(Math.random() * HUNTER_SPAWNS.length);
    const spawnIndices = [];
    if (Array.isArray(config.hunterSpawnIndices) && config.hunterSpawnIndices.length >= hunterCount) {
      for (let i = 0; i < hunterCount; i++) {
        spawnIndices.push(config.hunterSpawnIndices[i] % HUNTER_SPAWNS.length);
      }
    } else {
      spawnIndices.push(baseSpawnIdx);
      for (let i = 1; i < hunterCount; i++) {
        const candidates = [0, 1, 2, 3].filter(idx => !spawnIndices.includes(idx));
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        spawnIndices.push(pick !== undefined ? pick : ((baseSpawnIdx + i * 2) % HUNTER_SPAWNS.length));
      }
    }

    const lv1 = HUNTER_LEVELS[1];
    const makeHunter = (idx, humanH) => {
      const sIdx = spawnIndices[idx] % HUNTER_SPAWNS.length;
      const hSpawn = HUNTER_SPAWNS[sIdx];
      const hPos = tileCenter(hSpawn.tx, hSpawn.ty);
      // In Duo Hunter mode training, the AI partner hunter is automatically 'hard'
      let hAiDiff = null;
      if (!humanH) {
        if (this.gameMode === 'duo_hunter' && (humanHunters.length > 0 || idx > 0)) {
          hAiDiff = this.modeConfig.partnerHunterAiDiff || 'hard';
        }
      }
      const defaultName = hunterCount > 1 ? (idx === 0 ? '獵夢者·甲' : '獵夢者·乙') : '獵夢者';
      return {
        id: humanH ? humanH.id : (idx === 0 ? 'ai_hunter' : `ai_hunter_${idx}`),
        name: humanH ? humanH.name : defaultName,
        isAI: !humanH,
        aiDifficulty: hAiDiff,
        spawnIdx: sIdx,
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
        cloneCd: 0,
        stunTimer: 0,
        rootTimer: 0,
        slowTimer: 0,
        frostTimer: 0,
        noHealTimer: 0,
        healing: false,
        healTickTimer: 0,
        kills: 0,
        inputDx: 0,
        inputDy: 0,
        moveTarget: null,
        aiMode: 'hunt',
        aiTargetRoomId: null,
        aiPath: [],
        aiThinkCd: 0.4 + idx * 0.25,
        aiDoorTimer: 0,
        aiDoorStartHp: 0,
        aiRoomCooldowns: {},
      };
    };

    this.hunters = [];
    for (let i = 0; i < hunterCount; i++) {
      const h = makeHunter(i, humanHunters[i] || null);
      if (this.gameMode === 'blitz_box') {
        h.lv = 3;
        const lv3 = getHunterLevelSpec(3);
        h.xpNext = lv3.xpNext;
        h.maxHp = lv3.maxHp;
        h.hp = lv3.maxHp;
        h.atk = lv3.atk;
        h.speed = lv3.speed;
      } else if (this.gameMode === 'bounty_boss') {
        h.name = '宿管泰坦·魔神';
        h.lv = 6;
        const lv6 = getHunterLevelSpec(6);
        h.xpNext = lv6.xpNext * 3;
        h.maxHp = Math.round(lv6.maxHp * 4.0);
        h.hp = h.maxHp;
        h.atk = Math.round(lv6.atk * 1.15);
        h.speed = Math.round(lv6.speed * 0.94);
      } else if (this.gameMode === 'blood_eclipse') {
        h.name = '永夜先鋒';
        h.lv = 2;
        const lv2 = getHunterLevelSpec(2);
        h.xpNext = lv2.xpNext;
        h.maxHp = Math.round(lv2.maxHp * 1.15);
        h.hp = h.maxHp;
        h.atk = lv2.atk;
        h.speed = lv2.speed;
      } else if (this.gameMode === 'iron_fortress') {
        h.lv = 2;
        const lv2 = getHunterLevelSpec(2);
        h.xpNext = lv2.xpNext;
        h.maxHp = Math.round(lv2.maxHp * 1.1);
        h.hp = h.maxHp;
        h.atk = Math.round(lv2.atk * 1.05);
        h.speed = Math.round(lv2.speed * 1.06);
      }
      this.hunters.push(h);
    }
    this.hunter = this.hunters[0];

    this.projectiles = [];
    this.drops = [];       // [{ id, type, tx, ty, x, y, ttl }]
    this.minions = [];     // Fallen sleeper 倀鬼 assistants
    this.clones = [];
    this.nextCloneId = 1;
    this.pendingMinions = []; // [{ name, x, y, timer }]
    this.dropTimer = 14;
    this.ecoAccum = 0;

    // Room assignment & Duo / Iron Fortress instant spawn on C1 Twin Suite beds
    const allRoomIds = this.roomDefs.map(r => r.id);
    if (this.gameMode === 'duo' || this.gameMode === 'iron_fortress') {
      const isFortress = this.gameMode === 'iron_fortress';
      const duoRoom = this.getRoom(DUO_ROOM_ID);
      const nonDuoIds = allRoomIds.filter(id => id !== DUO_ROOM_ID).sort(() => Math.random() - 0.5);
      const humanList = this.sleepers.filter(s => !s.isAI);
      const aiList = this.sleepers.filter(s => s.isAI);

      // Pair up the 2 Suite residents (2 humans in online, or 1 human + 1 hard AI roommate in training)
      const duoResidents = [];
      for (const h of humanList) {
        if (duoResidents.length < 2) duoResidents.push(h);
      }
      for (const a of aiList) {
        if (duoResidents.length < 2) {
          a.isDuoRoommate = true;
          a.aiDifficulty = this.modeConfig.roommateAiDiff || 'hard';
          duoResidents.push(a);
        }
      }

      // Place both residents directly onto the 2 beds in C1 Suite at match start
      if (duoRoom && duoRoom.beds.length >= 2) {
        const startBedLv = isFortress ? 3 : 1;
        const startDoorLv = isFortress ? 3 : 1;
        duoResidents.forEach((s, idx) => {
          const bed = duoRoom.beds[idx];
          const bc = tileCenter(bed.tx, bed.ty);
          bed.ownerId = s.id;
          bed.bedLv = startBedLv;
          s.state = 'sleeping';
          s.roomId = duoRoom.id;
          s.bedIdx = bed.idx;
          s.x = bc.x;
          s.y = bc.y;
          s.inputDx = 0;
          s.inputDy = 0;
          s.moveTarget = null;
          s.ecoTimer = 0.85;
          s.aiTargetRoomId = duoRoom.id;
        });
        duoRoom.everOccupied = true;
        duoRoom.doorClosed = true;
        duoRoom.doorLv = startDoorLv;
        duoRoom.doorMaxHp = DOOR_LEVELS[startDoorLv].hp;
        duoRoom.doorHp = duoRoom.doorMaxHp;
        duoRoom.sharedGold = isFortress ? 120 : duoResidents.length * 30;
        duoRoom.sharedPower = isFortress ? 30 : 0;
        for (const b of Object.values(duoRoom.buildings)) {
          if (b.abandoned) b.abandoned = false;
        }
        this.syncDuoWallet(duoRoom);
        this.syncRoomMeta(duoRoom);
      }

      // Remaining AI sleepers walk to other non-duo rooms
      const duoIds = new Set(duoResidents.map(s => s.id));
      let nonDuoIdx = 0;
      for (const s of aiList) {
        if (duoIds.has(s.id)) continue;
        s.aiTargetRoomId = nonDuoIds[nonDuoIdx++ % nonDuoIds.length];
      }
    } else {
      const shuffledRoomIds = allRoomIds.sort(() => Math.random() - 0.5);
      let rIdx = 0;
      for (const s of this.sleepers) {
        if (s.isAI) {
          s.aiTargetRoomId = shuffledRoomIds[rIdx++ % shuffledRoomIds.length];
        }
      }
    }

    // Initialize special mode states
    this.modeState = null;
    if (this.gameMode === 'traitor') {
      const humanPool = this.sleepers.filter(s => !s.isAI);
      let tId = preferredTraitorId;
      if (!tId) {
        if (humanPool.length >= 2) {
          tId = humanPool[Math.floor(Math.random() * humanPool.length)].id;
        } else if (humanPool.length === 1) {
          // Solo training as sleeper: pick an AI sleeper as the Traitor
          const aiPool = this.sleepers.filter(s => s.isAI);
          tId = aiPool.length > 0 ? aiPool[Math.floor(Math.random() * aiPool.length)].id : this.sleepers[0].id;
        } else {
          tId = this.sleepers[Math.floor(Math.random() * this.sleepers.length)].id;
        }
      }
      this.modeState = {
        kind: 'traitor',
        traitorId: tId,
        exposed: false,
        awakened: false,
        blackoutTimer: 0,
        feedCd: 0,
        blackoutCd: 0,
        awakenUnlockAt: TRAITOR_AWAKEN_TIME,
        lureRoomId: null,
        lureTimer: 0,
        votes: {},
        accuseCdByPlayer: {},
        aiActionCd: 14,
      };
    } else if (this.gameMode === 'chaos_royale') {
      this.modeState = {
        kind: 'chaos_royale',
        bountyRoomId: null,
        bountyTimer: 16,
        rouletteTimer: CHAOS_ROULETTE_INTERVAL,
        activeEvent: null,
        lureRoomId: null,
        lureTimer: 0,
        lureByName: '',
        lureCdByPlayer: {},
        siphonCdByPlayer: {},
        aiChaosCd: 12,
      };
    } else if (this.gameMode === 'blitz_box') {
      this.modeState = {
        kind: 'blitz_box',
        econMult: this.modeConfig.econMult || 3.0,
        mysteryBoxCost: this.modeConfig.mysteryBoxCost ?? MYSTERY_BOX_COST,
      };
    } else if (this.gameMode === 'infection') {
      this.modeState = {
        kind: 'infection',
        dawnRemain: INFECTION_DAWN_SECONDS,
        infectedCount: this.hunters.length,
        surgeTimer: 0,
        flareCdByPlayer: {},
      };
    } else if (this.gameMode === 'bounty_boss') {
      this.modeState = {
        kind: 'bounty_boss',
        bossPhase: 1,
        hornTimer: 0,
        dmgByPlayer: {},
        supplyCdByPlayer: {},
        hornCdByPlayer: {},
        aiCoopCd: 15,
      };
    } else if (this.gameMode === 'swap_curse') {
      this.modeState = {
        kind: 'swap_curse',
        swapRemain: SWAP_INTERVAL,
        swapCount: 0,
        anchoredIds: {},
        anchorCdByPlayer: {},
        forceCdByPlayer: {},
        aiSwapCd: 16,
      };
    } else if (this.gameMode === 'blood_eclipse') {
      this.modeState = {
        kind: 'blood_eclipse',
        wave: 1,
        maxWaves: ECLIPSE_MAX_WAVES,
        waveRestTimer: 0,
        overloadTimer: 0,
        dropCdByPlayer: {},
        overloadCdByPlayer: {},
        aiCoopCd: 14,
      };
    } else if (this.gameMode === 'gold_rush') {
      const wealthByPlayer = {};
      for (const s of this.sleepers) wealthByPlayer[s.id] = 0;
      this.modeState = {
        kind: 'gold_rush',
        targetWealth: GOLD_RUSH_TARGET,
        wealthByPlayer,
        boostTimerByPlayer: {},
        freezeTimerByPlayer: {},
        boostCdByPlayer: {},
        freezeCdByPlayer: {},
        richestRoomId: null,
        aiGoldCd: 12,
      };
    } else if (this.gameMode === 'iron_fortress') {
      this.modeState = {
        kind: 'iron_fortress',
        fortifyCdByPlayer: {},
        assaultCdByPlayer: {},
        assaultTimer: 0,
        aiActCd: 14,
      };
    }
  }

  pushEvent(type, payload = {}) {
    this.eventSeq++;
    this.events.push({ seq: this.eventSeq, type, ...payload });
    if (this.events.length > 48) this.events.shift();
  }

  getSleeper(id) { return this._sleeperById ? (this._sleeperById.get(id) || null) : (this.sleepers.find(s => s.id === id) || null); }
  getRoom(id) { return this._roomById ? (this._roomById.get(id) || null) : (this.rooms.find(r => r.id === id) || null); }

  markRoomDirty(room, rebuildCache = false) {
    if (!room) return;
    room._ver = (room._ver || 0) + 1;
    if (rebuildCache) room._bCache = null;
  }

  getRoomBuildingCache(room) {
    if (room._bCache) return room._bCache;
    const list = Object.values(room.buildings);
    const turrets = [];
    let hasAtm = false, hasTrap = false, hasGuillotine = false, hasWatchtower = false;
    let hasAccelerator = false, hasBattery = false, hasSmith = false, hasFridge = false;
    let hasSpikes = false, hasShield = false;
    let coilBld = null, bellBld = null;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      switch (b.type) {
        case 'turret': turrets.push(b); break;
        case 'atm': hasAtm = true; break;
        case 'trap': hasTrap = true; break;
        case 'guillotine': hasGuillotine = true; break;
        case 'watchtower': hasWatchtower = true; break;
        case 'accelerator': hasAccelerator = true; break;
        case 'battery': hasBattery = true; break;
        case 'turret_smith': hasSmith = true; break;
        case 'fridge': hasFridge = true; break;
        case 'spikes': hasSpikes = true; break;
        case 'shield': hasShield = true; break;
        case 'coil': coilBld = b; break;
        case 'cursed_bell': bellBld = b; break;
      }
    }
    const cache = {
      list, turrets,
      hasAtm, hasTrap, hasGuillotine, hasWatchtower,
      hasAccelerator, hasBattery, hasSmith, hasFridge,
      hasSpikes, hasShield, coilBld, bellBld,
    };
    room._bCache = cache;
    return cache;
  }

  isBedTile(room, tx, ty) {
    return room.beds.some(b => b.tx === tx && b.ty === ty);
  }

  getSleeperBed(room, sleeperId) {
    if (!room || !sleeperId) return null;
    return room.beds.find(b => b.ownerId === sleeperId) || null;
  }

  getRoomLivingOwners(room) {
    if (!room) return [];
    const list = [];
    for (const b of room.beds) {
      if (!b.ownerId) continue;
      const o = this.getSleeper(b.ownerId);
      if (o && o.alive) list.push(o);
    }
    return list;
  }

  roomHasLivingOwner(room) {
    return this.getRoomLivingOwners(room).length > 0;
  }

  getRoomPrimaryOwner(room) {
    const owners = this.getRoomLivingOwners(room);
    return owners.length > 0 ? owners[0] : null;
  }

  roomHasFreeBed(room) {
    if (!room) return false;
    return room.beds.some(b => !b.ownerId || !this.getSleeper(b.ownerId)?.alive);
  }

  getRoomFreeBed(room, fromX = null, fromY = null) {
    if (!room) return null;
    const free = room.beds.filter(b => !b.ownerId || !this.getSleeper(b.ownerId)?.alive);
    if (free.length === 0) return null;
    if (fromX === null || fromY === null || free.length === 1) return free[0];
    free.sort((a, b) => {
      const ca = tileCenter(a.tx, a.ty);
      const cb = tileCenter(b.tx, b.ty);
      return dist(fromX, fromY, ca.x, ca.y) - dist(fromX, fromY, cb.x, cb.y);
    });
    return free[0];
  }

  getRoomMaxBedLv(room) {
    if (!room || !room.beds || room.beds.length === 0) return room ? room.bedLv : 1;
    let mx = 1;
    for (const b of room.beds) {
      if (b.bedLv > mx) mx = b.bedLv;
    }
    return mx;
  }

  syncRoomMeta(room) {
    if (!room) return;
    const living = this.getRoomLivingOwners(room);
    room.ownerId = living.length > 0 ? living[0].id : null;
    room.ownerDead = !!(room.everOccupied && living.length === 0);
    room.bedLv = this.getRoomMaxBedLv(room);
    this.markRoomDirty(room);
  }

  syncDuoWallet(room) {
    if (!room || !room.isDuo) return;
    room.sharedGold = Math.max(0, room.sharedGold);
    room.sharedPower = Math.max(0, room.sharedPower);
    for (const o of this.getRoomLivingOwners(room)) {
      o.gold = room.sharedGold;
      o.power = room.sharedPower;
    }
  }

  addResources(s, dGold = 0, dPower = 0) {
    if (!s) return;
    const room = s.roomId !== null ? this.getRoom(s.roomId) : null;
    if (room && room.isDuo && s.state === 'sleeping') {
      room.sharedGold = Math.max(0, room.sharedGold + dGold);
      room.sharedPower = Math.max(0, room.sharedPower + dPower);
      this.syncDuoWallet(room);
    } else {
      s.gold = Math.max(0, s.gold + dGold);
      s.power = Math.max(0, s.power + dPower);
    }
    if (this.modeState?.kind === 'gold_rush' && (dGold > 0 || dPower > 0) && this.phase !== 'ended') {
      const gain = Math.max(0, dGold) + Math.max(0, dPower) * 4;
      this.modeState.wealthByPlayer[s.id] = (this.modeState.wealthByPlayer[s.id] || 0) + gain;
      if (this.modeState.wealthByPlayer[s.id] >= this.modeState.targetWealth) {
        this.phase = 'ended';
        this.winner = 'sleepers';
        this.winReason = `${s.name} 率先累積 ${this.modeState.targetWealth} 財富分，贏得黃金爭奪戰！`;
        this.pushEvent('goldRushWin', { sleeperId: s.id, name: s.name, wealth: Math.floor(this.modeState.wealthByPlayer[s.id]) });
      }
    }
  }

  spendResources(s, cGold = 0, cPower = 0) {
    if (!s) return false;
    const room = s.roomId !== null ? this.getRoom(s.roomId) : null;
    if (room && room.isDuo && s.state === 'sleeping') {
      if (room.sharedGold < cGold || room.sharedPower < cPower) return false;
      room.sharedGold -= cGold;
      room.sharedPower -= cPower;
      this.syncDuoWallet(room);
      return true;
    }
    if (s.gold < cGold || s.power < cPower) return false;
    s.gold -= cGold;
    s.power -= cPower;
    return true;
  }

  getHunter(id) {
    return this.hunters.find(h => h.id === id) || null;
  }

  getLivingHunters() {
    return this.hunters.filter(h => h.alive);
  }

  getNearestLivingHunter(x, y, requireUnlocked = false) {
    let best = null;
    let bestD = Infinity;
    for (const h of this.hunters) {
      if (!h.alive) continue;
      if (requireUnlocked && h.locked) continue;
      const d = dist(x, y, h.x, h.y);
      if (d < bestD) { bestD = d; best = h; }
    }
    return best ? { hunter: best, d: bestD } : null;
  }

  getHunterEffectiveMaxHp(h = this.hunter) {
    const base = getHunterLevelSpec(h.lv).maxHp;
    return Math.floor(base * (1 + h.buffs.armor * 0.15));
  }

  getHunterEffectiveAtk(h = this.hunter) {
    const base = getHunterLevelSpec(h.lv).atk;
    return Math.floor(base * (1 + h.buffs.axe * 0.10));
  }

  getHunterEffectiveSpeed(h = this.hunter) {
    const base = getHunterLevelSpec(h.lv).speed;
    return Math.round(base * (1 + h.buffs.boots * 0.08));
  }

  getHunterSkillCdMult(h = this.hunter) {
    const base = 1 - Math.min(0.40, (h.buffs.blink_charm || 0) * 0.10);
    if (this.gameMode === 'blitz_box') return base * 0.65;
    if (this.gameMode === 'iron_fortress') return base * 0.75;
    return base;
  }

  isSleeperInsideOrExitingRoom(sleeperId, room) {
    if (!sleeperId || !room) return false;
    const s = this.getSleeper(sleeperId);
    if (!s || !s.alive || s.state !== 'walking') return false;
    const stx = Math.floor(s.x / TILE_SIZE);
    const sty = Math.floor(s.y / TILE_SIZE);
    // Inside the room interior
    if (isTileInRoom(room, stx, sty)) {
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
      const room = this._doorByTile.get(ty * MAP_COLS + tx);
      if (!room) return true;
      if (room.doorBroken || !room.doorClosed) return true;
      // Allow a walking sleeper who was already inside (or in the doorway) when the door closed to exit freely
      if (entityType === 'sleeper' && this.isSleeperInsideOrExitingRoom(sleeperId, room)) {
        return true;
      }
      // In Duo Suite, allow a walking sleeper to enter through the closed door while the 2nd bed is still free
      if (entityType === 'sleeper' && room.isDuo && this.roomHasFreeBed(room)) {
        return true;
      }
      return false;
    }
    return true;
  }

  findPath(startTx, startTy, goalTx, goalTy, entityType, sleeperId = null) {
    if (startTx === goalTx && startTy === goalTy) return [];
    if (startTx < 0 || startTx >= MAP_COLS || startTy < 0 || startTy >= MAP_ROWS) return [];
    if (goalTx < 0 || goalTx >= MAP_COLS || goalTy < 0 || goalTy >= MAP_ROWS) return [];
    const visited = this._bfsVisited;
    const parent = this._bfsParent;
    const q = this._bfsQueue;
    visited.fill(0);
    parent.fill(-1);
    const startIdx = startTy * MAP_COLS + startTx;
    visited[startIdx] = 1;
    let head = 0;
    let tail = 0;
    q[tail++] = startIdx;

    let found = -1;
    while (head < tail) {
      const cur = q[head++];
      const cx = cur % MAP_COLS;
      const cy = (cur / MAP_COLS) | 0;
      if (cx === goalTx && cy === goalTy) { found = cur; break; }
      for (let d = 0; d < 4; d++) {
        const nx = cx + (d === 0 ? 1 : d === 1 ? -1 : 0);
        const ny = cy + (d === 2 ? 1 : d === 3 ? -1 : 0);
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
          q[tail++] = nIdx;
        }
      }
      if (found !== -1) break;
    }
    if (found === -1) return [];
    const path = [];
    let cur = found;
    let steps = 0;
    const maxSteps = MAP_COLS * MAP_ROWS;
    while (cur !== -1 && cur !== startIdx && steps++ < maxSteps) {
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
    const invT = 1 / TILE_SIZE;
    const eid = ent.id;

    const canStand = (px, py) => (
      this.isTileWalkableFor(Math.floor((px - r) * invT), Math.floor((py - r) * invT), entityType, eid) &&
      this.isTileWalkableFor(Math.floor((px + r) * invT), Math.floor((py - r) * invT), entityType, eid) &&
      this.isTileWalkableFor(Math.floor((px - r) * invT), Math.floor((py + r) * invT), entityType, eid) &&
      this.isTileWalkableFor(Math.floor((px + r) * invT), Math.floor((py + r) * invT), entityType, eid)
    );

    if (canStand(ent.x + stepX, ent.y)) ent.x += stepX;
    if (canStand(ent.x, ent.y + stepY)) ent.y += stepY;
    ent.x = clamp(ent.x, TILE_SIZE, WORLD_W - TILE_SIZE);
    ent.y = clamp(ent.y, TILE_SIZE, WORLD_H - TILE_SIZE);
  }

  handleCommand(playerId, cmd) {
    if (this.phase === 'ended') return { ok: false, reason: '對局已結束' };
    if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') return { ok: false, reason: '無效指令' };

    if (cmd.type === 'teamPing') {
      return this.castTeamPing(playerId, cmd.kind, cmd.x, cmd.y);
    }

    const cmdHunter = this.getHunter(playerId);
    if (cmdHunter) {
      if (cmd.type === 'move') {
        cmdHunter.inputDx = clamp(Number(cmd.dx) || 0, -1, 1);
        cmdHunter.inputDy = clamp(Number(cmd.dy) || 0, -1, 1);
        if (cmdHunter.inputDx !== 0 || cmdHunter.inputDy !== 0) {
          cmdHunter.moveTarget = null;
        }
        return { ok: true };
      }
      if (cmd.type === 'moveTo') {
        cmdHunter.moveTarget = { x: clamp(Number(cmd.x) || 0, 0, WORLD_W), y: clamp(Number(cmd.y) || 0, 0, WORLD_H) };
        return { ok: true };
      }
      if (cmd.type === 'hunterSkill') {
        return this.castHunterSkill(cmd.skill, cmdHunter);
      }
      if (cmd.type === 'reviveMinion') {
        return this.reviveMinion(cmd.minionId, cmdHunter);
      }
      if (cmd.type === 'fortressAssault') {
        return this.castFortressAssault(cmdHunter);
      }
      return { ok: false };
    }

    const s = this.getSleeper(playerId);
    if (!s) return { ok: false };

    // Dead human sleeper controls their active 倀鬼 minion!
    if (!s.alive) {
      const myMinion = this.minions.find(m => m.sleeperId === playerId);
      if (!myMinion) return { ok: false, reason: '倀鬼重生中...' };
      if (cmd.type === 'move') {
        myMinion.inputDx = clamp(Number(cmd.dx) || 0, -1, 1);
        myMinion.inputDy = clamp(Number(cmd.dy) || 0, -1, 1);
        if (myMinion.inputDx !== 0 || myMinion.inputDy !== 0) myMinion.moveTarget = null;
        return { ok: true };
      }
      if (cmd.type === 'moveTo') {
        myMinion.moveTarget = { x: clamp(Number(cmd.x) || 0, 0, WORLD_W), y: clamp(Number(cmd.y) || 0, 0, WORLD_H) };
        return { ok: true };
      }
      return { ok: false };
    }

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

    // Alive sleepers can sell buildings left inside dead sleepers' rooms at any time!
    if (cmd.type === 'sellDeadBuilding') {
      return this.sellDeadBuilding(s, Number(cmd.roomId), Math.floor(Number(cmd.tx)), Math.floor(Number(cmd.ty)));
    }
    // Special mode active abilities (usable while walking or sleeping)
    if (cmd.type === 'traitorFeed') return this.castTraitorFeed(s, cmd.targetRoomId);
    if (cmd.type === 'traitorBlackout') return this.castTraitorBlackout(s);
    if (cmd.type === 'traitorAwaken') return this.castTraitorAwaken(s);
    if (cmd.type === 'traitorAccuse') return this.castTraitorAccuse(s, cmd.targetId);
    if (cmd.type === 'chaosLure') return this.castChaosLure(s, cmd.targetRoomId);
    if (cmd.type === 'chaosSiphon') return this.castChaosSiphon(s, cmd.targetRoomId);
    if (cmd.type === 'infectionFlare') return this.castInfectionFlare(s);
    if (cmd.type === 'raidSupply') return this.castRaidSupply(s);
    if (cmd.type === 'raidHorn') return this.castRaidHorn(s);
    if (cmd.type === 'swapAnchor') return this.castSwapAnchor(s);
    if (cmd.type === 'swapForce') return this.castSwapForce(s);
    if (cmd.type === 'eclipseDrop') return this.castEclipseDrop(s);
    if (cmd.type === 'eclipseOverload') return this.castEclipseOverload(s);
    if (cmd.type === 'goldRushBoost') return this.castGoldRushBoost(s);
    if (cmd.type === 'goldRushFreeze') return this.castGoldRushFreeze(s);
    if (cmd.type === 'fortressFortify') return this.castFortressFortify(s);

    if (s.state !== 'sleeping' || s.roomId === null) {
      return { ok: false, reason: '請先進入宿舍上床關門' };
    }
    const room = this.getRoom(s.roomId);
    if (!room) return { ok: false };

    if (cmd.type === 'upgradeBed') return this.upgradeBed(s, room);
    if (cmd.type === 'upgradeDoor') return this.upgradeDoor(s, room);
    if (cmd.type === 'repairDoor') return this.activateDoorRepair(s, room);
    if (cmd.type === 'build') return this.buildAt(s, room, Math.floor(Number(cmd.tx)), Math.floor(Number(cmd.ty)), cmd.bType);
    if (cmd.type === 'upgradeBuilding') return this.upgradeBuilding(s, room, Math.floor(Number(cmd.tx)), Math.floor(Number(cmd.ty)));
    if (cmd.type === 'setTurretBranch') return this.setTurretBranch(s, room, Math.floor(Number(cmd.tx)), Math.floor(Number(cmd.ty)), cmd.branch);
    if (cmd.type === 'sellBuilding') return this.sellBuilding(s, room, Math.floor(Number(cmd.tx)), Math.floor(Number(cmd.ty)));
    if (cmd.type === 'rollMysteryBox') return this.rollMysteryBox(s, room);

    return { ok: false };
  }

  castTeamPing(playerId, kind, x, y) {
    if ((this._pingCdByPlayer[playerId] || 0) > 0) {
      return { ok: false, reason: '信號冷卻中' };
    }
    const h = this.getHunter(playerId);
    const s = h ? null : this.getSleeper(playerId);
    const actor = h || s;
    if (!actor) return { ok: false };
    const allowed = { help: '需要支援', focus: '集火目標', door: '房門告急', attack: '集合進攻' };
    const label = allowed[kind] || '需要支援';
    const px = Number.isFinite(Number(x)) ? clamp(Number(x), 0, WORLD_W) : actor.x;
    const py = Number.isFinite(Number(y)) ? clamp(Number(y), 0, WORLD_H) : actor.y;
    this._pingCdByPlayer[playerId] = 4.0;
    this.pushEvent('teamPing', {
      senderId: playerId,
      senderName: actor.name,
      role: h ? 'hunter' : 'sleeper',
      kind: allowed[kind] ? kind : 'help',
      label,
      x: Math.round(px),
      y: Math.round(py),
    });
    return { ok: true };
  }

  upgradeBed(s, room) {
    const bed = this.getSleeperBed(room, s.id) || room.beds[0];
    const next = BED_LEVELS[bed.bedLv + 1];
    if (!next) return { ok: false, reason: '床鋪已達最高等級' };
    if (room.doorLv < next.reqDoor) {
      return { ok: false, reason: `需要房門達到 Lv.${next.reqDoor}` };
    }
    if (!this.spendResources(s, next.costGold, next.costPower)) {
      return { ok: false, reason: '資源不足' };
    }
    bed.bedLv++;
    this.syncRoomMeta(room);
    this.pushEvent('upgrade', { roomId: room.id, what: 'bed', lv: bed.bedLv, tx: bed.tx, ty: bed.ty });
    return { ok: true };
  }

  upgradeDoor(s, room) {
    if (room.doorBroken) {
      if ((room.doorRebuildCd || 0) > 0) {
        return { ok: false, reason: `房門重建冷卻中（剩餘 ${Math.ceil(room.doorRebuildCd)} 秒）` };
      }
      const lv1 = DOOR_LEVELS[1];
      room.doorBroken = false;
      room.doorClosed = true;
      room.doorLv = 1;
      room.doorMaxHp = lv1.hp;
      room.doorHp = lv1.hp;
      room.doorRebuildCd = 0;
      this.markRoomDirty(room);
      this.pushEvent('upgrade', { roomId: room.id, what: 'door', lv: 1, tx: room.door[0], ty: room.door[1], rebuilt: true });
      return { ok: true };
    }
    const next = DOOR_LEVELS[room.doorLv + 1];
    if (!next) return { ok: false, reason: '房門已達最高等級' };
    if (!this.spendResources(s, next.costGold, next.costPower)) {
      return { ok: false, reason: '資源不足' };
    }
    room.doorLv++;
    room.doorMaxHp = next.hp;
    room.doorHp = next.hp;
    this.markRoomDirty(room);
    this.pushEvent('upgrade', { roomId: room.id, what: 'door', lv: room.doorLv, tx: room.door[0], ty: room.door[1] });
    return { ok: true };
  }

  activateDoorRepair(s, room) {
    if (room.doorBroken) return { ok: false, reason: '房門已被摧毀' };
    if (this.modeState?.kind === 'traitor' && this.modeState.blackoutTimer > 0 && s.id !== this.modeState.traitorId) {
      return { ok: false, reason: '斷電期間無法使用緊急維修' };
    }
    if ((room.repairJamTimer || 0) > 0) {
      return { ok: false, reason: `電力遭干擾，維修暫停（${Math.ceil(room.repairJamTimer)}s）` };
    }
    if (s.repairCd > 0) return { ok: false, reason: '維修冷卻中' };
    const bCache = this.getRoomBuildingCache(room);
    s.repairCd = bCache.hasBattery ? Math.round(SKILL_REPAIR_CD * 0.75) : SKILL_REPAIR_CD;
    room.repairBurstTimer = 4.0;
    this.markRoomDirty(room);
    this.pushEvent('repairSkill', { roomId: room.id, tx: room.door[0], ty: room.door[1] });
    return { ok: true };
  }

  buildAt(s, room, tx, ty, bType) {
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || typeof bType !== 'string') {
      return { ok: false, reason: '無效座標或建築類型' };
    }
    if (!isTileInRoom(room, tx, ty)) {
      return { ok: false, reason: '只能在自己宿舍地板上建造' };
    }
    if (this.isBedTile(room, tx, ty)) return { ok: false, reason: '該格為床鋪' };
    const key = `${tx},${ty}`;
    if (room.buildings[key]) return { ok: false, reason: '該格已有設施' };

    let costGold = 0, costPower = 0;
    const bList = this.getRoomBuildingCache(room).list;
    if (bType === 'turret') {
      costGold = TURRET_LEVELS[1].costGold;
      costPower = TURRET_LEVELS[1].costPower;
    } else if (bType === 'console') {
      if (this.getRoomMaxBedLv(room) < CONSOLE_LEVELS[1].reqBed) {
        return { ok: false, reason: `需要床鋪 Lv.${CONSOLE_LEVELS[1].reqBed}` };
      }
      costGold = CONSOLE_LEVELS[1].costGold;
    } else if (bType === 'repair') {
      const count = bList.filter(b => b.type === 'repair').length;
      if (count >= 4) return { ok: false, reason: '維修台最多建造 4 座' };
      costPower = REPAIR_LEVELS[1].costPower;
    } else if (bType === 'mine') {
      costPower = MINE_LEVELS[1].costPower;
    } else if (GADGET_DEFS[bType]) {
      const g = GADGET_DEFS[bType];
      const count = bList.filter(b => b.type === bType).length;
      if (count >= g.maxPerRoom) return { ok: false, reason: `${g.name}每房限建 1 座` };
      costGold = g.costGold;
      costPower = g.costPower;
    } else {
      return { ok: false, reason: '未知建築類型' };
    }

    if (!this.spendResources(s, costGold, costPower)) {
      return { ok: false, reason: '資源不足' };
    }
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
    this.markRoomDirty(room, true);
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
    if (next.reqBed && this.getRoomMaxBedLv(room) < next.reqBed) {
      return { ok: false, reason: `需要床鋪 Lv.${next.reqBed}` };
    }
    if (!this.spendResources(s, next.costGold || 0, next.costPower || 0)) {
      return { ok: false, reason: '資源不足' };
    }
    b.lv++;
    this.markRoomDirty(room);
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
    this.addResources(s, refundGold, refundPower);
    delete room.buildings[key];
    this.markRoomDirty(room, true);
    this.pushEvent('sell', { roomId: room.id, tx, ty });
    return { ok: true };
  }

  setTurretBranch(s, room, tx, ty, branch) {
    const key = `${tx},${ty}`;
    const b = room.buildings[key];
    if (!b || b.type !== 'turret') return { ok: false, reason: '該格不是炮台' };
    const reqLv = this.gameMode === 'iron_fortress' ? 2 : TURRET_BRANCH_UNLOCK_LV;
    if (b.lv < reqLv) return { ok: false, reason: `炮台需先升至 Lv.${reqLv} 才可選擇分支` };
    if (b.branch) return { ok: false, reason: '該炮台已選定專精分支' };
    const br = TURRET_BRANCHES[branch];
    if (!br) return { ok: false, reason: '未知炮台分支' };
    if (!this.spendResources(s, br.costGold || 0, br.costPower || 0)) {
      return { ok: false, reason: '資源不足' };
    }
    b.branch = branch;
    this.markRoomDirty(room);
    this.pushEvent('upgrade', { roomId: room.id, what: 'turret_branch', branch, lv: b.lv, tx, ty });
    return { ok: true };
  }

  sellDeadBuilding(s, roomId, tx, ty) {
    const room = this.getRoom(roomId);
    if (!room) return { ok: false, reason: '找不到目標房間' };
    const isDeadRoom = !this.roomHasLivingOwner(room) && (room.ownerDead || room.everOccupied);
    if (!isDeadRoom) return { ok: false, reason: '該房間主人仍然存活' };
    const key = `${tx},${ty}`;
    const b = room.buildings[key];
    if (!b) return { ok: false, reason: '該設施已被拆除或摧毀' };
    if (b.type === 'grave') return { ok: false, reason: '聚財古碑無法出售' };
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
    this.addResources(s, refundGold, refundPower);
    delete room.buildings[key];
    this.markRoomDirty(room, true);
    const bc = tileCenter(tx, ty);
    this.pushEvent('deadLootSold', {
      roomId: room.id,
      sleeperId: s.id,
      sellerName: s.name,
      refundGold,
      refundPower,
      x: bc.x,
      y: bc.y,
    });
    return { ok: true };
  }

  findNearestWalkablePos(px, py, entityType = 'sleeper', sleeperId = null) {
    const startTx = clamp(Math.floor(px / TILE_SIZE), 1, MAP_COLS - 2);
    const startTy = clamp(Math.floor(py / TILE_SIZE), 1, MAP_ROWS - 2);
    for (let rad = 0; rad <= 4; rad++) {
      let best = null;
      let bestD = Infinity;
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
          const tx = startTx + dx;
          const ty = startTy + dy;
          if (!this.isTileWalkableFor(tx, ty, entityType, sleeperId)) continue;
          // Prefer hallway/interior tiles rather than closed doorway tiles
          if (this.grid[ty][tx] === T_DOOR) continue;
          const c = tileCenter(tx, ty);
          const d = dist(px, py, c.x, c.y);
          if (d < bestD) { bestD = d; best = c; }
        }
      }
      if (best) return best;
    }
    return tileCenter(startTx, startTy);
  }

  reviveMinion(minionId, h = this.hunter) {
    if (!h || !h.alive || h.locked) return { ok: false, reason: '目前無法執行復活' };
    const idx = this.minions.findIndex(m => m.id === minionId);
    if (idx === -1) return { ok: false, reason: '找不到該倀鬼' };
    const m = this.minions[idx];
    if (dist(h.x, h.y, m.x, m.y) > 2.6 * TILE_SIZE) {
      return { ok: false, reason: '距離過遠，請靠近倀鬼再復活' };
    }
    const s = this.getSleeper(m.sleeperId);
    if (!s) return { ok: false, reason: '找不到對應宿友' };

    this.minions.splice(idx, 1);
    this.pendingMinions = this.pendingMinions.filter(pm => pm.sleeperId !== s.id);

    if (s.roomId !== null) {
      const oldRoom = this.getRoom(s.roomId);
      if (oldRoom) {
        for (const b of oldRoom.beds) {
          if (b.ownerId === s.id) b.ownerId = null;
        }
        this.syncRoomMeta(oldRoom);
      }
    }

    const safePos = this.findNearestWalkablePos(m.x, m.y, 'sleeper', s.id);
    s.alive = true;
    s.state = 'walking';
    s.roomId = null;
    s.bedIdx = null;
    s.x = safePos.x;
    s.y = safePos.y;
    s.facing = m.facing || 0;
    s.invulnTimer = 10.0;
    s.reviveCount = (s.reviveCount || 0) + 1;
    s.dmgMult = Math.pow(0.5, s.reviveCount);
    s.gold = Math.max(24, Math.floor(s.gold * 0.5));
    s.inputDx = 0;
    s.inputDy = 0;
    s.moveTarget = null;
    s.aiStartDelay = 0;
    s.aiThinkCd = 0;
    s.aiTargetRoomId = null;
    s.aiPath = [];
    s.aiStuckTimer = 0;
    s.aiLastX = safePos.x;
    s.aiLastY = safePos.y;

    this.pushEvent('minionRevived', {
      sleeperId: s.id,
      name: s.name,
      x: s.x,
      y: s.y,
      reviveCount: s.reviveCount,
      dmgPct: Math.round(s.dmgMult * 100),
    });
    return { ok: true };
  }

  // Expanded Mystery Box (百寶盒 / 神秘魔盒) — 28 wild & quirky outcomes!
  rollMysteryBox(s, room) {
    const box = Object.values(room.buildings).find(b => b.type === 'mystery_box');
    if (!box) return { ok: false, reason: '房內沒有神秘魔盒' };
    if (room.mysteryCd > 0) return { ok: false, reason: `魔盒冷卻中（${Math.ceil(room.mysteryCd)}s）` };
    const boxCost = this.modeConfig.mysteryBoxCost ?? MYSTERY_BOX_COST;
    const boxCd = MYSTERY_BOX_CD * (this.modeConfig.mysteryBoxCdMult ?? 1.0);
    if (!this.spendResources(s, boxCost, 0)) {
      return { ok: false, reason: `需要 ${boxCost} 金開啟魔盒` };
    }
    room.mysteryCd = boxCd;

    const myBed = this.getSleeperBed(room, s.id) || room.beds[0];
    const bc = tileCenter(box.tx, box.ty);
    const findEmpty = () => {
      const empty = [];
      for (const { tx: x, ty: y } of getRoomInteriorTiles(room)) {
        if (this.isBedTile(room, x, y)) continue;
        if (!room.buildings[`${x},${y}`]) empty.push({ tx: x, ty: y });
      }
      return empty;
    };
    const livingHunters = this.getLivingHunters().filter(h => !h.locked);

    let roll = Math.floor(Math.random() * 32);
    // Pity guarantee: prevent 3 duds/minor negative events in a row
    if ((room.mysteryDudStreak || 0) >= 2 && (roll === 8 || roll === 9 || roll === 17 || roll === 25)) {
      const highTier = [0, 1, 2, 3, 24, 27, 28, 29, 30, 31];
      roll = highTier[Math.floor(Math.random() * highTier.length)];
    }
    if (roll === 8 || roll === 9 || roll === 17) {
      room.mysteryDudStreak = (room.mysteryDudStreak || 0) + 1;
    } else {
      room.mysteryDudStreak = 0;
    }
    let msg = '';

    if (roll === 0) {
      const empty = findEmpty();
      if (empty.length > 0) {
        const spot = empty[Math.floor(Math.random() * empty.length)];
        const rewards = [
          { type: 'mine', lv: 1, label: '免費銅礦機' },
          { type: 'repair', lv: 1, label: '免費維修台' },
          { type: 'console', lv: 1, label: '免費遊戲機' },
          { type: 'turret', lv: Math.min(4, Math.max(2, room.bedLv - 1)), label: '空投進階炮台' },
        ];
        const pick = rewards[Math.floor(Math.random() * rewards.length)];
        room.buildings[`${spot.tx},${spot.ty}`] = {
          id: this.nextBldId++, type: pick.type, lv: pick.lv,
          tx: spot.tx, ty: spot.ty, angle: 0, fireCd: 0, stunTimer: 0,
        };
        msg = `空投奇蹟：房間冒出一座「${pick.label}」！`;
      } else {
        const bonus = Math.max(90, BED_LEVELS[room.bedLv].gps * 12);
        this.addResources(s, bonus, 0);
        msg = `房間已滿，空投折現 +${bonus} 金！`;
      }
    } else if (roll === 1) {
      const bonus = Math.max(80, BED_LEVELS[room.bedLv].gps * (14 + Math.floor(Math.random() * 12)));
      this.addResources(s, bonus, 0);
      msg = `頭獎彩券：橫財暴擊 +${bonus} 金！`;
    } else if (roll === 2) {
      const pBonus = 48 + Math.floor(Math.random() * 96);
      this.addResources(s, 0, pBonus);
      msg = `走私工業電池組：獲得 +${pBonus} 電！`;
    } else if (roll === 3) {
      room.overdriveTimer = Math.max(room.overdriveTimer, 12.0);
      msg = '過載晶片：全房炮台 12 秒內攻速 +60%！';
    } else if (roll === 4) {
      const turrets = Object.values(room.buildings).filter(b => b.type === 'turret' && b.lv < 8);
      if (turrets.length > 0) {
        const t = turrets[Math.floor(Math.random() * turrets.length)];
        t.lv++;
        msg = `軍火商光顧：隨機一座炮台免費升至 Lv.${t.lv}！`;
      } else {
        this.addResources(s, 140, 0);
        msg = '軍火商撲空，留下 +140 金補償！';
      }
    } else if (roll === 5) {
      if (!room.doorBroken) {
        room.doorHp = room.doorMaxHp;
        room.shieldTimer = Math.max(room.shieldTimer, 5.0);
      }
      msg = '神秘工匠：房門瞬間滿血並附帶 5 秒無敵罩！';
    } else if (roll === 6) {
      const near = this.getNearestLivingHunter(bc.x, bc.y, true);
      if (near) {
        const th = near.hunter;
        const dmg = Math.max(60, Math.floor(th.hp * 0.10 * (s.dmgMult ?? 1)));
        if (th.shadowTimer <= 0) th.stunTimer = Math.max(th.stunTimer, 2.0);
        this.pushEvent('coilShock', { roomId: room.id, dmg, fx: bc.x, fy: bc.y, tx: th.x, ty: th.y });
        msg = `天降落雷！遠程劈中 ${th.name} -${dmg} HP 並定身 2 秒！`;
        this.damageHunter(dmg, s.id, 'mystery', th);
      } else {
        this.addResources(s, 0, 72);
        msg = '落雷蓄能未果，轉化為 +72 電力！';
      }
    } else if (roll === 7) {
      const gift = Math.max(60, BED_LEVELS[room.bedLv].gps * 6);
      for (const other of this.sleepers) {
        if (other.alive) this.addResources(other, gift, 0);
      }
      msg = `財神撒幣：全場所有存活宿友各獲得 +${gift} 金！`;
    } else if (roll === 8) {
      this.addResources(s, 10, 0);
      msg = '打開只剩一張字條「銘謝惠顧」，附贈 10 金安慰獎。';
    } else if (roll === 9) {
      for (const b of Object.values(room.buildings)) {
        if (b.type === 'turret') b.stunTimer = Math.max(b.stunTimer, 2.5);
      }
      this.addResources(s, 0, 150);
      msg = '電路跳閘！炮台暫停 2.5 秒，但電錶倒轉獲得 +150 電！';
    } else if (roll === 10) {
      for (const h of livingHunters) {
        h.frenzyTimer = Math.max(h.frenzyTimer, 3.0);
      }
      const hush = Math.max(240, BED_LEVELS[room.bedLv].gps * 18);
      this.addResources(s, hush, 0);
      msg = `誤觸火警鈴！獵夢者暴走 3 秒，但你撿到 +${hush} 金封口費！`;
    } else if (roll === 11) {
      if (myBed.bedLv < 6 && BED_LEVELS[myBed.bedLv + 1] && room.doorLv >= BED_LEVELS[myBed.bedLv + 1].reqDoor - 1) {
        myBed.bedLv++;
        this.syncRoomMeta(room);
        msg = `豪華寢具兌換券：床鋪免費直升 Lv.${myBed.bedLv}！`;
      } else {
        const bonus = Math.max(200, BED_LEVELS[room.bedLv].gps * 14);
        this.addResources(s, bonus, 0);
        msg = `豪華寢具兌換券折現 +${bonus} 金！`;
      }
    } else if (roll === 12) {
      for (const h of this.hunters) {
        if (h.alive) h.slowTimer = Math.max(h.slowTimer || 0, 6.0);
      }
      for (const m of this.minions) m.slowTimer = Math.max(m.slowTimer || 0, 6.0);
      msg = '液氮罐炸裂！全場獵夢者與倀鬼減速 40% 持續 6 秒！';
    } else if (roll === 13) {
      const tax = Math.floor(s.gold * 0.15);
      this.spendResources(s, tax, 0);
      const gainP = Math.max(60, Math.min(600, Math.floor(tax * 1.2)));
      this.addResources(s, 0, gainP);
      msg = `幽靈電費單：扣除 ${tax} 金，強制儲值 +${gainP} 電！`;
    } else if (roll === 14) {
      s.repairCd = 0;
      room.shieldCd = 0;
      room.trapCd = 0;
      room.guillotineCd = 0;
      msg = '時空懷錶：緊急維修與房內所有道具冷卻立刻歸零！';
    } else if (roll === 15) {
      if (!room.doorBroken) {
        room.doorHp = Math.min(room.doorMaxHp, room.doorHp + Math.floor(room.doorMaxHp * 0.50));
      }
      const dc = tileCenter(room.door[0], room.door[1]);
      let stunnedAny = false;
      for (const h of livingHunters) {
        if (dist(h.x, h.y, dc.x, dc.y) <= 5.5 * TILE_SIZE) {
          if (h.shadowTimer <= 0) h.stunTimer = Math.max(h.stunTimer, 2.5);
          stunnedAny = true;
        }
      }
      msg = stunnedAny ? '命運震盪波：房門回血 50% 並震暈門外獵夢者 2.5 秒！' : '命運祝福：房門回復 50% 血量！';
    } else if (roll === 16) {
      // Free unbuilt High-Tech / Workshop gadget
      const empty = findEmpty();
      const gadgetPool = ['fridge', 'atm', 'watchtower', 'accelerator', 'spikes', 'shield', 'talisman', 'trap'];
      const unbuilt = gadgetPool.filter(g => !Object.values(room.buildings).some(b => b.type === g));
      if (empty.length > 0 && unbuilt.length > 0) {
        const spot = empty[Math.floor(Math.random() * empty.length)];
        const gId = unbuilt[Math.floor(Math.random() * unbuilt.length)];
        room.buildings[`${spot.tx},${spot.ty}`] = {
          id: this.nextBldId++, type: gId, lv: 1,
          tx: spot.tx, ty: spot.ty, angle: 0, fireCd: 0, stunTimer: 0,
        };
        msg = `黑市神裝空投：免費獲贈「${GADGET_DEFS[gId].name}」！`;
      } else {
        const pBonus = 180;
        this.addResources(s, 0, pBonus);
        msg = `黑市神裝重複，折現補償 +${pBonus} 電！`;
      }
    } else if (roll === 17) {
      // Global overdrive for all living rooms
      for (const r of this.rooms) {
        if (this.roomHasLivingOwner(r)) r.overdriveTimer = Math.max(r.overdriveTimer, 8.0);
      }
      msg = '宿舍總閘超頻：全場所有存活房間炮台 8 秒內攻速 +60%！';
    } else if (roll === 18) {
      // Hunter weaken & anti-heal curse
      for (const h of livingHunters) {
        h.slowTimer = Math.max(h.slowTimer || 0, 8.0);
        h.noHealTimer = Math.max(h.noHealTimer || 0, 8.0);
      }
      msg = '禁療咒符：全場獵夢者 8 秒內減速 40% 且無法回血！';
    } else if (roll === 19) {
      // Instant 20s gold vein burst
      let gps = BED_LEVELS[room.bedLv].gps;
      for (const b of Object.values(room.buildings)) {
        if (b.type === 'mine') gps += MINE_LEVELS[b.lv].gps;
      }
      const burst = Math.max(120, Math.floor(gps * 20));
      this.addResources(s, burst, 0);
      msg = `黃金礦脈噴發：立刻結算 20 秒產出，狂賺 +${burst} 金！`;
    } else if (roll === 20) {
      // Super capacitor power surge scaling with bedLv
      const pSurge = 80 + room.bedLv * 24;
      this.addResources(s, 0, pSurge);
      msg = `超級電容充能：高壓湧入 +${pSurge} 電！`;
    } else if (roll === 21) {
      // Free door upgrade (up to Lv.8) or big gold payout
      if (!room.doorBroken && room.doorLv < 8 && DOOR_LEVELS[room.doorLv + 1]) {
        room.doorLv++;
        room.doorMaxHp = DOOR_LEVELS[room.doorLv].hp;
        room.doorHp = room.doorMaxHp;
        msg = `金剛門板贈禮：房門免費升至 Lv.${room.doorLv} 並恢復滿血！`;
      } else {
        const bonus = Math.max(260, BED_LEVELS[room.bedLv].gps * 16);
        this.addResources(s, bonus, 0);
        msg = `金剛門板已無需補強，折現 +${bonus} 金！`;
      }
    } else if (roll === 22) {
      // Double box jackpot: refund + reset cooldown + bonus gold
      room.mysteryCd = 0;
      const bonus = 45 + room.bedLv * 12;
      this.addResources(s, MYSTERY_BOX_COST + bonus, 0);
      msg = `時光倒流禮盒：退還抽獎金、立刻重置冷卻，再送 +${bonus} 金！`;
    } else if (roll === 23) {
      // Minion & Clone purification wave
      let hitCount = 0;
      for (const m of this.minions) {
        m.hp = Math.max(1, m.hp - Math.floor(m.maxHp * 0.50));
        m.slowTimer = Math.max(m.slowTimer || 0, 5.0);
        hitCount++;
      }
      for (const cl of this.clones) {
        cl.hp = Math.max(1, cl.hp - Math.floor(cl.maxHp * 0.50));
        hitCount++;
      }
      if (hitCount > 0) {
        msg = `淨化聖光波：重創全場 ${hitCount} 個倀鬼/虛影 50% 血量並減速 5 秒！`;
      } else {
        this.addResources(s, 130, 0);
        msg = '淨化聖光無魔可驅，化為 +130 金庇佑！';
      }
    } else if (roll === 24) {
      // Master craftsman upgrades random mine/console/repair
      const ecoBlds = Object.values(room.buildings).filter(b =>
        (b.type === 'mine' && b.lv < MINE_LEVELS.length - 1) ||
        (b.type === 'console' && b.lv < CONSOLE_LEVELS.length - 1) ||
        (b.type === 'repair' && b.lv < REPAIR_LEVELS.length - 1)
      );
      if (ecoBlds.length > 0) {
        const pick = ecoBlds[Math.floor(Math.random() * ecoBlds.length)];
        pick.lv++;
        const lbl = pick.type === 'mine' ? MINE_LEVELS[pick.lv].name
          : (pick.type === 'console' ? CONSOLE_LEVELS[pick.lv].name : REPAIR_LEVELS[pick.lv].name);
        msg = `神匠改裝：房內設施免費進化為「${lbl} (Lv.${pick.lv})」！`;
      } else {
        this.addResources(s, 0, 160);
        msg = '神匠無可改裝之物，贈送 +160 電！';
      }
    } else if (roll === 25) {
      // Risk-reward: door takes 15% current HP, huge gold + power payout
      if (!room.doorBroken && room.doorHp > 20) {
        room.doorHp = Math.max(10, Math.floor(room.doorHp * 0.85));
      }
      const gPay = Math.max(180, BED_LEVELS[room.bedLv].gps * 16);
      const pPay = 110 + room.bedLv * 12;
      this.addResources(s, gPay, pPay);
      msg = `能量反噬契約：房門受損 15%，換取 +${gPay} 金與 +${pPay} 電！`;
    } else if (roll === 26) {
      // 10s rapid repair crew
      if (!room.doorBroken) {
        room.repairBurstTimer = Math.max(room.repairBurstTimer, 10.0);
        msg = '緊急修繕小隊進駐：房門啟動 10 秒超高速持續修復！';
      } else {
        room.doorRebuildCd = 0;
        msg = '緊急修繕小隊進駐：破損房門立刻解除重建冷卻！';
      }
    } else if (roll === 27) {
      // Turret specialization gift or free turret upgrade
      const unbranched = Object.values(room.buildings).filter(b => b.type === 'turret' && !b.branch && b.lv >= TURRET_BRANCH_UNLOCK_LV);
      if (unbranched.length > 0) {
        const t = unbranched[Math.floor(Math.random() * unbranched.length)];
        const brKeys = Object.keys(TURRET_BRANCHES);
        const br = brKeys[Math.floor(Math.random() * brKeys.length)];
        t.branch = br;
        msg = `軍工改裝：一座炮台免費專精為「${TURRET_BRANCHES[br].name}」`;
      } else {
        const turrets = Object.values(room.buildings).filter(b => b.type === 'turret' && b.lv < TURRET_LEVELS.length - 1);
        if (turrets.length > 0) {
          const t = turrets[Math.floor(Math.random() * turrets.length)];
          t.lv++;
          msg = `軍工補給：隨機一座炮台免費升至 Lv.${t.lv}`;
        } else {
          this.addResources(s, 220, 0);
          msg = '軍工禮包折現 +220 金';
        }
      }
    } else if (roll === 28) {
      // Free new gadget drop (battery / cursed_bell / turret_smith)
      const empty = findEmpty();
      const missing = ['battery', 'cursed_bell', 'turret_smith'].filter(id => !Object.values(room.buildings).some(b => b.type === id));
      if (empty.length > 0 && missing.length > 0) {
        const spot = empty[Math.floor(Math.random() * empty.length)];
        const pickId = missing[Math.floor(Math.random() * missing.length)];
        room.buildings[`${spot.tx},${spot.ty}`] = {
          id: this.nextBldId++, type: pickId, lv: 1,
          tx: spot.tx, ty: spot.ty, angle: 0, fireCd: 0, stunTimer: 0,
        };
        msg = `特殊物資：房內免費建成「${GADGET_DEFS[pickId].name}」`;
      } else {
        this.addResources(s, 0, 140);
        msg = '特殊物資折現 +140 電';
      }
    } else if (roll === 29) {
      // Frost turret conversion or chill burst on all hunters
      for (const h of livingHunters) {
        h.slowTimer = Math.max(h.slowTimer || 0, 4.0);
        h.frostTimer = Math.max(h.frostTimer || 0, 4.0);
      }
      msg = '寒流來襲：全場獵夢者減速並降攻速 4 秒';
    } else if (roll === 30) {
      // Instant emergency shield + partial heal
      if (!room.doorBroken) {
        room.shieldTimer = Math.max(room.shieldTimer, 4.0);
        room.doorHp = Math.min(room.doorMaxHp, room.doorHp + Math.floor(room.doorMaxHp * 0.25));
        msg = '護盾充能：房門獲得 4 秒無敵並回復 25% 血量';
      } else {
        room.doorRebuildCd = 0;
        msg = '護盾充能：破損房門立刻解除重建冷卻';
      }
    } else {
      // Dormitory dividend: gold + power bundle
      const gDiv = Math.max(120, BED_LEVELS[room.bedLv].gps * 10);
      const pDiv = 60 + room.bedLv * 8;
      this.addResources(s, gDiv, pDiv);
      msg = `宿舍分紅：獲得 +${gDiv} 金與 +${pDiv} 電`;
    }

    this.markRoomDirty(room, true);
    this.pushEvent('mysteryResult', { roomId: room.id, sleeperId: s.id, text: msg, x: bc.x, y: bc.y });
    return { ok: true };
  }

  damageHunter(dmg, ownerId, source = 'turret', targetHunter = null) {
    const h = targetHunter || this.hunter;
    if (!h || !h.alive || this.phase === 'ended' || dmg <= 0) return false;
    let reduction = Math.min(0.30, (h.buffs.iron_cloak || 0) * 0.05);
    if (h.lv >= 3) reduction += 0.12;
    if (h.shadowTimer > 0) reduction += 0.25;
    reduction = Math.min(0.65, reduction);
    if (source === 'guillotine') reduction *= 0.5;
    const finalDmg = Math.max(1, Math.floor(dmg * (1 - reduction)));
    h.lastDamageTime = this.elapsed;
    h.hp = Math.max(0, h.hp - finalDmg);
    if (this.modeState?.kind === 'bounty_boss' && ownerId) {
      this.modeState.dmgByPlayer[ownerId] = (this.modeState.dmgByPlayer[ownerId] || 0) + finalDmg;
      const hpRatio = h.hp / Math.max(1, h.maxHp);
      if (this.modeState.bossPhase === 1 && hpRatio <= 0.66 && h.hp > 0) {
        this.modeState.bossPhase = 2;
        this.triggerTitanPhase(2, h);
      } else if (this.modeState.bossPhase === 2 && hpRatio <= 0.33 && h.hp > 0) {
        this.modeState.bossPhase = 3;
        this.triggerTitanPhase(3, h);
      }
    }
    if (h.hp <= 0) {
      h.alive = false;
      const killer = this.getSleeper(ownerId);
      const srcLabel = source === 'guillotine' ? '的處決斷頭台' :
                       source === 'spikes' ? '的門前倒刺' :
                       source === 'cursed_bell' ? '的鎮魂銅鐘' :
                       source === 'coil' ? '的電磁線圈' : '的防線';
      const aliveHunters = this.getLivingHunters();
      if (aliveHunters.length > 0) {
        this.hunter = aliveHunters[0];
        this.pushEvent('hunterKilled', {
          hunterId: h.id,
          hunterName: h.name,
          killerName: killer ? killer.name : '',
          source,
          remainingHunters: aliveHunters.length,
          x: h.x,
          y: h.y,
        });
        return false;
      }
      // Blood Eclipse Wave Mode: clearing Wave 1..4 triggers rest & next wave instead of ending match!
      if (this.modeState?.kind === 'blood_eclipse' && this.modeState.wave < this.modeState.maxWaves) {
        const clearedWave = this.modeState.wave;
        this.modeState.waveRestTimer = ECLIPSE_REST_SECONDS;
        this.minions.length = 0;
        this.pendingMinions.length = 0;
        const goldReward = 140 + clearedWave * 90;
        const powerReward = 40 + clearedWave * 25;
        for (const s of this.sleepers) {
          if (!s.alive) continue;
          this.addResources(s, goldReward, powerReward);
          if (s.roomId !== null) {
            const r = this.getRoom(s.roomId);
            if (r && !r.doorBroken) {
              r.doorHp = Math.min(r.doorMaxHp, r.doorHp + Math.floor(r.doorMaxHp * 0.35));
              this.markRoomDirty(r);
            }
          }
        }
        this.pushEvent('eclipseWaveClear', {
          wave: clearedWave,
          nextWave: clearedWave + 1,
          goldReward,
          powerReward,
          restSec: ECLIPSE_REST_SECONDS,
        });
        return false;
      }
      this.phase = 'ended';
      this.winner = 'sleepers';
      this.winReason = this.modeState?.kind === 'blood_eclipse'
        ? `全員協力守住全部 ${this.modeState.maxWaves} 波永夜攻勢！`
        : (killer
          ? (this.hunters.length > 1 ? `${killer.name} ${srcLabel}擊殺了最後一名獵夢者！` : `${killer.name} ${srcLabel}擊殺了獵夢者！`)
          : '躺平者防線擊殺了所有獵夢者！');
      this.pushEvent('hunterKilled', {
        hunterId: h.id,
        hunterName: h.name,
        killerName: killer ? killer.name : '',
        source,
        remainingHunters: 0,
        x: h.x,
        y: h.y,
      });
      return true;
    }
    return false;
  }

  castHunterSkill(skill, h = this.hunter) {
    if (!h || !h.alive || h.locked || (h.stunTimer > 0 && skill !== 'shadow_step')) return { ok: false };
    const cdr = this.getHunterSkillCdMult(h);

    if (skill === 'frenzy') {
      if (h.frenzyCd > 0) return { ok: false, reason: '狂暴冷卻中' };
      h.frenzyCd = Math.round(SKILL_FRENZY_CD * cdr * 10) / 10;
      h.frenzyTimer = SKILL_FRENZY_DUR;
      this.pushEvent('hunterSkill', { skill: 'frenzy', x: h.x, y: h.y });
      this.checkTalismanCounter(h);
      return { ok: true };
    }
    if (skill === 'shock') {
      if (h.shockCd > 0) return { ok: false, reason: '震懾冷卻中' };
      h.shockCd = Math.round(SKILL_SHOCK_CD * cdr * 10) / 10;
      const shockRange = 6.5 * TILE_SIZE;
      let stunnedCount = 0;
      for (const room of this.rooms) {
        let hitRoom = false;
        const turrets = this.getRoomBuildingCache(room).turrets;
        for (let ti = 0; ti < turrets.length; ti++) {
          const b = turrets[ti];
          const c = tileCenter(b.tx, b.ty);
          if (dist(h.x, h.y, c.x, c.y) <= shockRange) {
            b.stunTimer = SKILL_SHOCK_DUR;
            stunnedCount++;
            hitRoom = true;
          }
        }
        if (hitRoom) this.markRoomDirty(room);
      }
      this.pushEvent('hunterSkill', { skill: 'shock', x: h.x, y: h.y, stunnedCount });
      this.checkTalismanCounter(h);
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
      const instantHeal = Math.floor(h.maxHp * 0.16);
      h.hp = Math.min(h.maxHp, h.hp + instantHeal);
      this.pushEvent('hunterSkill', { skill: 'blood_siphon', x: h.x, y: h.y, heal: instantHeal });
      this.checkTalismanCounter(h);
      return { ok: true };
    }
    if (skill === 'clone') {
      if (h.cloneCd > 0) return { ok: false, reason: '分身冷卻中' };
      h.cloneCd = Math.round(SKILL_CLONE_CD * cdr * 10) / 10;
      const maxHp = Math.max(1, Math.round(h.maxHp * 0.35));
      const atk = Math.max(1, Math.round(h.atk * 0.35));
      const speed = Math.max(90, Math.round(h.speed * 0.78));
      const clone = {
        id: `clone_${this.nextCloneId++}`,
        name: `${h.name}·虛影`,
        lv: h.lv,
        x: h.x,
        y: h.y,
        facing: h.facing || 0,
        hp: maxHp,
        maxHp,
        atk,
        speed,
        ttl: SKILL_CLONE_DUR,
        maxTtl: SKILL_CLONE_DUR,
        atkCd: 0,
        aiTargetRoomId: null,
        aiPath: [],
        aiThinkCd: 0,
        combatLog: new Map(),
      };
      this.clones.push(clone);
      this.pushEvent('hunterSkill', { skill: 'clone', x: h.x, y: h.y, cloneId: clone.id });
      return { ok: true };
    }
    return { ok: false };
  }

  checkTalismanCounter(h = this.hunter) {
    for (const room of this.rooms) {
      if (!this.roomHasLivingOwner(room) || room.doorBroken) continue;
      const hasTalisman = Object.values(room.buildings).some(b => b.type === 'talisman');
      if (!hasTalisman) continue;
      const dc = tileCenter(room.door[0], room.door[1]);
      if (dist(h.x, h.y, dc.x, dc.y) <= 5.5 * TILE_SIZE) {
        if (Math.random() < 0.30) {
          if (h.shadowTimer > 0) return;
          const dur = h.lv >= 12 ? 1.1 : 2.2;
          h.stunTimer = Math.max(h.stunTimer, dur);
          this.pushEvent('talismanStun', { roomId: room.id, x: h.x, y: h.y });
          return;
        }
      }
    }
  }

  grantHunterXp(amount, h = this.hunter) {
    if (!h) return;
    const modeXpMult = this.gameMode === 'blitz_box' ? 2.0 : (this.gameMode === 'iron_fortress' ? 1.6 : 1.0);
    const scaled = Math.round(amount * modeXpMult * (1 + Math.min(0.60, h.buffs.hourglass * 0.12)));
    h.xp += scaled;
    let lvUps = 0;
    while (h.xpNext > 0 && h.xp >= h.xpNext && lvUps++ < 50) {
      h.xp -= h.xpNext;
      h.lv++;
      const stats = getHunterLevelSpec(h.lv);
      const newMaxHp = this.getHunterEffectiveMaxHp(h);
      const hpGain = Math.max(0, newMaxHp - h.maxHp);
      h.maxHp = newMaxHp;
      h.atk = this.getHunterEffectiveAtk(h);
      h.speed = this.getHunterEffectiveSpeed(h);
      h.xpNext = stats.xpNext;
      h.hp = Math.min(h.maxHp, h.hp + hpGain + Math.floor(h.maxHp * 0.25));
      this.pushEvent('hunterLevelUp', { hunterId: h.id, name: h.name, lv: h.lv, x: h.x, y: h.y });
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

  applyHunterDrop(drop, h = this.hunter) {
    if (!h) return;
    const def = HUNTER_DROP_DEFS[drop.type];
    if (!def) return;
    let stacks = 1;
    if (drop.type === 'book') {
      this.grantHunterXp(Math.max(70, Math.round(h.xpNext * 0.35)), h);
    } else {
      if (typeof h.buffs[drop.type] !== 'number') h.buffs[drop.type] = 0;
      if (h.buffs[drop.type] < 6) h.buffs[drop.type]++;
      stacks = h.buffs[drop.type];
      if (drop.type === 'axe') {
        h.atk = this.getHunterEffectiveAtk(h);
      } else if (drop.type === 'boots') {
        h.speed = this.getHunterEffectiveSpeed(h);
      } else if (drop.type === 'armor') {
        const oldMax = h.maxHp;
        h.maxHp = this.getHunterEffectiveMaxHp(h);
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
        for (const h of this.hunters) h.locked = false;
        this.pushEvent('huntStart', { spawnIdx: this.hunter.spawnIdx, hunterCount: this.hunters.length });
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

    // 1b. Special mode timers & events (Traitor / Chaos Royale)
    this.updateModeMechanics(dt);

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
          sleeperId: pm.sleeperId || null,
          baseName: pm.baseName || pm.name,
          isHuman: !!pm.isHuman,
          name: `${pm.baseName || pm.name}·倀鬼`,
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
          slowTimer: 0,
          hitCount: 0,
          inputDx: 0,
          inputDy: 0,
          moveTarget: null,
          aiTargetRoomId: null,
          aiPath: [],
          aiThinkCd: 0.4,
        });
        this.pushEvent('minionSpawn', { sleeperId: pm.sleeperId || null, isHuman: !!pm.isHuman, name: `${pm.baseName || pm.name}·倀鬼`, lv: mLv, x: pm.x, y: pm.y });
      }
    }

    // 3. Update sleepers
    for (const s of this.sleepers) {
      if (!s.alive) continue;
      if (s.repairCd > 0) s.repairCd = Math.max(0, s.repairCd - dt);
      if (s.invulnTimer > 0) s.invulnTimer = Math.max(0, s.invulnTimer - dt);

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

    // 4. Economy tick (exact 1.00s cadence; Duo rooms have independent bed output + shared room building output!)
    for (const pid of Object.keys(this._pingCdByPlayer)) {
      this._pingCdByPlayer[pid] -= dt;
      if (this._pingCdByPlayer[pid] <= 0) delete this._pingCdByPlayer[pid];
    }

    for (const s of this.sleepers) {
      if (!s.alive || s.state !== 'sleeping' || s.roomId === null) continue;
      s.ecoTimer = (s.ecoTimer || 0) + dt;
      while (s.ecoTimer >= 1.0) {
        s.ecoTimer -= 1.0;
        const room = this.getRoom(s.roomId);
        if (!room) break;
        if (this.modeState?.kind === 'gold_rush' && (this.modeState.freezeTimerByPlayer[s.id] || 0) > 0) {
          continue;
        }

        const bCache = this.getRoomBuildingCache(room);
        let mult = room.hasGrave ? 1.20 : 1.0;
        if (this.modeConfig.econMult) mult *= this.modeConfig.econMult;
        if (this.modeState?.kind === 'chaos_royale') {
          if (this.modeState.bountyRoomId === room.id) mult *= 1.30;
          if (this.modeState.activeEvent?.id === 'econ_surge') mult *= 3.0;
        }
        const goldRushBoost = (this.modeState?.kind === 'gold_rush' && (this.modeState.boostTimerByPlayer[s.id] || 0) > 0) ? 2.0 : 1.0;
        mult *= goldRushBoost;
        const powerMult = (this.modeConfig.econMult || 1.0)
          * (this.modeState?.activeEvent?.id === 'econ_surge' ? 2.0 : 1.0)
          * (bCache.hasBattery ? 1.35 : 1.0)
          * goldRushBoost;
        const myBed = this.getSleeperBed(room, s.id) || room.beds[0];
        const bedGold = Math.ceil(BED_LEVELS[myBed.bedLv].gps * mult);

        if (room.isDuo) {
          // Duo room: own bed ticks independently into the shared wallet
          this.addResources(s, bedGold, 0);
          this.pushEvent('incomeTick', {
            roomId: room.id,
            sleeperId: s.id,
            bedTx: myBed.tx,
            bedTy: myBed.ty,
            bedGold,
            mines: [],
            consoles: [],
          });
        } else {
          let gps = bedGold;
          let pps = 0;
          let repairPct = 0;
          const mines = [];
          const consoles = [];
          for (let bi = 0; bi < bCache.list.length; bi++) {
            const b = bCache.list[bi];
            if (b.type === 'console') {
              const pAmt = Math.ceil(CONSOLE_LEVELS[b.lv].pps * powerMult);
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
          this.addResources(s, gps, pps);
          this.pushEvent('incomeTick', {
            roomId: room.id,
            sleeperId: s.id,
            bedTx: myBed.tx,
            bedTy: myBed.ty,
            bedGold,
            mines,
            consoles,
          });
          if (!room.doorBroken && room.doorClosed && repairPct > 0 && room.doorHp < room.doorMaxHp) {
            room.doorHp = Math.min(room.doorMaxHp, room.doorHp + room.doorMaxHp * repairPct);
            this.markRoomDirty(room);
          }
        }
      }
    }

    // 4b. Shared building economy tick for Duo rooms (ticks once per second per room, no double counting)
    for (const room of this.rooms) {
      if (!room.isDuo) continue;
      const primary = this.getRoomPrimaryOwner(room);
      if (!primary) continue;
      room.roomEcoTimer = (room.roomEcoTimer || 0) + dt;
      while (room.roomEcoTimer >= 1.0) {
        room.roomEcoTimer -= 1.0;
        const bCache = this.getRoomBuildingCache(room);
        const mult = (room.hasGrave ? 1.20 : 1.0) * (this.modeConfig.econMult || 1.0);
        const powerMult = (this.modeConfig.econMult || 1.0) * (bCache.hasBattery ? 1.35 : 1.0);
        let mineGold = 0;
        let pps = 0;
        let repairPct = 0;
        const mines = [];
        const consoles = [];
        for (let bi = 0; bi < bCache.list.length; bi++) {
          const b = bCache.list[bi];
          if (b.type === 'console') {
            const pAmt = Math.ceil(CONSOLE_LEVELS[b.lv].pps * powerMult);
            pps += pAmt;
            consoles.push([b.tx, b.ty, pAmt]);
          } else if (b.type === 'mine') {
            const mAmt = Math.ceil(MINE_LEVELS[b.lv].gps * mult);
            mineGold += mAmt;
            mines.push([b.tx, b.ty, mAmt]);
          } else if (b.type === 'repair') {
            repairPct += REPAIR_LEVELS[b.lv].healPct;
          }
        }
        if (mineGold > 0 || pps > 0) {
          this.addResources(primary, mineGold, pps);
        }
        if (mines.length > 0 || consoles.length > 0) {
          this.pushEvent('incomeTick', {
            roomId: room.id,
            sleeperId: primary.id,
            bedTx: room.bed[0],
            bedTy: room.bed[1],
            bedGold: 0,
            mines,
            consoles,
          });
        }
        if (!room.doorBroken && room.doorClosed && repairPct > 0 && room.doorHp < room.doorMaxHp) {
          room.doorHp = Math.min(room.doorMaxHp, room.doorHp + room.doorMaxHp * repairPct);
          this.markRoomDirty(room);
        }
      }
    }

    // 5. Room timers, gadgets & turrets (cached building lists + zero-scan while reloading)
    const eclipseOverloadSpd = (this.modeState?.kind === 'blood_eclipse' && this.modeState.overloadTimer > 0) ? 1.35 : 1.0;
    const raidHornSpd = (this.modeState?.kind === 'bounty_boss' && this.modeState.hornTimer > 0) ? 1.45 : 1.0;
    const raidHornDmg = (this.modeState?.kind === 'bounty_boss' && this.modeState.hornTimer > 0) ? 1.25 : 1.0;
    const infSurgeSpd = (this.modeState?.kind === 'infection' && this.modeState.surgeTimer > 0) ? 1.25 : 1.0;

    for (const room of this.rooms) {
      let roomDirty = false;
      if (room.doorBroken && room.doorRebuildCd > 0) {
        const prevSec = Math.ceil(room.doorRebuildCd);
        room.doorRebuildCd = Math.max(0, room.doorRebuildCd - dt);
        if (Math.ceil(room.doorRebuildCd) !== prevSec) roomDirty = true;
      }
      if (room.shieldTimer > 0) {
        const prevT = Math.ceil(room.shieldTimer * 2);
        room.shieldTimer = Math.max(0, room.shieldTimer - dt);
        if (Math.ceil(room.shieldTimer * 2) !== prevT) roomDirty = true;
      }
      if (room.shieldCd > 0) room.shieldCd = Math.max(0, room.shieldCd - dt);
      if (room.trapCd > 0) room.trapCd = Math.max(0, room.trapCd - dt);
      if (room.guillotineCd > 0) room.guillotineCd = Math.max(0, room.guillotineCd - dt);
      if (room.coilCd > 0) room.coilCd = Math.max(0, room.coilCd - dt);
      if (room.bellCd > 0) room.bellCd = Math.max(0, room.bellCd - dt);
      if (room.mysteryCd > 0) {
        const prevM = Math.ceil(room.mysteryCd);
        room.mysteryCd = Math.max(0, room.mysteryCd - dt);
        if (Math.ceil(room.mysteryCd) !== prevM) roomDirty = true;
      }
      if (room.overdriveTimer > 0) {
        const prevO = Math.ceil(room.overdriveTimer);
        room.overdriveTimer = Math.max(0, room.overdriveTimer - dt);
        if (Math.ceil(room.overdriveTimer) !== prevO) roomDirty = true;
      }
      if ((room.repairJamTimer || 0) > 0) room.repairJamTimer = Math.max(0, room.repairJamTimer - dt);
      if (room.repairBurstTimer > 0) {
        room.repairBurstTimer = Math.max(0, room.repairBurstTimer - dt);
        if (!room.doorBroken && room.doorHp < room.doorMaxHp) {
          room.doorHp = Math.min(room.doorMaxHp, room.doorHp + room.doorMaxHp * (0.35 / 4.0) * dt);
          roomDirty = true;
        }
      }

      const owner = this.getRoomPrimaryOwner(room);
      if (!owner) {
        if (roomDirty) this.markRoomDirty(room);
        continue;
      }

      const bCache = this.getRoomBuildingCache(room);
      const { hasAtm, hasTrap, hasGuillotine, hasWatchtower, hasAccelerator, hasSmith, coilBld, bellBld, turrets } = bCache;

      // Armory Workbench (軍械鍛造台): auto-upgrade lowest turret up to Lv.8 every 18s
      if (hasSmith && this.phase === 'hunt') {
        room.smithCd = (room.smithCd ?? 18) - dt;
        if (room.smithCd <= 0) {
          room.smithCd = 18;
          let lowest = null;
          for (let ti = 0; ti < turrets.length; ti++) {
            const t = turrets[ti];
            if (t.lv < 8 && (!lowest || t.lv < lowest.lv)) lowest = t;
          }
          if (lowest) {
            lowest.lv++;
            roomDirty = true;
            this.pushEvent('smithUpgrade', { roomId: room.id, ownerName: owner.name, lv: lowest.lv, tx: lowest.tx, ty: lowest.ty });
          }
        }
      }

      const dc = tileCenter(room.door[0], room.door[1]);
      const nearDoorH = (hasTrap || hasGuillotine || coilBld || bellBld) ? this.getNearestLivingHunter(dc.x, dc.y, true) : null;

      if (hasTrap && room.trapCd <= 0 && nearDoorH && nearDoorH.d <= 5.5 * TILE_SIZE) {
        const th = nearDoorH.hunter;
        if (th.hp / th.maxHp <= 0.35) {
          room.trapCd = 24;
          if (th.shadowTimer <= 0) {
            th.rootTimer = Math.max(th.rootTimer, th.lv >= 12 ? 1.25 : 2.5);
          }
          this.pushEvent('netTrap', { roomId: room.id, x: th.x, y: th.y });
        }
      }

      if (hasGuillotine && room.guillotineCd <= 0 && nearDoorH && nearDoorH.d <= 5.5 * TILE_SIZE) {
        const th = nearDoorH.hunter;
        if (th.hp / th.maxHp <= 0.20) {
          room.guillotineCd = 20;
          const gDmg = Math.max(25, Math.floor(th.maxHp * 0.10 * (owner.dmgMult ?? 1)));
          this.pushEvent('guillotineStrike', { roomId: room.id, dmg: gDmg, x: th.x, y: th.y });
          if (this.damageHunter(gDmg, owner.id, 'guillotine', th)) return;
        }
      }

      // Cursed Bell (鎮魂銅鐘): every 14s chimes when enemy near door -> 3% max HP shock + stun minions 1.8s
      if (bellBld && room.bellCd <= 0 && this.phase === 'hunt') {
        const hasNearMinion = this.minions.some(m => dist(dc.x, dc.y, m.x, m.y) <= 4.8 * TILE_SIZE);
        if ((nearDoorH && nearDoorH.d <= 4.8 * TILE_SIZE) || hasNearMinion) {
          room.bellCd = 14;
          const bellCenter = tileCenter(bellBld.tx, bellBld.ty);
          let bellDmg = 0;
          if (nearDoorH && nearDoorH.d <= 4.8 * TILE_SIZE) {
            const th = nearDoorH.hunter;
            bellDmg = Math.max(20, Math.floor(th.maxHp * 0.03 * (owner.dmgMult ?? 1)));
            th.frenzyTimer = Math.max(0, th.frenzyTimer - 2.0);
            th.slowTimer = Math.max(th.slowTimer || 0, 1.8);
            this.pushEvent('bellToll', { roomId: room.id, dmg: bellDmg, x: bellCenter.x, y: bellCenter.y, tx: th.x, ty: th.y });
            if (this.damageHunter(bellDmg, owner.id, 'cursed_bell', th)) return;
          } else {
            this.pushEvent('bellToll', { roomId: room.id, dmg: 0, x: bellCenter.x, y: bellCenter.y, tx: dc.x, ty: dc.y });
          }
          for (let mi = 0; mi < this.minions.length; mi++) {
            const mObj = this.minions[mi];
            if (dist(dc.x, dc.y, mObj.x, mObj.y) <= 4.8 * TILE_SIZE) {
              mObj.stunTimer = Math.max(mObj.stunTimer || 0, 1.8);
            }
          }
        }
      }

      // Electromagnetic Coil: proximity pulse + scales turret fire rate
      let coilSpeedBonus = 0;
      if (coilBld && nearDoorH && nearDoorH.d <= 4.5 * TILE_SIZE) {
        const th = nearDoorH.hunter;
        const proximity = clamp(1 - nearDoorH.d / (4.5 * TILE_SIZE), 0.15, 1.0);
        coilSpeedBonus = 0.30 * proximity;
        if (room.coilCd <= 0) {
          room.coilCd = 1.0;
          const cDmg = Math.max(9, Math.floor(th.hp * (0.008 + 0.008 * proximity) * (owner.dmgMult ?? 1)));
          const cc = tileCenter(coilBld.tx, coilBld.ty);
          this.pushEvent('coilShock', {
            roomId: room.id,
            dmg: cDmg,
            fx: cc.x, fy: cc.y,
            tx: th.x, ty: th.y,
          });
          if (this.damageHunter(cDmg, owner.id, 'coil', th)) return;
        }
      }

      const rangeMult = hasWatchtower ? 1.22 : 1.0;
      const speedMult = ((hasAccelerator ? 1.40 : 1.0) + coilSpeedBonus + (room.overdriveTimer > 0 ? 0.60 : 0)) * eclipseOverloadSpd;
      const smithDmgMult = hasSmith ? 1.12 : 1.0;
      const blackoutSlow = (this.modeState?.kind === 'traitor' && this.modeState.blackoutTimer > 0 && owner.id !== this.modeState.traitorId) ? 0.45 : 1.0;
      const traitorExposedNerf = (this.modeState?.kind === 'traitor' && this.modeState.exposed && owner.id === this.modeState.traitorId) ? 0.5 : 1.0;

      for (let ti = 0; ti < turrets.length; ti++) {
        const b = turrets[ti];
        if (b.stunTimer > 0) {
          const prevSt = Math.ceil(b.stunTimer);
          b.stunTimer = Math.max(0, b.stunTimer - dt);
          if (Math.ceil(b.stunTimer) !== prevSt) roomDirty = true;
          continue;
        }
        if (b.fireCd > 0) {
          b.fireCd = Math.max(0, b.fireCd - dt);
          if (b.fireCd > 0) continue; // Skip target scan until ready to fire (~90% CPU reduction)
        }
        if (this.phase === 'prep') continue;

        const tSpec = getTurretEffectiveStats(b.lv, b.branch);
        const maxRangePx = tSpec.range * rangeMult * TILE_SIZE;
        const bcX = (b.tx + 0.5) * TILE_SIZE;
        const bcY = (b.ty + 0.5) * TILE_SIZE;

        const targetsInRange = [];
        for (let hi = 0; hi < this.hunters.length; hi++) {
          const h = this.hunters[hi];
          if (!h.alive || h.locked) continue;
          const hd = dist(bcX, bcY, h.x, h.y);
          if (hd <= maxRangePx) targetsInRange.push({ kind: 'hunter', ent: h, d: hd });
        }
        if (targetsInRange.length > 1) targetsInRange.sort((a, z) => a.d - z.d);
        if (this.minions.length > 0) {
          const startIdx = targetsInRange.length;
          for (let mi = 0; mi < this.minions.length; mi++) {
            const m = this.minions[mi];
            const md = dist(bcX, bcY, m.x, m.y);
            if (md <= maxRangePx) targetsInRange.push({ kind: 'minion', ent: m, d: md });
          }
          if (targetsInRange.length - startIdx > 1) {
            const sub = targetsInRange.splice(startIdx);
            sub.sort((a, z) => a.d - z.d);
            targetsInRange.push(...sub);
          }
        }
        if (this.clones.length > 0) {
          const startIdx = targetsInRange.length;
          for (let ci = 0; ci < this.clones.length; ci++) {
            const cl = this.clones[ci];
            const cd = dist(bcX, bcY, cl.x, cl.y);
            if (cd <= maxRangePx) targetsInRange.push({ kind: 'clone', ent: cl, d: cd });
          }
          if (targetsInRange.length - startIdx > 1) {
            const sub = targetsInRange.splice(startIdx);
            sub.sort((a, z) => a.d - z.d);
            targetsInRange.push(...sub);
          }
        }

        if (targetsInRange.length > 0) {
          const primary = targetsInRange[0];
          b.angle = Math.atan2(primary.ent.y - bcY, primary.ent.x - bcX);
          let hasDreadHunter = false;
          for (let hi = 0; hi < this.hunters.length; hi++) {
            const h = this.hunters[hi];
            if (h.alive && !h.locked && h.lv >= 9 && dist(bcX, bcY, h.x, h.y) <= 4.5 * TILE_SIZE) {
              hasDreadHunter = true;
              break;
            }
          }
          const dreadSlow = hasDreadHunter ? 0.80 : 1.0;
          b.fireCd = tSpec.rate / Math.max(0.25, speedMult * dreadSlow * blackoutSlow * raidHornSpd * infSurgeSpd);
          const effDmg = Math.max(1, Math.floor(tSpec.dmg * (owner.dmgMult ?? 1) * smithDmgMult * traitorExposedNerf * raidHornDmg));
          const shotCount = tSpec.shots || 1;
          for (let si = 0; si < shotCount; si++) {
            const tgt = targetsInRange[si % targetsInRange.length];
            const ang = Math.atan2(tgt.ent.y - bcY, tgt.ent.x - bcX);
            const spread = shotCount > 1 ? (si - (shotCount - 1) / 2) * 10 : 0;
            const perpX = -Math.sin(ang) * spread;
            const perpY = Math.cos(ang) * spread;
            if (tgt.kind === 'clone') {
              let log = tgt.ent.combatLog.get(owner.id);
              if (!log) {
                log = { turrets: new Map(), shots: 0 };
                tgt.ent.combatLog.set(owner.id, log);
              }
              log.shots += 1;
              log.turrets.set(b.id, getTurretCumulativeCost(b.lv, b.branch));
            }
            this.projectiles.push({
              id: this.nextProjId++,
              x: bcX + Math.cos(ang) * 18 + perpX,
              y: bcY + Math.sin(ang) * 18 + perpY,
              targetKind: tgt.kind,
              targetId: tgt.ent.id,
              dmg: effDmg,
              lv: b.lv,
              branch: b.branch || null,
              splashRadius: tSpec.splashRadius || 0,
              slowDur: tSpec.slowDur || 0,
              ownerId: owner.id,
              speed: tSpec.projSpeed || 520,
            });
          }
          if (hasAtm && primary.kind === 'hunter') {
            this.addResources(owner, Math.max(1, Math.floor(Math.pow(1.65, Math.min(12, b.lv - 1)))), 0);
          }
        }
      }

      if (roomDirty) this.markRoomDirty(room);
    }

    // 6. Update Projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      let target = null;
      if (p.targetKind === 'hunter') {
        const th = this.getHunter(p.targetId) || this.hunter;
        target = (th && th.alive) ? th : null;
      } else if (p.targetKind === 'clone') {
        target = this.clones.find(cl => cl.id === p.targetId) || null;
      } else {
        target = this.minions.find(m => m.id === p.targetId) || null;
      }
      if (!target) { this.projectiles.splice(i, 1); continue; }

      const dx = target.x - p.x;
      const dy = target.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d <= p.speed * dt + 14) {
        this.projectiles.splice(i, 1);
        const hitX = target.x;
        const hitY = target.y;
        const banishMinion = (mObj) => {
          const idx = this.minions.indexOf(mObj);
          if (idx !== -1) this.minions.splice(idx, 1);
          const hSp = HUNTER_SPAWNS[this.hunter.spawnIdx];
          const spPos = tileCenter(hSp.tx, hSp.ty);
          const bName = mObj.baseName || mObj.name.replace('·倀鬼', '');
          this.pendingMinions.push({
            sleeperId: mObj.sleeperId || null,
            baseName: bName,
            name: bName,
            isHuman: !!mObj.isHuman,
            lv: mObj.lv,
            xp: mObj.xp,
            x: spPos.x,
            y: spPos.y,
            timer: mObj.isHuman ? 10 : 18,
          });
          this.pushEvent('minionBanished', { sleeperId: mObj.sleeperId || null, name: mObj.name, x: mObj.x, y: mObj.y });
        };

        if (p.slowDur > 0 && (p.targetKind === 'hunter' || p.targetKind === 'minion')) {
          if (p.targetKind !== 'hunter' || target.shadowTimer <= 0) {
            const effSlow = (p.targetKind === 'hunter' && target.lv >= 12) ? p.slowDur * 0.5 : p.slowDur;
            target.slowTimer = Math.max(target.slowTimer || 0, effSlow);
            target.frostTimer = Math.max(target.frostTimer || 0, effSlow);
          }
        }

        if (p.targetKind === 'hunter') {
          if (this.damageHunter(p.dmg, p.ownerId, 'turret', target)) return;
        } else if (p.targetKind === 'clone') {
          target.hp -= Math.max(1, Math.floor(p.dmg));
          if (target.hp <= 0) this.defeatClone(target);
        } else {
          const mRed = target.lv >= 3 ? 0.12 : 0;
          target.hp -= Math.max(1, Math.floor(p.dmg * (1 - mRed)));
          if (target.hp <= 0) banishMinion(target);
        }

        if (p.splashRadius > 0) {
          const spPx = p.splashRadius * TILE_SIZE;
          const spDmg = Math.max(1, Math.floor(p.dmg * 0.60));
          this.pushEvent('cannonSplash', { x: hitX, y: hitY, r: spPx });
          for (const h of this.hunters) {
            if (!h.alive) continue;
            if (p.targetKind === 'hunter' && h.id === p.targetId) continue;
            if (dist(hitX, hitY, h.x, h.y) <= spPx) {
              if (this.damageHunter(spDmg, p.ownerId, 'turret', h)) return;
            }
          }
          for (let mi = this.minions.length - 1; mi >= 0; mi--) {
            const mObj = this.minions[mi];
            if (p.targetKind === 'minion' && mObj.id === p.targetId) continue;
            if (dist(hitX, hitY, mObj.x, mObj.y) <= spPx) {
              const mRed = mObj.lv >= 3 ? 0.12 : 0;
              mObj.hp -= Math.max(1, Math.floor(spDmg * (1 - mRed)));
              if (mObj.hp <= 0) banishMinion(mObj);
            }
          }
          for (let ci = this.clones.length - 1; ci >= 0; ci--) {
            const cObj = this.clones[ci];
            if (p.targetKind === 'clone' && cObj.id === p.targetId) continue;
            if (dist(hitX, hitY, cObj.x, cObj.y) <= spPx) {
              cObj.hp -= Math.max(1, Math.floor(spDmg));
              if (cObj.hp <= 0) this.defeatClone(cObj);
            }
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

    // 8. Update Hunters & Phantom Clones
    for (const h of this.hunters) {
      if (h.alive && !h.locked) {
        this.updateHunter(h, dt);
        if (this.phase === 'ended') return;
      }
    }
    if (this.clones.length > 0) {
      this.updateClones(dt);
    }
  }

  grantMinionXp(m, amount) {
    m.xp += amount;
    let lvUps = 0;
    while (m.xpNext > 0 && m.xp >= m.xpNext && lvUps++ < 50) {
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
    if (m.slowTimer > 0) m.slowTimer = Math.max(0, m.slowTimer - dt);
    if (m.frostTimer > 0) m.frostTimer = Math.max(0, m.frostTimer - dt);
    if (m.stunTimer > 0) {
      m.stunTimer = Math.max(0, m.stunTimer - dt);
      return;
    }
    m.aiThinkCd -= dt;

    const maxLantern = Math.max(0, ...this.hunters.map(hu => hu.buffs.soul_lantern || 0));
    const lanternMult = 1 + maxLantern * 0.12;
    const slowMult = m.slowTimer > 0 ? 0.65 : 1.0;
    const effSpeed = Math.round(m.speed * lanternMult * slowMult);

    const attackDoorRoom = (targetRoom) => {
      m.atkCd = m.frostTimer > 0 ? 1.56 : 1.25;
      m.hitCount = (m.hitCount || 0) + 1;
      const dc = tileCenter(targetRoom.door[0], targetRoom.door[1]);
      m.facing = Math.atan2(dc.y - m.y, dc.x - m.x);

      let mDmg = Math.floor(m.atk * lanternMult);
      const isCrit = (m.lv >= 6 && m.hitCount % 3 === 0);
      if (isCrit) mDmg = Math.floor(mDmg * 1.5);
      if (m.lv >= 9) mDmg += Math.floor(targetRoom.doorMaxHp * 0.01);

      if (targetRoom.shieldTimer <= 0) {
        targetRoom.doorHp = Math.max(0, targetRoom.doorHp - mDmg);
        this.markRoomDirty(targetRoom);
      }
      if (m.lv >= 12) {
        m.hp = Math.min(m.maxHp, m.hp + Math.floor(m.maxHp * 0.02));
      }
      this.grantHunterXp(4);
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
        targetRoom.doorHp = 0;
        targetRoom.doorRebuildCd = 10.0;
        this.markRoomDirty(targetRoom);
        this.grantMinionXp(m, MINION_XP_DOOR_BREAK);
        this.pushEvent('doorBreak', {
          roomId: targetRoom.id,
          roomName: targetRoom.name,
          tx: targetRoom.door[0],
          ty: targetRoom.door[1],
        });
        // Reset AI path immediately so the minion walks straight inside!
        m.aiPath = [];
        m.aiThinkCd = 0;
      }
    };

    const checkMinionContactCombat = () => {
      // 1. Destroy non-grave buildings inside any broken-door room on contact
      for (const room of this.rooms) {
        if (!room.doorBroken) continue;
        for (const [key, b] of Object.entries(room.buildings)) {
          if (b.type === 'grave') continue;
          const bc = tileCenter(b.tx, b.ty);
          if (dist(m.x, m.y, bc.x, bc.y) <= 1.05 * TILE_SIZE) {
            delete room.buildings[key];
            this.markRoomDirty(room, true);
            this.grantMinionXp(m, MINION_XP_DOOR_HIT);
            this.pushEvent('buildingDestroyed', {
              roomId: room.id, buildingType: b.type, x: bc.x, y: bc.y, ax: m.x, ay: m.y, xp: MINION_XP_DOOR_HIT,
            });
            break;
          }
        }
      }
      // 2. Kill exposed sleepers (walking in hallway or sleeping behind a broken/open door)
      for (const s of this.sleepers) {
        if (!s.alive || s.invulnTimer > 0) continue;
        let vulnerable = (s.state === 'walking');
        if (s.state === 'sleeping' && s.roomId !== null) {
          const r = this.getRoom(s.roomId);
          if (r && (r.doorBroken || !r.doorClosed)) vulnerable = true;
        }
        if (vulnerable && dist(m.x, m.y, s.x, s.y) <= 1.05 * TILE_SIZE) {
          this.grantMinionXp(m, MINION_XP_DOOR_BREAK);
          const creditHunter = this.hunters.find(hu => hu.alive) || this.hunter;
          this.killSleeper(s, creditHunter);
          return true;
        }
      }
      return false;
    };

    if (m.isHuman) {
      if (m.inputDx !== 0 || m.inputDy !== 0) {
        this.moveEntity(m, m.inputDx, m.inputDy, effSpeed, dt, 'hunter');
      } else if (m.moveTarget) {
        const md = dist(m.x, m.y, m.moveTarget.x, m.moveTarget.y);
        if (md < 10) {
          m.moveTarget = null;
        } else {
          this.moveEntity(m, m.moveTarget.x - m.x, m.moveTarget.y - m.y, effSpeed, dt, 'hunter');
        }
      }

      if (checkMinionContactCombat() || this.phase === 'ended') return;

      if (m.atkCd <= 0) {
        let bestRoom = null;
        let bestD = 1.48 * TILE_SIZE;
        for (const room of this.rooms) {
          if (!this.roomHasLivingOwner(room) || !room.doorClosed || room.doorBroken) continue;
          const dc = tileCenter(room.door[0], room.door[1]);
          const dd = dist(m.x, m.y, dc.x, dc.y);
          if (dd <= bestD) { bestD = dd; bestRoom = room; }
        }
        if (bestRoom) attackDoorRoom(bestRoom);
      }
      return;
    }

    const curTx = Math.floor(m.x / TILE_SIZE);
    const curTy = Math.floor(m.y / TILE_SIZE);

    // Keep pursuing target room EVEN AFTER doorBroken === true until all owners are killed!
    let targetRoom = this.getRoom(m.aiTargetRoomId);
    let targetOwner = targetRoom ? this.getRoomPrimaryOwner(targetRoom) : null;
    if (!targetRoom || !targetOwner || !targetOwner.alive) {
      const occupied = this.rooms.filter(r => this.roomHasLivingOwner(r));
      if (occupied.length === 0) {
        checkMinionContactCombat();
        return;
      }
      // Prioritize already-broken rooms with an alive sleeper first, then nearest occupied room
      occupied.sort((a, b) => {
        if (a.doorBroken !== b.doorBroken) return a.doorBroken ? -1 : 1;
        return dist(m.x, m.y, a.door[0] * TILE_SIZE, a.door[1] * TILE_SIZE) - dist(m.x, m.y, b.door[0] * TILE_SIZE, b.door[1] * TILE_SIZE);
      });
      targetRoom = occupied[0];
      targetOwner = this.getRoomPrimaryOwner(targetRoom);
      m.aiTargetRoomId = targetRoom.id;
      m.aiPath = [];
    }

    if (targetRoom.doorBroken || !targetRoom.doorClosed) {
      // Door is broken! Walk straight inside the room to smash buildings and kill the sleeper!
      const gx = Math.floor(targetOwner.x / TILE_SIZE);
      const gy = Math.floor(targetOwner.y / TILE_SIZE);
      if (m.aiThinkCd <= 0 || m.aiPath.length === 0) {
        m.aiThinkCd = 0.5;
        m.aiPath = this.findPath(curTx, curTy, gx, gy, 'hunter');
      }
      if (m.aiPath.length > 0) {
        this.followPath(m, effSpeed, dt, 'hunter');
      } else {
        this.moveEntity(m, targetOwner.x - m.x, targetOwner.y - m.y, effSpeed, dt, 'hunter');
      }
      checkMinionContactCombat();
      return;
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
      attackDoorRoom(targetRoom);
    }
    checkMinionContactCombat();
  }

  defeatClone(cl) {
    const idx = this.clones.indexOf(cl);
    if (idx !== -1) this.clones.splice(idx, 1);
    const rewards = [];
    for (const [ownerId, entry] of cl.combatLog.entries()) {
      if (!entry || entry.shots <= 0 || entry.turrets.size === 0) continue;
      const owner = this.getSleeper(ownerId);
      if (!owner || !owner.alive) continue;
      const totalShots = Array.from(cl.combatLog.values()).reduce((acc, x) => acc + (x.shots || 0), 0) || 1;
      const share = entry.shots / totalShots;
      const baseGold = Math.round(16 * Math.pow(1.58, Math.max(0, (cl.lv || 1) - 1)));
      const basePower = (cl.lv || 1) >= 5 ? Math.round(4 * Math.pow(1.45, (cl.lv || 1) - 5)) : 0;
      const gainGold = Math.max(1, Math.round(baseGold * share));
      const gainPower = Math.floor(basePower * share);
      this.addResources(owner, gainGold, gainPower);
      rewards.push({
        ownerId: owner.id,
        name: owner.name,
        gold: gainGold,
        power: gainPower,
        shots: entry.shots,
        turretCount: entry.turrets.size,
      });
    }
    this.pushEvent('cloneDefeated', {
      cloneId: cl.id,
      name: cl.name,
      x: cl.x,
      y: cl.y,
      rewards,
    });
  }

  updateClones(dt) {
    for (let i = this.clones.length - 1; i >= 0; i--) {
      const c = this.clones[i];
      c.ttl -= dt;
      if (c.ttl <= 0) {
        this.clones.splice(i, 1);
        this.pushEvent('cloneExpired', { cloneId: c.id, x: c.x, y: c.y });
        continue;
      }
      if (c.atkCd > 0) c.atkCd = Math.max(0, c.atkCd - dt);
      if (c.aiThinkCd > 0) c.aiThinkCd = Math.max(0, c.aiThinkCd - dt);

      let targetRoom = this.getRoom(c.aiTargetRoomId);
      let targetOwner = targetRoom ? this.getRoomPrimaryOwner(targetRoom) : null;
      if (!targetRoom || !targetOwner || !targetOwner.alive) {
        const occupied = this.rooms.filter(r => this.roomHasLivingOwner(r));
        if (occupied.length === 0) continue;
        occupied.sort((a, b) => {
          if (a.doorBroken !== b.doorBroken) return a.doorBroken ? -1 : 1;
          const ca = tileCenter(a.door[0], a.door[1]);
          const cb = tileCenter(b.door[0], b.door[1]);
          return dist(c.x, c.y, ca.x, ca.y) - dist(c.x, c.y, cb.x, cb.y);
        });
        targetRoom = occupied[0];
        targetOwner = this.getRoomPrimaryOwner(targetRoom);
        c.aiTargetRoomId = targetRoom.id;
        c.aiPath = [];
      }

      if (targetRoom.doorBroken || !targetRoom.doorClosed) {
        const tBed = this.getSleeperBed(targetRoom, targetOwner.id) || targetRoom.beds[0];
        const bc = tileCenter(tBed.tx, tBed.ty);
        const curTx = Math.floor(c.x / TILE_SIZE);
        const curTy = Math.floor(c.y / TILE_SIZE);
        if (c.aiPath.length === 0 && c.aiThinkCd <= 0) {
          c.aiPath = this.findPath(curTx, curTy, tBed.tx, tBed.ty, 'hunter');
          c.aiThinkCd = 0.45;
        }
        if (c.aiPath.length > 0) {
          const wp = c.aiPath[0];
          const wc = tileCenter(wp.tx, wp.ty);
          const d = dist(c.x, c.y, wc.x, wc.y);
          if (d < 8) c.aiPath.shift();
          else {
            const ang = Math.atan2(wc.y - c.y, wc.x - c.x);
            c.facing = ang;
            this.moveEntity(c, Math.cos(ang), Math.sin(ang), c.speed, dt, 'hunter');
          }
        } else {
          const ang = Math.atan2(bc.y - c.y, bc.x - c.x);
          c.facing = ang;
          this.moveEntity(c, Math.cos(ang), Math.sin(ang), c.speed, dt, 'hunter');
        }
        if (targetOwner && targetOwner.alive && (targetOwner.invulnTimer || 0) <= 0 && dist(c.x, c.y, targetOwner.x, targetOwner.y) < 34) {
          this.killSleeper(targetOwner);
        }
      } else {
        const out = isDoorOutsideTile(targetRoom);
        const oc = tileCenter(out.tx, out.ty);
        const dc = tileCenter(targetRoom.door[0], targetRoom.door[1]);
        if (dist(c.x, c.y, oc.x, oc.y) > 22) {
          const curTx = Math.floor(c.x / TILE_SIZE);
          const curTy = Math.floor(c.y / TILE_SIZE);
          if (c.aiPath.length === 0 && c.aiThinkCd <= 0) {
            c.aiPath = this.findPath(curTx, curTy, out.tx, out.ty, 'hunter');
            c.aiThinkCd = 0.55;
          }
          if (c.aiPath.length > 0) {
            const wp = c.aiPath[0];
            const wc = tileCenter(wp.tx, wp.ty);
            const d = dist(c.x, c.y, wc.x, wc.y);
            if (d < 8) c.aiPath.shift();
            else {
              const ang = Math.atan2(wc.y - c.y, wc.x - c.x);
              c.facing = ang;
              this.moveEntity(c, Math.cos(ang), Math.sin(ang), c.speed, dt, 'hunter');
            }
          } else {
            const ang = Math.atan2(oc.y - c.y, oc.x - c.x);
            c.facing = ang;
            this.moveEntity(c, Math.cos(ang), Math.sin(ang), c.speed, dt, 'hunter');
          }
        } else if (c.atkCd <= 0) {
          c.atkCd = 1.10;
          c.facing = Math.atan2(dc.y - c.y, dc.x - c.x);
          if (targetRoom.shieldTimer <= 0) {
            targetRoom.doorHp = Math.max(0, targetRoom.doorHp - c.atk);
          }
          this.pushEvent('doorHit', {
            roomId: targetRoom.id,
            dmg: targetRoom.shieldTimer > 0 ? 0 : c.atk,
            tx: targetRoom.door[0],
            ty: targetRoom.door[1],
            ax: c.x,
            ay: c.y,
            isCrit: false,
            isMinion: true,
          });
          if (targetRoom.doorHp <= 0) {
            targetRoom.doorBroken = true;
            targetRoom.doorClosed = false;
            targetRoom.doorHp = 0;
            targetRoom.doorRebuildCd = 10.0;
            this.pushEvent('doorBreak', {
              roomId: targetRoom.id,
              roomName: targetRoom.name,
              tx: targetRoom.door[0],
              ty: targetRoom.door[1],
            });
            c.aiPath = [];
            c.aiThinkCd = 0;
          }
        }
      }
    }
  }

  checkAutoBed(s) {
    const isRevived = (s.reviveCount || 0) > 0;
    for (const room of this.rooms) {
      if (!this.roomHasFreeBed(room)) continue;
      if (room.doorBroken && !isRevived) continue;
      const tx = Math.floor(s.x / TILE_SIZE);
      const ty = Math.floor(s.y / TILE_SIZE);
      if (!isTileInRoom(room, tx, ty)) continue;

      let chosenBed = null;
      for (const bed of room.beds) {
        const bedOwner = bed.ownerId ? this.getSleeper(bed.ownerId) : null;
        if (bedOwner && bedOwner.alive) continue;
        const bc = tileCenter(bed.tx, bed.ty);
        if (dist(s.x, s.y, bc.x, bc.y) <= 1.35 * TILE_SIZE) {
          chosenBed = bed;
          break;
        }
      }
      if (!chosenBed) continue;

      const bc = tileCenter(chosenBed.tx, chosenBed.ty);
      chosenBed.ownerId = s.id;
      room.everOccupied = true;
      if (room.doorBroken) {
        const lv1 = DOOR_LEVELS[1];
        room.doorBroken = false;
        room.doorLv = 1;
        room.doorMaxHp = lv1.hp;
        room.doorHp = lv1.hp;
        room.doorRebuildCd = 0;
      }
      room.doorClosed = true;
      s.state = 'sleeping';
      s.roomId = room.id;
      s.bedIdx = chosenBed.idx;
      s.x = bc.x;
      s.y = bc.y;
      s.inputDx = 0;
      s.inputDy = 0;
      s.moveTarget = null;
      s.ecoTimer = 0.85;

      if (room.isDuo) {
        room.sharedGold += s.gold + 30;
        room.sharedPower += s.power;
        this.syncDuoWallet(room);
      } else {
        s.gold += 30;
      }
      this.syncRoomMeta(room);

      // Blitz Box mode: grant a free Lv.1 Mystery Box right beside the bed!
      if (this.gameMode === 'blitz_box') {
        const hasBox = Object.values(room.buildings).some(b => b.type === 'mystery_box');
        if (!hasBox) {
          const freeTiles = getRoomInteriorTiles(room).filter(t => !this.isBedTile(room, t.tx, t.ty) && !room.buildings[`${t.tx},${t.ty}`]);
          if (freeTiles.length > 0) {
            freeTiles.sort((a, b) => Math.hypot(a.tx - chosenBed.tx, a.ty - chosenBed.ty) - Math.hypot(b.tx - chosenBed.tx, b.ty - chosenBed.ty));
            const spot = freeTiles[0];
            room.buildings[`${spot.tx},${spot.ty}`] = {
              id: this.nextBldId++,
              type: 'mystery_box',
              lv: 1,
              tx: spot.tx,
              ty: spot.ty,
              angle: 0,
              fireCd: 0,
              stunTimer: 0,
            };
            this.pushEvent('blitzFreeBox', { roomId: room.id, tx: spot.tx, ty: spot.ty, name: s.name });
          }
        }
      }

      // Claim any pre-spawned abandoned fixtures inside the room!
      let inherited = 0;
      for (const b of Object.values(room.buildings)) {
        if (b.abandoned) {
          b.abandoned = false;
          inherited++;
        }
      }
      this.markRoomDirty(room, true);
      // If no free beds remain in this room, reroute other walking AI sleepers away
      if (!this.roomHasFreeBed(room)) {
        for (const other of this.sleepers) {
          if (other.id === s.id || !other.alive || other.state !== 'walking') continue;
          if (other.isAI && (other.aiTargetRoomId === room.id || this.isSleeperInsideOrExitingRoom(other.id, room))) {
            other.aiTargetRoomId = null;
            other.aiPath = [];
          }
        }
      }
      this.pushEvent('bedClaim', {
        sleeperId: s.id,
        name: s.name,
        roomId: room.id,
        roomName: room.name,
        isDuo: room.isDuo,
        bedIdx: chosenBed.idx,
        hasGrave: room.hasGrave,
        inherited,
      });
      return;
    }
  }

  updateHunter(h, dt) {
    if (!h) return;
    if (h.atkCd > 0) h.atkCd = Math.max(0, h.atkCd - dt);
    if (h.frenzyTimer > 0) h.frenzyTimer = Math.max(0, h.frenzyTimer - dt);
    if (h.frenzyCd > 0) h.frenzyCd = Math.max(0, h.frenzyCd - dt);
    if (h.shockCd > 0) h.shockCd = Math.max(0, h.shockCd - dt);
    if (h.shadowTimer > 0) h.shadowTimer = Math.max(0, h.shadowTimer - dt);
    if (h.shadowCd > 0) h.shadowCd = Math.max(0, h.shadowCd - dt);
    if (h.siphonTimer > 0) h.siphonTimer = Math.max(0, h.siphonTimer - dt);
    if (h.siphonCd > 0) h.siphonCd = Math.max(0, h.siphonCd - dt);
    if (h.cloneCd > 0) h.cloneCd = Math.max(0, h.cloneCd - dt);
    if (h.stunTimer > 0) h.stunTimer = Math.max(0, h.stunTimer - dt);
    if (h.rootTimer > 0) h.rootTimer = Math.max(0, h.rootTimer - dt);
    if (h.slowTimer > 0) h.slowTimer = Math.max(0, h.slowTimer - dt);
    if (h.frostTimer > 0) h.frostTimer = Math.max(0, h.frostTimer - dt);
    if (h.noHealTimer > 0) h.noHealTimer = Math.max(0, h.noHealTimer - dt);
    // Lv.3 Passive「厚皮耐打」: out-of-combat regen after 5s
    if (h.lv >= 3 && (h.noHealTimer || 0) <= 0 && (this.elapsed - (h.lastDamageTime || -99)) >= 5.0 && h.hp < h.maxHp) {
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
    if (h.healing && (h.noHealTimer || 0) <= 0) {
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
        this.applyHunterDrop(dr, h);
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
            this.markRoomDirty(room, true);
            this.grantHunterXp(HUNTER_XP_RELIC_SMASH, h);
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
            this.markRoomDirty(room, true);
            this.grantHunterXp(HUNTER_XP_BUILDING_DESTROY, h);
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

    const fortressAssaultSpd = (this.modeState?.kind === 'iron_fortress' && this.modeState.assaultTimer > 0) ? 1.30 : 1.0;
    const moveSpeed = h.speed * (h.frenzyTimer > 0 ? 1.18 : 1.0) * (h.shadowTimer > 0 ? 1.42 : 1.0) * (h.slowTimer > 0 ? 0.65 : 1.0) * fortressAssaultSpd;
    if (h.rootTimer <= 0) {
      if (h.isAI) {
        this.updateAiHunter(h, dt, moveSpeed);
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

    // Combat check 1: Kill exposed sleeper (skip if invulnerable after revival!)
    for (const s of this.sleepers) {
      if (!s.alive || s.invulnTimer > 0) continue;
      let vulnerable = (s.state === 'walking');
      if (s.state === 'sleeping' && s.roomId !== null) {
        const room = this.getRoom(s.roomId);
        if (room && (room.doorBroken || !room.doorClosed)) vulnerable = true;
      }
      if (vulnerable && dist(h.x, h.y, s.x, s.y) <= 1.05 * TILE_SIZE) {
        this.killSleeper(s, h);
        if (this.phase === 'ended') return;
      }
    }

    // Combat check 2: Attack adjacent closed door
    if (h.atkCd <= 0) {
      let targetRoom = null;
      let bestDist = 1.48 * TILE_SIZE;
      for (const room of this.rooms) {
        if (!this.roomHasLivingOwner(room) || !room.doorClosed || room.doorBroken) continue;
        const dc = tileCenter(room.door[0], room.door[1]);
        const d = dist(h.x, h.y, dc.x, dc.y);
        if (d <= bestDist) {
          bestDist = d;
          targetRoom = room;
        }
      }
      if (targetRoom) {
        const bCache = this.getRoomBuildingCache(targetRoom);
        const { hasFridge, hasSpikes, hasShield } = bCache;
        let interval = (h.frenzyTimer > 0 ? 0.65 : 1.0) / (1 + h.buffs.amulet * 0.10);
        if (hasFridge) interval *= 1.25;
        if (h.frostTimer > 0) interval *= 1.25;
        h.atkCd = interval;

        h.hitCount = (h.hitCount || 0) + 1;
        const assaultDmgMult = (this.modeState?.kind === 'iron_fortress' && this.modeState.assaultTimer > 0) ? 1.35 : 1.0;
        let dmg = Math.floor(h.atk * (h.frenzyTimer > 0 ? 1.25 : 1.0) * (h.siphonTimer > 0 ? 1.15 : 1.0) * assaultDmgMult);
        let isCrit = false;
        // Lv.6 Passive「破甲重擊」: every 3rd hit deals 1.45x crit
        if (h.lv >= 6 && h.hitCount % 3 === 0) {
          dmg = Math.floor(dmg * 1.45);
          isCrit = true;
        }
        // Relic「雷暴核心」: every 4th hit deals 1.8x shock crit & suppresses room repair
        if ((h.buffs.thunder_core || 0) > 0 && h.hitCount % 4 === 0) {
          dmg = Math.floor(dmg * (1.55 + Math.min(0.6, h.buffs.thunder_core * 0.25)));
          targetRoom.repairBurstTimer = Math.max(0, targetRoom.repairBurstTimer - 1.5);
          isCrit = true;
        }
        // Relic「蝕鐵利爪」+ Lv.9 Passive「恐懼威壓」: % max-door-HP shred
        const pctShred = Math.min(4, h.buffs.corrode_claw || 0) * 0.008 + (h.lv >= 9 ? 0.012 : 0);
        if (pctShred > 0) {
          dmg += Math.floor(targetRoom.doorMaxHp * pctShred);
        }

        const dc = tileCenter(targetRoom.door[0], targetRoom.door[1]);
        h.facing = Math.atan2(dc.y - h.y, dc.x - h.x);

        if (hasShield && targetRoom.shieldCd <= 0 && targetRoom.shieldTimer <= 0 &&
            (targetRoom.doorHp - dmg) / targetRoom.doorMaxHp < 0.30) {
          targetRoom.shieldTimer = 3.0;
          targetRoom.shieldCd = 28.0;
          this.markRoomDirty(targetRoom);
          this.pushEvent('shieldTrigger', { roomId: targetRoom.id, tx: targetRoom.door[0], ty: targetRoom.door[1] });
        }

        if (targetRoom.shieldTimer <= 0) {
          targetRoom.doorHp = Math.max(0, targetRoom.doorHp - dmg);
          this.markRoomDirty(targetRoom);
          // Lifesteal:「吸血尖牙」+「嗜血汲取」+ Lv.12「夢魘降臨」
          let healAmt = 0;
          if ((h.buffs.vamp_fang || 0) > 0) healAmt += Math.floor(h.maxHp * 0.010 * Math.min(4, h.buffs.vamp_fang));
          if (h.siphonTimer > 0) healAmt += Math.floor(dmg * 0.40);
          if (h.lv >= 12) healAmt += Math.floor(h.maxHp * 0.02);
          if (healAmt > 0) h.hp = Math.min(h.maxHp, h.hp + healAmt);
        }

        if (hasSpikes) {
          const spikeDmg = Math.max(10, Math.floor(h.maxHp * 0.01));
          this.pushEvent('spikesHit', { roomId: targetRoom.id, dmg: spikeDmg, x: h.x, y: h.y });
          if (this.damageHunter(spikeDmg, targetRoom.ownerId, 'spikes', h)) return;
        }

        this.grantHunterXp(HUNTER_XP_DOOR_HIT + Math.floor(Math.max(0, targetRoom.doorLv - 3) * 1.5), h);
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
          targetRoom.doorHp = 0;
          targetRoom.doorRebuildCd = 10.0;
          this.markRoomDirty(targetRoom);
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

  killSleeper(s, killerHunter = this.hunter) {
    if (!s || !s.alive) return;
    const kh = killerHunter || this.hunter;
    s.alive = false;
    s.state = 'dead';
    s.invulnTimer = 0;
    if (kh) {
      kh.kills++;
      if ((kh.noHealTimer || 0) <= 0) {
        kh.hp = Math.min(kh.maxHp, kh.hp + Math.floor(kh.maxHp * 0.22));
      }
    }

    if (s.roomId !== null) {
      const room = this.getRoom(s.roomId);
      if (room) {
        for (const b of room.beds) {
          if (b.ownerId === s.id) b.ownerId = null;
        }
        this.syncRoomMeta(room);
      }
    }
    this.grantHunterXp(HUNTER_XP_KILL, kh);

    const condolence = 30 + Math.floor(this.elapsed * 0.5);
    for (const other of this.sleepers) {
      if (other.alive) this.addResources(other, condolence, 0);
    }

    if (this.gameMode === 'infection' && this.modeState) {
      // Zombie Infection: fallen sleeper transforms into a full Player/AI Infected Hunter!
      const infLv = Math.max(2, (kh ? kh.lv : 2) - 1);
      const spec = getHunterLevelSpec(infLv);
      const spPos = this.findNearestWalkablePos(s.x, s.y, 'hunter');
      this.hunters.push({
        id: s.id,
        name: `${s.name}·感染體`,
        isAI: s.isAI,
        aiDifficulty: 'hard',
        spawnIdx: 0,
        alive: true,
        locked: false,
        x: spPos.x,
        y: spPos.y,
        facing: s.facing || Math.PI / 2,
        lv: infLv,
        xp: 0,
        xpNext: spec.xpNext,
        hp: Math.round(spec.maxHp * 0.85),
        maxHp: Math.round(spec.maxHp * 0.85),
        atk: Math.round(spec.atk * 0.90),
        speed: Math.round(spec.speed * 1.05),
        buffs: {
          axe: 0, amulet: 0, armor: 0, hourglass: 0, boots: 1,
          vamp_fang: 0, iron_cloak: 0, corrode_claw: 0, soul_lantern: 0, blink_charm: 0, thunder_core: 0,
        },
        atkCd: 0, hitCount: 0, lastDamageTime: -99,
        frenzyTimer: 3.0, frenzyCd: 0, shockCd: 0, shadowTimer: 0, shadowCd: 0,
        siphonTimer: 0, siphonCd: 0, cloneCd: 0,
        stunTimer: 0, rootTimer: 0, slowTimer: 0, noHealTimer: 0,
        healing: false, healTickTimer: 0, kills: 0,
        inputDx: 0, inputDy: 0, moveTarget: null,
        aiMode: 'hunt', aiTargetRoomId: null, aiPath: [], aiThinkCd: 0.4,
        aiDoorTimer: 0, aiDoorStartHp: 0, aiRoomCooldowns: {},
      });
      this.modeState.infectedCount = this.hunters.length;
      this.modeState.surgeTimer = 10.0;
      for (const surv of this.sleepers) {
        if (surv.alive) {
          this.addResources(surv, 120, 0);
          if (surv.roomId !== null) {
            const sr = this.getRoom(surv.roomId);
            if (sr) sr.shieldTimer = Math.max(sr.shieldTimer, 4.5);
          }
        }
      }
      this.pushEvent('infectionTurn', {
        sleeperId: s.id,
        name: s.name,
        infectedCount: this.hunters.length,
        x: spPos.x,
        y: spPos.y,
      });
    } else {
      this.pendingMinions.push({
        sleeperId: s.id,
        baseName: s.name,
        name: s.name,
        isHuman: !s.isAI,
        x: s.x,
        y: s.y,
        timer: s.isAI ? 3.0 : 1.2,
      });
    }

    this.pushEvent('sleeperKilled', {
      sleeperId: s.id,
      name: s.name,
      isHuman: !s.isAI,
      x: s.x,
      y: s.y,
      destroyedCount: 0,
      condolence,
      xpGained: HUNTER_XP_KILL,
    });

    const living = this.sleepers.filter(x => x.alive);
    // Chaos Royale / Gold Rush: Last sleeper standing immediately wins!
    if ((this.gameMode === 'chaos_royale' || this.gameMode === 'gold_rush') && living.length === 1 && this.sleepers.length > 1) {
      this.phase = 'ended';
      this.winner = 'sleepers';
      this.winReason = this.gameMode === 'gold_rush'
        ? `${living[0].name} 成為最後唯一的倖存者，贏得黃金爭奪戰！`
        : `${living[0].name} 成為最後唯一的倖存者，贏得宿管大亂鬥！`;
      this.pushEvent(this.gameMode === 'gold_rush' ? 'goldRushWin' : 'chaosWinner', { sleeperId: living[0].id, name: living[0].name });
      return;
    }
    // Traitor Mode: if all loyal sleepers are eliminated, Traitor + Hunter win!
    if (this.gameMode === 'traitor' && this.modeState) {
      const livingLoyal = living.filter(x => x.id !== this.modeState.traitorId);
      if (livingLoyal.length === 0) {
        this.phase = 'ended';
        this.winner = 'hunter';
        const tr = this.getSleeper(this.modeState.traitorId);
        this.winReason = `內鬼「${tr ? tr.name : '未知'}」與獵夢者淘汰了所有忠誠宿友！`;
        this.pushEvent('hunterWin', { name: tr ? tr.name : '血月內鬼' });
        return;
      }
    }
    // Hunter wins ONLY when zero sleepers remain alive on the field!
    if (living.length === 0) {
      this.phase = 'ended';
      this.winner = 'hunter';
      const winName = this.hunters.length > 1 ? this.hunters.map(x => x.name).join(' & ') : (kh ? kh.name : this.hunter.name);
      this.winReason = `${winName} 淘汰了場上所有躺平者！`;
      this.pushEvent('hunterWin', { name: winName });
    }
  }

  // ---- AI Sleeper (human-equivalent pacing & rules) ----
  updateAiSleeperWalking(s, dt) {
    if (s.aiStartDelay > 0) {
      s.aiStartDelay = Math.max(0, s.aiStartDelay - dt);
      return;
    }
    const curTx = Math.floor(s.x / TILE_SIZE);
    const curTy = Math.floor(s.y / TILE_SIZE);

    // Detect if stuck on a corner/doorway and force re-path
    const moved = dist(s.x, s.y, s.aiLastX ?? s.x, s.aiLastY ?? s.y);
    if (moved < 2) {
      s.aiStuckTimer = (s.aiStuckTimer || 0) + dt;
    } else {
      s.aiStuckTimer = 0;
      s.aiLastX = s.x;
      s.aiLastY = s.y;
    }
    if (s.aiStuckTimer > 0.55) {
      s.aiStuckTimer = 0;
      s.aiPath = [];
      s.aiTargetRoomId = null;
    }

    const isRevived = (s.reviveCount || 0) > 0;
    const canClaimRoom = (r) => {
      if (!this.roomHasFreeBed(r)) return false;
      if (r.doorBroken && !isRevived) return false;
      return true;
    };
    let targetRoom = this.getRoom(s.aiTargetRoomId);
    if (!targetRoom || !canClaimRoom(targetRoom)) {
      const candidates = [];
      for (const r of this.rooms) {
        if (!canClaimRoom(r)) continue;
        const fb = this.getRoomFreeBed(r, s.x, s.y) || r.beds[0];
        const bc = tileCenter(fb.tx, fb.ty);
        candidates.push({ r, fb, d: dist(s.x, s.y, bc.x, bc.y) + (r.doorBroken ? 120 : 0) });
      }
      candidates.sort((a, b) => a.d - b.d);
      targetRoom = null;
      s.aiPath = [];
      for (const c of candidates) {
        const path = this.findPath(curTx, curTy, c.fb.tx, c.fb.ty, 'sleeper', s.id);
        if (path.length > 0 || (curTx === c.fb.tx && curTy === c.fb.ty)) {
          targetRoom = c.r;
          s.aiTargetRoomId = c.r.id;
          s.aiPath = path;
          break;
        }
      }
      if (!targetRoom) {
        s.aiTargetRoomId = null;
        // No intact empty room left: move away from Hunter along hallways instead of freezing
        if (s.aiPath.length === 0) {
          const nearH = this.getNearestLivingHunter(s.x, s.y, false)?.hunter || this.hunter;
          const fleeTarget = DROP_SPAWN_TILES
            .slice()
            .sort((a, b) => dist(nearH.x, nearH.y, b.tx * TILE_SIZE, b.ty * TILE_SIZE) - dist(nearH.x, nearH.y, a.tx * TILE_SIZE, a.ty * TILE_SIZE))[0];
          if (fleeTarget) {
            s.aiPath = this.findPath(curTx, curTy, fleeTarget.tx, fleeTarget.ty, 'sleeper', s.id);
          }
        }
      }
    }

    const targetBed = targetRoom ? (this.getRoomFreeBed(targetRoom, s.x, s.y) || targetRoom.beds[0]) : null;
    if (targetRoom && targetBed && s.aiPath.length === 0) {
      s.aiPath = this.findPath(curTx, curTy, targetBed.tx, targetBed.ty, 'sleeper', s.id);
    }

    if (s.aiPath.length > 0) {
      const next = s.aiPath[0];
      const nc = tileCenter(next.tx, next.ty);
      if (dist(s.x, s.y, nc.x, nc.y) < 10) {
        s.aiPath.shift();
      } else {
        this.moveEntity(s, nc.x - s.x, nc.y - s.y, s.speed, dt, 'sleeper');
      }
    } else if (targetRoom && targetBed) {
      const bc = tileCenter(targetBed.tx, targetBed.ty);
      this.moveEntity(s, bc.x - s.x, bc.y - s.y, s.speed, dt, 'sleeper');
    }
  }

  updateAiSleeperEconomy(s, dt) {
    s.aiThinkCd -= dt;
    if (s.aiThinkCd > 0) return;
    const aiDiff = s.aiDifficulty || this.aiDifficulty;
    // Human-like decision cadence (strictly 1 action per cycle, routed through handleCommand)
    const baseCd = aiDiff === 'hard' ? 1.45 : 2.15;
    s.aiThinkCd = baseCd + Math.random() * (aiDiff === 'hard' ? 0.75 : 1.05);

    const room = this.getRoom(s.roomId);
    if (!room) return;
    if (room.doorBroken) {
      if ((room.doorRebuildCd || 0) <= 0) {
        this.handleCommand(s.id, { type: 'upgradeDoor' });
      }
      return;
    }

    const dc = tileCenter(room.door[0], room.door[1]);
    const doorRatio = room.doorHp / Math.max(1, room.doorMaxHp);
    // Only react to Hunter when actually close/visible outside door or actively damaging door
    const hunterVisible = this.phase === 'hunt' && (
      this.hunters.some(h => h.alive && !h.locked && dist(h.x, h.y, dc.x, dc.y) < 3.5 * TILE_SIZE) || doorRatio < 0.92
    );

    // Normal-difficulty bots occasionally hesitate / save resources like real players
    if (aiDiff !== 'hard' && !hunterVisible && Math.random() < 0.22) {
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

    const myBed = this.getSleeperBed(room, s.id) || room.beds[0];
    const findEmptyTile = (preferNearDoor = false) => {
      const candidates = [];
      for (const { tx: x, ty: y } of getRoomInteriorTiles(room)) {
        if (this.isBedTile(room, x, y)) continue;
        if (!room.buildings[`${x},${y}`]) {
          const d = Math.hypot(x - room.door[0], y - room.door[1]);
          candidates.push({ tx: x, ty: y, d });
        }
      }
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => preferNearDoor ? a.d - b.d : b.d - a.d);
      return candidates[0];
    };

    const desiredTurrets = hunterVisible ? (aiDiff === 'hard' ? 4 : 3) : (room.bedLv >= 4 ? 3 : 2);
    if (turrets.length < desiredTurrets) {
      const tile = findEmptyTile(true);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'turret' }).ok) return;
    }

    if (hunterVisible && turrets.length > 0) {
      turrets.sort((a, b) => a.lv - b.lv);
      if (this.handleCommand(s.id, { type: 'upgradeBuilding', tx: turrets[0].tx, ty: turrets[0].ty }).ok) return;
    }

    const nextBed = BED_LEVELS[myBed.bedLv + 1];
    if (nextBed) {
      if (room.doorLv < nextBed.reqDoor) {
        if (this.handleCommand(s.id, { type: 'upgradeDoor' }).ok) return;
      } else {
        if (this.handleCommand(s.id, { type: 'upgradeBed' }).ok) return;
      }
    }

    const maxConsoles = aiDiff === 'hard' ? 2 : 1;
    if (room.bedLv >= 4 && consoles.length < maxConsoles) {
      const tile = findEmptyTile(false);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'console' }).ok) return;
    }
    if (consoles.length > 0 && s.gold >= 500) {
      consoles.sort((a, b) => a.lv - b.lv);
      if (consoles[0].lv < 3 && this.handleCommand(s.id, { type: 'upgradeBuilding', tx: consoles[0].tx, ty: consoles[0].ty }).ok) return;
    }
    const maxRepairs = aiDiff === 'hard' ? 2 : 1;
    if (repairs.length < maxRepairs && s.power >= REPAIR_LEVELS[1].costPower) {
      const tile = findEmptyTile(false);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'repair' }).ok) return;
    }
    if (mines.length < 1 && s.power >= MINE_LEVELS[1].costPower) {
      const tile = findEmptyTile(false);
      if (tile && this.handleCommand(s.id, { type: 'build', tx: tile.tx, ty: tile.ty, bType: 'mine' }).ok) return;
    }
    if (s.power >= 80) {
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
  updateAiHunter(h, dt, moveSpeed) {
    const hDiff = h.aiDifficulty || this.aiDifficulty;
    const isHardH = hDiff === 'hard';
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

    // Grab visible nearby hallway equipment drop within realistic viewport range
    let nearDrop = null, nearDropD = (isHardH ? 7.2 : 4.8) * TILE_SIZE;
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
      if (!s.alive || s.invulnTimer > 0) continue;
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

    const targetInvalid = !targetRoom || !this.roomHasLivingOwner(targetRoom) || targetRoom.doorBroken;
    const stalledOnStrongDoor = targetRoom && h.aiDoorTimer > 11.0 && (targetRoom.doorHp / Math.max(1, targetRoom.doorMaxHp)) > 0.65;
    const maxEngageExceeded = h.aiDoorTimer > 18;

    if (targetInvalid || stalledOnStrongDoor || maxEngageExceeded) {
      if (targetRoom && !targetInvalid && (stalledOnStrongDoor || maxEngageExceeded)) {
        h.aiRoomCooldowns[targetRoom.id] = 20;
      }
      const occupied = this.rooms.filter(r => this.roomHasLivingOwner(r) && !r.doorBroken);
      if (occupied.length > 0) {
        const scoreRoom = (r) => {
          const dc = tileCenter(r.door[0], r.door[1]);
          const travel = dist(h.x, h.y, dc.x, dc.y);
          const hpRatio = r.doorHp / Math.max(1, r.doorMaxHp);
          const toughness = r.doorLv * 90 + hpRatio * 220;
          const finishBonus = hpRatio < 0.42 ? -360 : 0;
          const cdPenalty = (h.aiRoomCooldowns[r.id] || 0) * 90;
          // In Duo Hunter mode, prefer splitting targets from partner hunter unless finishing a low-HP door
          const partnerOnRoom = this.hunters.some(o => o.id !== h.id && o.alive && o.aiTargetRoomId === r.id);
          const splitPenalty = (partnerOnRoom && hpRatio > 0.45) ? 420 : 0;
          let modeBias = 0;
          if (this.modeState?.kind === 'chaos_royale') {
            if (this.modeState.lureTimer > 0 && this.modeState.lureRoomId === r.id) modeBias -= 1800;
            else if (this.modeState.bountyRoomId === r.id) modeBias -= 520;
          } else if (this.modeState?.kind === 'traitor') {
            if (this.modeState.lureTimer > 0 && this.modeState.lureRoomId === r.id) modeBias -= 1600;
            if (!this.modeState.exposed && r.ownerId === this.modeState.traitorId) modeBias += 1400;
          } else if (this.modeState?.kind === 'gold_rush') {
            if (this.modeState.richestRoomId === r.id) modeBias -= 650;
          }
          const jitter = (Math.random() - 0.5) * (isHardH ? 90 : 180);
          return travel * 0.65 + toughness + cdPenalty + finishBonus + splitPenalty + modeBias + jitter;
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
      h.aiThinkCd = isHardH ? (0.72 + Math.random() * 0.35) : (1.15 + Math.random() * 0.65);
      if (h.siphonCd <= 0 && h.hp / h.maxHp < 0.62) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'blood_siphon' });
      } else if (h.frenzyCd <= 0 && targetRoom.doorHp > h.atk * 2.5) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'frenzy' });
      } else if (h.cloneCd <= 0 && this.clones.length === 0) {
        this.handleCommand(h.id, { type: 'hunterSkill', skill: 'clone' });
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


  // ---- Special Mode Mechanics (Traitor / Chaos Royale / Blitz Box) ----
  updateModeMechanics(dt) {
    if (!this.modeState || this.phase === 'ended') return;
    const ms = this.modeState;

    if (ms.kind === 'traitor') {
      if (ms.blackoutTimer > 0) ms.blackoutTimer = Math.max(0, ms.blackoutTimer - dt);
      if (ms.feedCd > 0) ms.feedCd = Math.max(0, ms.feedCd - dt);
      if (ms.blackoutCd > 0) ms.blackoutCd = Math.max(0, ms.blackoutCd - dt);
      if (ms.lureTimer > 0) {
        ms.lureTimer = Math.max(0, ms.lureTimer - dt);
        if (ms.lureTimer <= 0) ms.lureRoomId = null;
      }
      for (const pid of Object.keys(ms.accuseCdByPlayer)) {
        ms.accuseCdByPlayer[pid] -= dt;
        if (ms.accuseCdByPlayer[pid] <= 0) delete ms.accuseCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        ms.aiActionCd -= dt;
        if (ms.aiActionCd <= 0) {
          ms.aiActionCd = 8 + Math.random() * 6;
          const traitor = this.getSleeper(ms.traitorId);
          if (traitor && traitor.alive && traitor.isAI && !ms.awakened) {
            if ((this.elapsed >= TRAITOR_AWAKEN_TIME + 20 || ms.exposed) && Math.random() < 0.65) {
              this.castTraitorAwaken(traitor);
            } else if (ms.blackoutCd <= 0 && (traitor.power >= 25 || traitor.gold >= 50) && Math.random() < 0.55) {
              this.castTraitorBlackout(traitor);
            } else if (ms.feedCd <= 0 && traitor.gold >= 40) {
              this.castTraitorFeed(traitor, null);
            }
          }
          // AI loyal sleepers occasionally cast suspicion votes after sabotages
          if (!ms.exposed && !ms.awakened && this.elapsed > 45 && Math.random() < 0.35) {
            const aiLoyal = this.sleepers.filter(s => s.alive && s.isAI && s.id !== ms.traitorId && !ms.accuseCdByPlayer[s.id]);
            if (aiLoyal.length > 0) {
              const voter = aiLoyal[Math.floor(Math.random() * aiLoyal.length)];
              const living = this.sleepers.filter(s => s.alive && s.id !== voter.id);
              if (living.length > 0) {
                const suspect = (Math.random() < 0.58 && traitor && traitor.alive) ? traitor : living[Math.floor(Math.random() * living.length)];
                this.castTraitorAccuse(voter, suspect.id);
              }
            }
          }
        }
      }
    } else if (ms.kind === 'chaos_royale') {
      if (ms.lureTimer > 0) {
        ms.lureTimer = Math.max(0, ms.lureTimer - dt);
        if (ms.lureTimer <= 0) { ms.lureRoomId = null; ms.lureByName = ''; }
      }
      if (ms.activeEvent) {
        ms.activeEvent.ttl -= dt;
        if (ms.activeEvent.ttl <= 0) ms.activeEvent = null;
      }
      for (const pid of Object.keys(ms.lureCdByPlayer)) {
        ms.lureCdByPlayer[pid] -= dt;
        if (ms.lureCdByPlayer[pid] <= 0) delete ms.lureCdByPlayer[pid];
      }
      for (const pid of Object.keys(ms.siphonCdByPlayer)) {
        ms.siphonCdByPlayer[pid] -= dt;
        if (ms.siphonCdByPlayer[pid] <= 0) delete ms.siphonCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        ms.bountyTimer -= dt;
        if (ms.bountyTimer <= 0) {
          ms.bountyTimer = CHAOS_BOUNTY_INTERVAL;
          const sleeping = this.sleepers.filter(s => s.alive && s.state === 'sleeping' && s.roomId !== null);
          if (sleeping.length > 0) {
            sleeping.sort((a, b) => (b.gold + b.power * 3) - (a.gold + a.power * 3));
            const top = sleeping[0];
            ms.bountyRoomId = top.roomId;
            const room = this.getRoom(top.roomId);
            this.pushEvent('chaosBounty', {
              roomId: top.roomId,
              roomName: room ? room.name : '',
              ownerName: top.name,
            });
          }
        }
        ms.rouletteTimer -= dt;
        if (ms.rouletteTimer <= 0) {
          ms.rouletteTimer = CHAOS_ROULETTE_INTERVAL;
          this.triggerChaosRoulette();
        }
        ms.aiChaosCd -= dt;
        if (ms.aiChaosCd <= 0) {
          ms.aiChaosCd = 9 + Math.random() * 6;
          const aiSleepers = this.sleepers.filter(s => s.alive && s.isAI && s.state === 'sleeping');
          if (aiSleepers.length > 0) {
            const actor = aiSleepers[Math.floor(Math.random() * aiSleepers.length)];
            if (actor.gold >= CHAOS_LURE_COST_GOLD + 40 && !ms.lureCdByPlayer[actor.id] && Math.random() < 0.55) {
              this.castChaosLure(actor, null);
            } else if (actor.power >= CHAOS_SIPHON_COST_POWER + 20 && !ms.siphonCdByPlayer[actor.id]) {
              this.castChaosSiphon(actor, null);
            }
          }
        }
            }
    } else if (ms.kind === 'infection') {
      if (ms.surgeTimer > 0) ms.surgeTimer = Math.max(0, ms.surgeTimer - dt);
      for (const pid of Object.keys(ms.flareCdByPlayer)) {
        ms.flareCdByPlayer[pid] -= dt;
        if (ms.flareCdByPlayer[pid] <= 0) delete ms.flareCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        ms.dawnRemain = Math.max(0, ms.dawnRemain - dt);
        if (ms.dawnRemain <= 0) {
          const living = this.sleepers.filter(x => x.alive);
          if (living.length > 0) {
            this.phase = 'ended';
            this.winner = 'sleepers';
            this.winReason = `黎明到達，${living.length} 名倖存者成功撐過 180 秒感染圍攻。`;
            this.pushEvent('infectionDawnWin', { count: living.length });
          }
        }
      }
    } else if (ms.kind === 'bounty_boss') {
      if (ms.hornTimer > 0) ms.hornTimer = Math.max(0, ms.hornTimer - dt);
      for (const pid of Object.keys(ms.supplyCdByPlayer)) {
        ms.supplyCdByPlayer[pid] -= dt;
        if (ms.supplyCdByPlayer[pid] <= 0) delete ms.supplyCdByPlayer[pid];
      }
      for (const pid of Object.keys(ms.hornCdByPlayer)) {
        ms.hornCdByPlayer[pid] -= dt;
        if (ms.hornCdByPlayer[pid] <= 0) delete ms.hornCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        ms.aiCoopCd -= dt;
        if (ms.aiCoopCd <= 0) {
          ms.aiCoopCd = 10 + Math.random() * 6;
          const aiSleepers = this.sleepers.filter(s => s.alive && s.isAI && s.state === 'sleeping');
          if (aiSleepers.length > 0) {
            const actor = aiSleepers[Math.floor(Math.random() * aiSleepers.length)];
            if (actor.power >= RAID_HORN_COST_POWER + 15 && !ms.hornCdByPlayer[actor.id] && ms.hornTimer <= 0) {
              this.castRaidHorn(actor);
            } else if (actor.gold >= RAID_SUPPLY_COST_GOLD + 60 && !ms.supplyCdByPlayer[actor.id]) {
              this.castRaidSupply(actor);
            }
          }
        }
      }
    } else if (ms.kind === 'swap_curse') {
      for (const pid of Object.keys(ms.anchorCdByPlayer)) {
        ms.anchorCdByPlayer[pid] -= dt;
        if (ms.anchorCdByPlayer[pid] <= 0) delete ms.anchorCdByPlayer[pid];
      }
      for (const pid of Object.keys(ms.forceCdByPlayer)) {
        ms.forceCdByPlayer[pid] -= dt;
        if (ms.forceCdByPlayer[pid] <= 0) delete ms.forceCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        ms.swapRemain -= dt;
        if (ms.swapRemain <= 0) {
          ms.swapRemain = SWAP_INTERVAL;
          this.performSoulSwap();
        }
        ms.aiSwapCd -= dt;
        if (ms.aiSwapCd <= 0) {
          ms.aiSwapCd = 11 + Math.random() * 6;
          const aiSleepers = this.sleepers.filter(s => s.alive && s.isAI && s.state === 'sleeping');
          for (const actor of aiSleepers) {
            const r = actor.roomId !== null ? this.getRoom(actor.roomId) : null;
            if (r && r.doorHp / Math.max(1, r.doorMaxHp) < 0.45 && actor.power >= SWAP_FORCE_COST_POWER && !ms.forceCdByPlayer[actor.id]) {
              this.castSwapForce(actor);
              break;
            }
          }
        }
      }
    } else if (ms.kind === 'blood_eclipse') {
      if (ms.overloadTimer > 0) ms.overloadTimer = Math.max(0, ms.overloadTimer - dt);
      for (const pid of Object.keys(ms.dropCdByPlayer)) {
        ms.dropCdByPlayer[pid] -= dt;
        if (ms.dropCdByPlayer[pid] <= 0) delete ms.dropCdByPlayer[pid];
      }
      for (const pid of Object.keys(ms.overloadCdByPlayer)) {
        ms.overloadCdByPlayer[pid] -= dt;
        if (ms.overloadCdByPlayer[pid] <= 0) delete ms.overloadCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        if (ms.waveRestTimer > 0) {
          ms.waveRestTimer = Math.max(0, ms.waveRestTimer - dt);
          if (ms.waveRestTimer <= 0) {
            ms.wave++;
            this.spawnEclipseWave(ms.wave);
          }
        }
        ms.aiCoopCd -= dt;
        if (ms.aiCoopCd <= 0) {
          ms.aiCoopCd = 10 + Math.random() * 6;
          const aiSleepers = this.sleepers.filter(s => s.alive && s.isAI && s.state === 'sleeping');
          if (aiSleepers.length > 0 && ms.waveRestTimer <= 0) {
            const actor = aiSleepers[Math.floor(Math.random() * aiSleepers.length)];
            if (actor.power >= ECLIPSE_OVERLOAD_COST_POWER + 15 && !ms.overloadCdByPlayer[actor.id] && ms.overloadTimer <= 0) {
              this.castEclipseOverload(actor);
            } else if (actor.gold >= ECLIPSE_DROP_COST_GOLD + 60 && !ms.dropCdByPlayer[actor.id]) {
              this.castEclipseDrop(actor);
            }
          }
        }
      }
    } else if (ms.kind === 'gold_rush') {
      for (const pid of Object.keys(ms.boostTimerByPlayer)) {
        ms.boostTimerByPlayer[pid] -= dt;
        if (ms.boostTimerByPlayer[pid] <= 0) delete ms.boostTimerByPlayer[pid];
      }
      for (const pid of Object.keys(ms.freezeTimerByPlayer)) {
        ms.freezeTimerByPlayer[pid] -= dt;
        if (ms.freezeTimerByPlayer[pid] <= 0) delete ms.freezeTimerByPlayer[pid];
      }
      for (const pid of Object.keys(ms.boostCdByPlayer)) {
        ms.boostCdByPlayer[pid] -= dt;
        if (ms.boostCdByPlayer[pid] <= 0) delete ms.boostCdByPlayer[pid];
      }
      for (const pid of Object.keys(ms.freezeCdByPlayer)) {
        ms.freezeCdByPlayer[pid] -= dt;
        if (ms.freezeCdByPlayer[pid] <= 0) delete ms.freezeCdByPlayer[pid];
      }
      // Track current #1 wealth room so Hunter prioritizes attacking the leader
      let topSleeper = null;
      let topW = -1;
      for (const s of this.sleepers) {
        if (!s.alive || s.roomId === null) continue;
        const w = ms.wealthByPlayer[s.id] || 0;
        if (w > topW) { topW = w; topSleeper = s; }
      }
      ms.richestRoomId = topSleeper ? topSleeper.roomId : null;
      if (this.phase === 'hunt') {
        ms.aiGoldCd -= dt;
        if (ms.aiGoldCd <= 0) {
          ms.aiGoldCd = 9 + Math.random() * 6;
          const aiSleepers = this.sleepers.filter(s => s.alive && s.isAI && s.state === 'sleeping');
          if (aiSleepers.length > 0) {
            const actor = aiSleepers[Math.floor(Math.random() * aiSleepers.length)];
            if (actor.power >= GOLD_RUSH_FREEZE_COST_POWER + 15 && !ms.freezeCdByPlayer[actor.id] && topSleeper && topSleeper.id !== actor.id) {
              this.castGoldRushFreeze(actor);
            } else if (actor.gold >= GOLD_RUSH_BOOST_COST_GOLD + 60 && !ms.boostCdByPlayer[actor.id]) {
              this.castGoldRushBoost(actor);
            }
          }
        }
      }
    } else if (ms.kind === 'iron_fortress') {
      if (ms.assaultTimer > 0) ms.assaultTimer = Math.max(0, ms.assaultTimer - dt);
      for (const pid of Object.keys(ms.fortifyCdByPlayer)) {
        ms.fortifyCdByPlayer[pid] -= dt;
        if (ms.fortifyCdByPlayer[pid] <= 0) delete ms.fortifyCdByPlayer[pid];
      }
      for (const pid of Object.keys(ms.assaultCdByPlayer)) {
        ms.assaultCdByPlayer[pid] -= dt;
        if (ms.assaultCdByPlayer[pid] <= 0) delete ms.assaultCdByPlayer[pid];
      }
      if (this.phase === 'hunt') {
        ms.aiActCd -= dt;
        if (ms.aiActCd <= 0) {
          ms.aiActCd = 10 + Math.random() * 5;
          const aiS = this.sleepers.find(s => s.alive && s.isAI && s.state === 'sleeping' && s.roomId !== null);
          if (aiS && !ms.fortifyCdByPlayer[aiS.id] && aiS.gold >= FORTRESS_FORTIFY_COST_GOLD + 50) {
            const r = this.getRoom(aiS.roomId);
            if (r && !r.doorBroken && r.doorHp / Math.max(1, r.doorMaxHp) < 0.7) {
              this.castFortressFortify(aiS);
            }
          }
          const aiH = this.hunters.find(h => h.alive && h.isAI && !h.locked && !ms.assaultCdByPlayer[h.id]);
          if (aiH && ms.assaultTimer <= 0) {
            this.castFortressAssault(aiH);
          }
        }
      }
    }
  }

  castTraitorFeed(s, targetRoomId = null) {
    if (!this.modeState || this.modeState.kind !== 'traitor') return { ok: false, reason: '非血月內鬼模式' };
    if (s.id !== this.modeState.traitorId) return { ok: false, reason: '僅內鬼可使用此技能' };
    if (this.phase !== 'hunt') return { ok: false, reason: '獵夢者尚未出動' };
    if (this.modeState.feedCd > 0) return { ok: false, reason: `飼鬼冷卻中（${Math.ceil(this.modeState.feedCd)}s）` };
    if (!this.spendResources(s, 40, 0)) return { ok: false, reason: '需要 40 金幣執行飼鬼' };

    this.modeState.feedCd = TRAITOR_FEED_CD;
    const h = this.getLivingHunters()[0];
    if (h) {
      this.grantHunterXp(95, h);
      h.frenzyTimer = Math.max(h.frenzyTimer, 5.0);
    }
    // Redirect hunter to chosen or richest loyal room
    let chosenRoom = targetRoomId != null ? this.getRoom(Number(targetRoomId)) : null;
    if (!chosenRoom || !this.roomHasLivingOwner(chosenRoom) || chosenRoom.ownerId === s.id) {
      const rivals = this.sleepers.filter(x => x.alive && x.id !== s.id && x.roomId !== null);
      rivals.sort((a, b) => (b.gold + b.power * 2) - (a.gold + a.power * 2));
      if (rivals.length > 0) chosenRoom = this.getRoom(rivals[0].roomId);
    }
    if (chosenRoom) {
      this.modeState.lureRoomId = chosenRoom.id;
      this.modeState.lureTimer = 12.0;
      if (h) { h.aiTargetRoomId = chosenRoom.id; h.aiPath = []; h.aiDoorTimer = 0; }
    }
    if (!this.modeState.exposed) this.addResources(s, 60, 0);
    this.pushEvent('traitorSabotage', {
      kind: 'feed',
      roomId: chosenRoom ? chosenRoom.id : null,
      roomName: chosenRoom ? chosenRoom.name : '',
      msg: '有人暗中強化了獵夢者，獵夢者獲得經驗與狂暴狀態。',
    });
    return { ok: true };
  }

  castTraitorBlackout(s) {
    if (!this.modeState || this.modeState.kind !== 'traitor') return { ok: false, reason: '非血月內鬼模式' };
    if (s.id !== this.modeState.traitorId) return { ok: false, reason: '僅內鬼可使用此技能' };
    if (this.phase !== 'hunt') return { ok: false, reason: '獵夢者尚未出動' };
    if (this.modeState.blackoutCd > 0) return { ok: false, reason: `拉閘斷電冷卻中（${Math.ceil(this.modeState.blackoutCd)}s）` };
    if (!this.spendResources(s, 0, 25) && !this.spendResources(s, 50, 0)) {
      return { ok: false, reason: '需要 25 電力或 50 金幣拉閘斷電' };
    }
    this.modeState.blackoutCd = TRAITOR_BLACKOUT_CD;
    this.modeState.blackoutTimer = 6.0;
    this.pushEvent('traitorSabotage', {
      kind: 'blackout',
      msg: '全場斷電 6 秒：忠誠宿友炮台攻速 -55%，暫時無法緊急維修。',
    });
    return { ok: true };
  }

  castTraitorAwaken(s) {
    if (!this.modeState || this.modeState.kind !== 'traitor') return { ok: false, reason: '非血月內鬼模式' };
    if (s.id !== this.modeState.traitorId) return { ok: false, reason: '僅內鬼可血月現形' };
    if (this.modeState.awakened) return { ok: false, reason: '已經血月現形' };
    if (!this.modeState.exposed && this.elapsed < TRAITOR_AWAKEN_TIME) {
      return { ok: false, reason: `血月現形尚未解鎖（剩餘 ${Math.ceil(TRAITOR_AWAKEN_TIME - this.elapsed)}s）` };
    }
    this.modeState.awakened = true;
    this.modeState.exposed = true;
    // Remove traitor from sleeper bed and spawn as a full second Hunter!
    if (s.roomId !== null) {
      const r = this.getRoom(s.roomId);
      if (r) {
        for (const b of r.beds) if (b.ownerId === s.id) b.ownerId = null;
        this.syncRoomMeta(r);
      }
    }
    const spawnPos = this.findNearestWalkablePos(s.x, s.y, 'hunter');
    s.alive = false;
    s.state = 'awakened';

    const refLv = Math.max(3, this.hunter ? this.hunter.lv : 3);
    const spec = getHunterLevelSpec(refLv);
    const newHunter = {
      id: s.id,
      name: `${s.name}·血月叛徒`,
      isAI: s.isAI,
      aiDifficulty: 'hard',
      spawnIdx: 0,
      alive: true,
      locked: false,
      x: spawnPos.x,
      y: spawnPos.y,
      facing: s.facing || Math.PI / 2,
      lv: refLv,
      xp: 0,
      xpNext: spec.xpNext,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      atk: spec.atk,
      speed: spec.speed,
      buffs: {
        axe: 1, amulet: 0, armor: 1, hourglass: 0, boots: 1,
        vamp_fang: 0, iron_cloak: 0, corrode_claw: 0, soul_lantern: 0, blink_charm: 0, thunder_core: 0,
      },
      atkCd: 0, hitCount: 0, lastDamageTime: -99,
      frenzyTimer: 4.0, frenzyCd: 0, shockCd: 0, shadowTimer: 0, shadowCd: 0,
      siphonTimer: 0, siphonCd: 0, cloneCd: 0,
      stunTimer: 0, rootTimer: 0, slowTimer: 0, noHealTimer: 0,
      healing: false, healTickTimer: 0, kills: 0,
      inputDx: 0, inputDy: 0, moveTarget: null,
      aiMode: 'hunt', aiTargetRoomId: null, aiPath: [], aiThinkCd: 0.4,
      aiDoorTimer: 0, aiDoorStartHp: 0, aiRoomCooldowns: {},
    };
    this.hunters.push(newHunter);
    this.pushEvent('traitorAwaken', {
      traitorId: s.id,
      name: s.name,
      lv: refLv,
      x: newHunter.x,
      y: newHunter.y,
    });
    return { ok: true };
  }

  castTraitorAccuse(s, targetId) {
    if (!this.modeState || this.modeState.kind !== 'traitor') return { ok: false, reason: '非血月內鬼模式' };
    if (this.modeState.exposed || this.modeState.awakened) return { ok: false, reason: '內鬼身分已揭露' };
    if (s.id === this.modeState.traitorId) return { ok: false, reason: '內鬼無法發起公審投票' };
    if ((this.modeState.accuseCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `投票冷卻中（${Math.ceil(this.modeState.accuseCdByPlayer[s.id])}s）` };
    }
    const target = this.getSleeper(targetId);
    if (!target || !target.alive || target.id === s.id) return { ok: false, reason: '無效舉報對象' };

    this.modeState.votes[s.id] = target.id;
    this.modeState.accuseCdByPlayer[s.id] = TRAITOR_ACCUSE_CD;

    // Tally votes
    const counts = {};
    for (const tid of Object.values(this.modeState.votes)) {
      counts[tid] = (counts[tid] || 0) + 1;
    }
    const livingLoyal = this.sleepers.filter(x => x.alive && x.id !== this.modeState.traitorId).length;
    const needed = Math.max(2, Math.ceil(livingLoyal * 0.5));
    const currentVotes = counts[target.id] || 0;

    this.pushEvent('traitorVote', {
      voterName: s.name,
      targetId: target.id,
      targetName: target.name,
      votes: currentVotes,
      needed,
    });

    if (currentVotes >= needed) {
      this.modeState.votes = {};
      if (target.id === this.modeState.traitorId) {
        this.modeState.exposed = true;
        for (const loyal of this.sleepers) {
          if (loyal.alive && loyal.id !== target.id) this.addResources(loyal, 120, 0);
        }
        this.pushEvent('traitorExposed', {
          traitorId: target.id,
          name: target.name,
          msg: `公審成功：「${target.name}」就是內鬼，全體忠誠宿友獲得 120 金。`,
        });
      } else {
        // False accusation penalty!
        this.spendResources(s, Math.floor(s.gold * 0.35), 0);
        const h = this.getLivingHunters()[0];
        if (h) this.grantHunterXp(80, h);
        this.pushEvent('traitorFalseVote', {
          targetName: target.name,
          msg: `公審錯誤：「${target.name}」是清白的，獵夢者獲得 80 經驗。`,
        });
      }
    }
    return { ok: true };
  }

  triggerChaosRoulette() {
    if (!this.modeState || this.modeState.kind !== 'chaos_royale') return;
    const pool = [
      { id: 'econ_surge', name: '狂暴印鈔', desc: '全場金幣 ×3、電力 ×2，持續 12 秒！', dur: 12 },
      { id: 'robin_hood', name: '劫富濟貧', desc: '最富宿友 30% 金幣空投給最窮宿友！', dur: 6 },
      { id: 'blood_frenzy', name: '宿管暴走', desc: '獵夢者全屬性狂暴加速 10 秒！', dur: 10 },
      { id: 'half_door', name: '裝修補貼', desc: '全體倖存宿友立即獲得 150 金裝修補貼！', dur: 6 },
      { id: 'freeze_hunter', name: '宿舍停暖', desc: '獵夢者遭到極寒冰封定身 5 秒！', dur: 5 },
      { id: 'phantom_raid', name: '幽靈空降', desc: '走廊召喚 1 隻獵夢者分身虛影突襲！', dur: 10 },
    ];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    this.modeState.activeEvent = { id: pick.id, name: pick.name, desc: pick.desc, ttl: pick.dur };

    const living = this.sleepers.filter(s => s.alive);
    if (pick.id === 'robin_hood' && living.length >= 2) {
      living.sort((a, b) => b.gold - a.gold);
      const rich = living[0], poor = living[living.length - 1];
      const amt = Math.min(500, Math.floor(rich.gold * 0.30));
      if (amt > 0) {
        this.spendResources(rich, amt, 0);
        this.addResources(poor, amt, 0);
      }
    } else if (pick.id === 'blood_frenzy') {
      for (const h of this.getLivingHunters()) h.frenzyTimer = Math.max(h.frenzyTimer, 10.0);
    } else if (pick.id === 'half_door') {
      for (const s of living) this.addResources(s, 150, 0);
    } else if (pick.id === 'freeze_hunter') {
      for (const h of this.getLivingHunters()) h.rootTimer = Math.max(h.rootTimer, 5.0);
    } else if (pick.id === 'phantom_raid') {
      const h = this.getLivingHunters()[0];
      if (h) {
        const maxHp = Math.max(80, Math.round(h.maxHp * 0.32));
        this.clones.push({
          id: `clone_${this.nextCloneId++}`,
          name: '混沌虛影',
          lv: h.lv, x: h.x, y: h.y, facing: 0,
          hp: maxHp, maxHp, atk: Math.max(12, Math.round(h.atk * 0.35)),
          speed: Math.max(100, Math.round(h.speed * 0.85)),
          ttl: 14, maxTtl: 14, atkCd: 0, aiTargetRoomId: null, aiPath: [], aiThinkCd: 0,
          combatLog: new Map(),
        });
      }
    }
    this.pushEvent('chaosRoulette', { id: pick.id, name: pick.name, desc: pick.desc });
  }

  castChaosLure(s, targetRoomId = null) {
    if (!this.modeState || this.modeState.kind !== 'chaos_royale') return { ok: false, reason: '非宿管大亂鬥模式' };
    if (this.phase !== 'hunt') return { ok: false, reason: '獵夢者尚未出動' };
    if ((this.modeState.lureCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `引鬼符冷卻中（${Math.ceil(this.modeState.lureCdByPlayer[s.id])}s）` };
    }
    let targetRoom = targetRoomId != null ? this.getRoom(Number(targetRoomId)) : null;
    if (!targetRoom || !this.roomHasLivingOwner(targetRoom) || targetRoom.id === s.roomId) {
      const rivals = this.sleepers.filter(x => x.alive && x.id !== s.id && x.roomId !== null);
      rivals.sort((a, b) => (b.gold + b.power * 2) - (a.gold + a.power * 2));
      if (rivals.length > 0) targetRoom = this.getRoom(rivals[0].roomId);
    }
    if (!targetRoom) return { ok: false, reason: '沒有可引導的對手房間' };
    if (!this.spendResources(s, CHAOS_LURE_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${CHAOS_LURE_COST_GOLD} 金幣施放引鬼符` };
    }
    this.modeState.lureCdByPlayer[s.id] = CHAOS_LURE_CD;
    this.modeState.lureRoomId = targetRoom.id;
    this.modeState.lureTimer = 14.0;
    this.modeState.lureByName = s.name;
    for (const h of this.getLivingHunters()) {
      h.aiTargetRoomId = targetRoom.id;
      h.aiPath = [];
      h.aiDoorTimer = 0;
    }
    this.pushEvent('chaosLure', {
      casterName: s.name,
      roomId: targetRoom.id,
      roomName: targetRoom.name,
    });
    return { ok: true };
  }

  castChaosSiphon(s, targetRoomId = null) {
    if (!this.modeState || this.modeState.kind !== 'chaos_royale') return { ok: false, reason: '非宿管大亂鬥模式' };
    if (this.phase !== 'hunt') return { ok: false, reason: '獵夢者尚未出動' };
    if ((this.modeState.siphonCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `偷電賊冷卻中（${Math.ceil(this.modeState.siphonCdByPlayer[s.id])}s）` };
    }
    let victim = null;
    if (targetRoomId != null) {
      const r = this.getRoom(Number(targetRoomId));
      if (r && r.id !== s.roomId) victim = this.getRoomPrimaryOwner(r);
    }
    if (!victim) {
      const rivals = this.sleepers.filter(x => x.alive && x.id !== s.id);
      rivals.sort((a, b) => b.gold - a.gold);
      victim = rivals[0] || null;
    }
    if (!victim) return { ok: false, reason: '沒有可竊取的對手' };
    if (!this.spendResources(s, 0, CHAOS_SIPHON_COST_POWER)) {
      return { ok: false, reason: `需要 ${CHAOS_SIPHON_COST_POWER} 電力施放偷電賊` };
    }
    this.modeState.siphonCdByPlayer[s.id] = CHAOS_SIPHON_CD;
    const stolen = clamp(Math.floor(victim.gold * 0.20), 25, 400);
    const actual = Math.min(victim.gold, stolen);
    if (actual > 0) {
      this.spendResources(victim, actual, 0);
      this.addResources(s, actual, 0);
    }
    const vRoom = victim.roomId !== null ? this.getRoom(victim.roomId) : null;
    if (vRoom) vRoom.repairJamTimer = 8.0;
    this.pushEvent('chaosSiphon', {
      casterName: s.name,
      victimName: victim.name,
      roomId: vRoom ? vRoom.id : null,
      stolen: actual,
    });
    return { ok: true };
  }


  castInfectionFlare(s) {
    if (!this.modeState || this.modeState.kind !== 'infection') return { ok: false, reason: '非屍潮感染模式' };
    if (this.phase !== 'hunt') return { ok: false, reason: '屍潮尚未開始' };
    if ((this.modeState.flareCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `聖光淨化冷卻中（${Math.ceil(this.modeState.flareCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, INFECTION_FLARE_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${INFECTION_FLARE_COST_GOLD} 金幣發射聖光淨化彈` };
    }
    this.modeState.flareCdByPlayer[s.id] = INFECTION_FLARE_CD;
    const room = s.roomId !== null ? this.getRoom(s.roomId) : null;
    const origin = room ? tileCenter(room.door[0], room.door[1]) : { x: s.x, y: s.y };
    let hitCount = 0;
    for (const h of this.getLivingHunters()) {
      if (dist(origin.x, origin.y, h.x, h.y) <= 7.5 * TILE_SIZE) {
        hitCount++;
        h.slowTimer = Math.max(h.slowTimer, 3.5);
        h.rootTimer = Math.max(h.rootTimer, 1.5);
        const dmg = Math.max(40, Math.floor(h.maxHp * 0.08));
        this.damageHunter(dmg, s.id, 'flare', h);
      }
    }
    this.pushEvent('infectionFlare', {
      casterName: s.name,
      hitCount,
      x: origin.x,
      y: origin.y,
    });
    return { ok: true };
  }

  triggerTitanPhase(phaseNum, h) {
    if (phaseNum === 2) {
      // Stun nearby turrets 3s + summon 2 Elite Phantoms
      for (const room of this.rooms) {
        for (const b of Object.values(room.buildings)) {
          if (b.type === 'turret') {
            const c = tileCenter(b.tx, b.ty);
            if (dist(h.x, h.y, c.x, c.y) <= 7.5 * TILE_SIZE) b.stunTimer = Math.max(b.stunTimer, 3.0);
          }
        }
      }
      for (let i = 0; i < 2; i++) {
        const maxHp = Math.max(120, Math.round(h.maxHp * 0.08));
        this.clones.push({
          id: `clone_${this.nextCloneId++}`,
          name: '泰坦護衛虛影',
          lv: h.lv, x: h.x + (i === 0 ? -24 : 24), y: h.y, facing: 0,
          hp: maxHp, maxHp, atk: Math.max(18, Math.round(h.atk * 0.35)),
          speed: Math.max(110, Math.round(h.speed * 0.9)),
          ttl: 18, maxTtl: 18, atkCd: 0, aiTargetRoomId: null, aiPath: [], aiThinkCd: 0,
          combatLog: new Map(),
        });
      }
      this.pushEvent('titanPhase', { phase: 2, msg: '宿管泰坦進入第二階段：癱瘓周圍炮台並召喚 2 名護衛虛影。' });
    } else if (phaseNum === 3) {
      h.frenzyTimer = Math.max(h.frenzyTimer, 12.0);
      h.atk = Math.round(h.atk * 1.20);
      this.pushEvent('titanPhase', { phase: 3, msg: '宿管泰坦進入第三階段：攻擊力 +20% 並觸發 12 秒狂暴。' });
    }
  }

  castRaidSupply(s) {
    if (!this.modeState || this.modeState.kind !== 'bounty_boss') return { ok: false, reason: '非巨獸討伐戰模式' };
    if ((this.modeState.supplyCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `支援空投冷卻中（${Math.ceil(this.modeState.supplyCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, RAID_SUPPLY_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${RAID_SUPPLY_COST_GOLD} 金幣發射支援空投` };
    }
    this.modeState.supplyCdByPlayer[s.id] = RAID_SUPPLY_CD;
    // Find living sleeping teammate with lowest door HP ratio (fallback to self)
    const candidates = this.sleepers.filter(x => x.alive && x.roomId !== null && x.id !== s.id);
    let target = s;
    let lowestRatio = 2.0;
    for (const c of candidates) {
      const r = this.getRoom(c.roomId);
      if (!r || r.doorBroken) continue;
      const ratio = r.doorHp / Math.max(1, r.doorMaxHp);
      if (ratio < lowestRatio) { lowestRatio = ratio; target = c; }
    }
    this.addResources(target, 80, 0);
    const tRoom = target.roomId !== null ? this.getRoom(target.roomId) : null;
    if (tRoom && !tRoom.doorBroken) {
      tRoom.doorHp = Math.min(tRoom.doorMaxHp, tRoom.doorHp + Math.ceil(tRoom.doorMaxHp * 0.28));
      this.markRoomDirty(tRoom);
    }
    this.pushEvent('raidSupply', {
      casterName: s.name,
      targetName: target.name,
      roomName: tRoom ? tRoom.name : '',
    });
    return { ok: true };
  }

  castRaidHorn(s) {
    if (!this.modeState || this.modeState.kind !== 'bounty_boss') return { ok: false, reason: '非巨獸討伐戰模式' };
    if ((this.modeState.hornCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `集火號角冷卻中（${Math.ceil(this.modeState.hornCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, 0, RAID_HORN_COST_POWER)) {
      return { ok: false, reason: `需要 ${RAID_HORN_COST_POWER} 電力吹響集火號角` };
    }
    this.modeState.hornCdByPlayer[s.id] = RAID_HORN_CD;
    this.modeState.hornTimer = Math.max(this.modeState.hornTimer, 7.0);
    this.pushEvent('raidHorn', { casterName: s.name });
    return { ok: true };
  }

  swapTwoSleepersRooms(a, b) {
    if (!a || !b || a.id === b.id || a.roomId === null || b.roomId === null) return false;
    const ra = this.getRoom(a.roomId);
    const rb = this.getRoom(b.roomId);
    if (!ra || !rb) return false;
    const bedA = this.getSleeperBed(ra, a.id) || ra.beds[0];
    const bedB = this.getSleeperBed(rb, b.id) || rb.beds[0];
    if (!bedA || !bedB) return false;

    // Swap bed ownership & coordinates
    bedA.ownerId = b.id;
    bedB.ownerId = a.id;
    a.roomId = rb.id;
    a.bedIdx = bedB.idx;
    const posB = tileCenter(bedB.tx, bedB.ty);
    a.x = posB.x; a.y = posB.y;

    b.roomId = ra.id;
    b.bedIdx = bedA.idx;
    const posA = tileCenter(bedA.tx, bedA.ty);
    b.x = posA.x; b.y = posA.y;

    this.syncRoomMeta(ra);
    this.syncRoomMeta(rb);
    return true;
  }

  performSoulSwap() {
    if (!this.modeState || this.modeState.kind !== 'swap_curse') return;
    const eligible = this.sleepers.filter(s =>
      s.alive && s.state === 'sleeping' && s.roomId !== null && !this.modeState.anchoredIds[s.id]
    );
    this.modeState.anchoredIds = {};
    if (eligible.length < 2) return;

    // Shuffle and perform cyclic shift so EVERY eligible sleeper guaranteed changes room!
    const shuffled = [...eligible].sort(() => Math.random() - 0.5);
    const roomSnapshots = shuffled.map(s => ({
      roomId: s.roomId,
      bedIdx: s.bedIdx,
    }));
    for (let i = 0; i < shuffled.length; i++) {
      const sleeper = shuffled[i];
      const nextSlot = roomSnapshots[(i + 1) % shuffled.length];
      const targetRoom = this.getRoom(nextSlot.roomId);
      if (!targetRoom) continue;
      const bed = targetRoom.beds[nextSlot.bedIdx || 0] || targetRoom.beds[0];
      bed.ownerId = sleeper.id;
      sleeper.roomId = targetRoom.id;
      sleeper.bedIdx = bed.idx;
      const pos = tileCenter(bed.tx, bed.ty);
      sleeper.x = pos.x;
      sleeper.y = pos.y;
    }
    for (const snap of roomSnapshots) {
      const r = this.getRoom(snap.roomId);
      if (r) this.syncRoomMeta(r);
    }
    this.modeState.swapCount++;
    this.pushEvent('soulSwap', {
      count: shuffled.length,
      swapNum: this.modeState.swapCount,
    });
  }

  castSwapAnchor(s) {
    if (!this.modeState || this.modeState.kind !== 'swap_curse') return { ok: false, reason: '非靈魂互換模式' };
    if (this.modeState.anchoredIds[s.id]) return { ok: false, reason: '已處於靈魂錨定狀態' };
    if ((this.modeState.anchorCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `靈魂錨定冷卻中（${Math.ceil(this.modeState.anchorCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, SWAP_ANCHOR_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${SWAP_ANCHOR_COST_GOLD} 金幣啟動靈魂錨定` };
    }
    this.modeState.anchorCdByPlayer[s.id] = SWAP_ANCHOR_CD;
    this.modeState.anchoredIds[s.id] = true;
    this.pushEvent('swapAnchor', { name: s.name });
    return { ok: true };
  }

  castSwapForce(s) {
    if (!this.modeState || this.modeState.kind !== 'swap_curse') return { ok: false, reason: '非靈魂互換模式' };
    if (s.state !== 'sleeping' || s.roomId === null) return { ok: false, reason: '需在宿舍床上才能強制換位' };
    if ((this.modeState.forceCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `強制換位冷卻中（${Math.ceil(this.modeState.forceCdByPlayer[s.id])}s）` };
    }
    const rivals = this.sleepers.filter(x =>
      x.alive && x.id !== s.id && x.state === 'sleeping' && x.roomId !== null && !this.modeState.anchoredIds[x.id]
    );
    if (rivals.length === 0) return { ok: false, reason: '目前無可互換的未錨定對手' };
    if (!this.spendResources(s, 0, SWAP_FORCE_COST_POWER)) {
      return { ok: false, reason: `需要 ${SWAP_FORCE_COST_POWER} 電力發動強制換位` };
    }
    this.modeState.forceCdByPlayer[s.id] = SWAP_FORCE_CD;
    // Pick rival with strongest door
    rivals.sort((a, b) => {
      const ra = this.getRoom(a.roomId), rb = this.getRoom(b.roomId);
      return ((rb?.doorLv || 0) * 1000 + (rb?.doorHp || 0)) - ((ra?.doorLv || 0) * 1000 + (ra?.doorHp || 0));
    });
    const target = rivals[0];
    this.swapTwoSleepersRooms(s, target);
    this.pushEvent('swapForce', { casterName: s.name, targetName: target.name });
    return { ok: true };
  }

  // ---- Blood Eclipse Waves (永夜守衛戰) ----
  spawnEclipseWave(waveNum) {
    const waveSpecs = [
      null,
      { count: 1, lv: 2, hpMult: 1.15, minions: 0, title: '永夜先鋒' },
      { count: 2, lv: 4, hpMult: 1.05, minions: 0, title: '永夜獵手' },
      { count: 2, lv: 6, hpMult: 1.15, minions: 2, title: '永夜精銳' },
      { count: 2, lv: 8, hpMult: 1.25, minions: 3, title: '永夜統領' },
      { count: 1, lv: 10, hpMult: 2.6, minions: 4, title: '永夜霸主' },
    ];
    const cfg = waveSpecs[Math.min(waveNum, waveSpecs.length - 1)] || waveSpecs[5];
    this.hunters = [];
    for (let i = 0; i < cfg.count; i++) {
      const sIdx = (waveNum + i * 2) % HUNTER_SPAWNS.length;
      const sp = HUNTER_SPAWNS[sIdx];
      const pos = tileCenter(sp.tx, sp.ty);
      const lvSpec = getHunterLevelSpec(cfg.lv);
      const maxHp = Math.round(lvSpec.maxHp * cfg.hpMult);
      this.hunters.push({
        id: `wave_${waveNum}_h_${i}`,
        name: cfg.count > 1 ? `${cfg.title}·${i === 0 ? '甲' : '乙'}` : cfg.title,
        isAI: true,
        aiDifficulty: 'hard',
        spawnIdx: sIdx,
        alive: true,
        locked: false,
        x: pos.x,
        y: pos.y,
        facing: Math.PI / 2,
        lv: cfg.lv,
        xp: 0,
        xpNext: lvSpec.xpNext,
        hp: maxHp,
        maxHp,
        atk: lvSpec.atk,
        speed: lvSpec.speed,
        buffs: {
          axe: 0, amulet: 0, armor: 0, hourglass: 0, boots: 0,
          vamp_fang: 0, iron_cloak: 0, corrode_claw: 0, soul_lantern: 0, blink_charm: 0, thunder_core: 0,
        },
        atkCd: 0, hitCount: 0, lastDamageTime: -99,
        frenzyTimer: 0, frenzyCd: 0, shockCd: 0, shadowTimer: 0, shadowCd: 0,
        siphonTimer: 0, siphonCd: 0, cloneCd: 0,
        stunTimer: 0, rootTimer: 0, slowTimer: 0, frostTimer: 0, noHealTimer: 0,
        healing: false, healTickTimer: 0, kills: 0,
        inputDx: 0, inputDy: 0, moveTarget: null,
        aiMode: 'hunt', aiTargetRoomId: null, aiPath: [], aiThinkCd: 0.3 + i * 0.2,
        aiDoorTimer: 0, aiDoorStartHp: 0, aiRoomCooldowns: {},
      });
    }
    this.hunter = this.hunters[0];
    for (let mi = 0; mi < cfg.minions; mi++) {
      const mSp = HUNTER_SPAWNS[(waveNum + mi) % HUNTER_SPAWNS.length];
      const mPos = tileCenter(mSp.tx, mSp.ty);
      const mLv = Math.max(1, cfg.lv - 2);
      const mSpec = getMinionLevelSpec(mLv);
      this.minions.push({
        id: this.nextMinionId++,
        sleeperId: null,
        baseName: `永夜侍從${mi + 1}`,
        isHuman: false,
        name: `永夜侍從${mi + 1}`,
        lv: mLv, xp: 0, xpNext: mSpec.xpNext,
        x: mPos.x, y: mPos.y, facing: Math.PI / 2,
        hp: mSpec.maxHp, maxHp: mSpec.maxHp, atk: mSpec.atk, speed: mSpec.speed,
        atkCd: 0, slowTimer: 0, frostTimer: 0, stunTimer: 0, hitCount: 0,
        inputDx: 0, inputDy: 0, moveTarget: null,
        aiTargetRoomId: null, aiPath: [], aiThinkCd: 0.3,
      });
    }
    this.pushEvent('eclipseWaveStart', { wave: waveNum, maxWaves: this.modeState.maxWaves, title: cfg.title, count: cfg.count, lv: cfg.lv });
  }

  castEclipseDrop(s) {
    if (!this.modeState || this.modeState.kind !== 'blood_eclipse') return { ok: false, reason: '非永夜守衛戰模式' };
    if ((this.modeState.dropCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `緊急空投冷卻中（${Math.ceil(this.modeState.dropCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, ECLIPSE_DROP_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${ECLIPSE_DROP_COST_GOLD} 金幣呼叫空投` };
    }
    this.modeState.dropCdByPlayer[s.id] = ECLIPSE_DROP_CD;
    const candidates = this.sleepers.filter(x => x.alive && x.roomId !== null);
    let target = s;
    let lowestRatio = 2.0;
    for (const c of candidates) {
      const r = this.getRoom(c.roomId);
      if (!r || r.doorBroken) continue;
      const ratio = r.doorHp / Math.max(1, r.doorMaxHp);
      if (ratio < lowestRatio) { lowestRatio = ratio; target = c; }
    }
    this.addResources(target, 70, 0);
    const tRoom = target.roomId !== null ? this.getRoom(target.roomId) : null;
    if (tRoom && !tRoom.doorBroken) {
      tRoom.doorHp = Math.min(tRoom.doorMaxHp, tRoom.doorHp + Math.ceil(tRoom.doorMaxHp * 0.30));
      this.markRoomDirty(tRoom);
    }
    this.pushEvent('eclipseDrop', { casterName: s.name, targetName: target.name, roomName: tRoom ? tRoom.name : '' });
    return { ok: true };
  }

  castEclipseOverload(s) {
    if (!this.modeState || this.modeState.kind !== 'blood_eclipse') return { ok: false, reason: '非永夜守衛戰模式' };
    if ((this.modeState.overloadCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `全場超載冷卻中（${Math.ceil(this.modeState.overloadCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, 0, ECLIPSE_OVERLOAD_COST_POWER)) {
      return { ok: false, reason: `需要 ${ECLIPSE_OVERLOAD_COST_POWER} 電力啟動全場超載` };
    }
    this.modeState.overloadCdByPlayer[s.id] = ECLIPSE_OVERLOAD_CD;
    this.modeState.overloadTimer = Math.max(this.modeState.overloadTimer, 6.0);
    this.pushEvent('eclipseOverload', { casterName: s.name });
    return { ok: true };
  }

  // ---- Gold Rush (黃金爭奪戰) ----
  castGoldRushBoost(s) {
    if (!this.modeState || this.modeState.kind !== 'gold_rush') return { ok: false, reason: '非黃金爭奪戰模式' };
    if ((this.modeState.boostCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `急行增產冷卻中（${Math.ceil(this.modeState.boostCdByPlayer[s.id])}s）` };
    }
    if (!this.spendResources(s, GOLD_RUSH_BOOST_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${GOLD_RUSH_BOOST_COST_GOLD} 金幣啟動急行增產` };
    }
    this.modeState.boostCdByPlayer[s.id] = GOLD_RUSH_BOOST_CD;
    this.modeState.boostTimerByPlayer[s.id] = 6.0;
    this.pushEvent('goldRushBoost', { name: s.name });
    return { ok: true };
  }

  castGoldRushFreeze(s) {
    if (!this.modeState || this.modeState.kind !== 'gold_rush') return { ok: false, reason: '非黃金爭奪戰模式' };
    if ((this.modeState.freezeCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `稅務凍結冷卻中（${Math.ceil(this.modeState.freezeCdByPlayer[s.id])}s）` };
    }
    const rivals = this.sleepers.filter(x => x.alive && x.id !== s.id && x.state === 'sleeping');
    if (rivals.length === 0) return { ok: false, reason: '目前沒有可凍結的對手' };
    if (!this.spendResources(s, 0, GOLD_RUSH_FREEZE_COST_POWER)) {
      return { ok: false, reason: `需要 ${GOLD_RUSH_FREEZE_COST_POWER} 電力執行稅務凍結` };
    }
    rivals.sort((a, b) => (this.modeState.wealthByPlayer[b.id] || 0) - (this.modeState.wealthByPlayer[a.id] || 0));
    const target = rivals[0];
    this.modeState.freezeCdByPlayer[s.id] = GOLD_RUSH_FREEZE_CD;
    this.modeState.freezeTimerByPlayer[target.id] = 5.0;
    this.pushEvent('goldRushFreeze', { casterName: s.name, targetName: target.name });
    return { ok: true };
  }

  // ---- Iron Fortress (鐵壁攻防戰) ----
  castFortressFortify(s) {
    if (!this.modeState || this.modeState.kind !== 'iron_fortress') return { ok: false, reason: '非鐵壁攻防戰模式' };
    if (s.roomId === null) return { ok: false, reason: '請先進入堡壘' };
    if ((this.modeState.fortifyCdByPlayer[s.id] || 0) > 0) {
      return { ok: false, reason: `緊急加固冷卻中（${Math.ceil(this.modeState.fortifyCdByPlayer[s.id])}s）` };
    }
    const room = this.getRoom(s.roomId);
    if (!room || room.doorBroken) return { ok: false, reason: '房門已破，無法加固' };
    if (!this.spendResources(s, FORTRESS_FORTIFY_COST_GOLD, 0)) {
      return { ok: false, reason: `需要 ${FORTRESS_FORTIFY_COST_GOLD} 金幣緊急加固` };
    }
    this.modeState.fortifyCdByPlayer[s.id] = FORTRESS_FORTIFY_CD;
    room.shieldTimer = Math.max(room.shieldTimer, 3.5);
    room.doorHp = Math.min(room.doorMaxHp, room.doorHp + Math.ceil(room.doorMaxHp * 0.25));
    this.markRoomDirty(room);
    this.pushEvent('fortressFortify', { name: s.name });
    return { ok: true };
  }

  castFortressAssault(h) {
    if (!this.modeState || this.modeState.kind !== 'iron_fortress') return { ok: false, reason: '非鐵壁攻防戰模式' };
    if (!h || !h.alive || h.locked) return { ok: false, reason: '尚未解封' };
    if ((this.modeState.assaultCdByPlayer[h.id] || 0) > 0) {
      return { ok: false, reason: `雙鬼合擊冷卻中（${Math.ceil(this.modeState.assaultCdByPlayer[h.id])}s）` };
    }
    this.modeState.assaultCdByPlayer[h.id] = FORTRESS_ASSAULT_CD;
    this.modeState.assaultTimer = Math.max(this.modeState.assaultTimer, 5.0);
    this.pushEvent('fortressAssault', { name: h.name });
    return { ok: true };
  }

  serializeModeState(viewerId = null) {
    if (!this.modeState) return null;
    const ms = this.modeState;
    if (ms.kind === 'traitor') {
      const reveal = ms.exposed || ms.awakened || this.phase === 'ended' || (viewerId != null && viewerId === ms.traitorId);
      const voteCounts = {};
      for (const tid of Object.values(ms.votes)) voteCounts[tid] = (voteCounts[tid] || 0) + 1;
      return {
        kind: 'traitor',
        isMeTraitor: viewerId != null && viewerId === ms.traitorId,
        traitorId: reveal ? ms.traitorId : null,
        exposed: ms.exposed,
        awakened: ms.awakened,
        blackoutTimer: Math.round(ms.blackoutTimer * 10) / 10,
        feedCd: Math.round(ms.feedCd * 10) / 10,
        blackoutCd: Math.round(ms.blackoutCd * 10) / 10,
        awakenRemain: Math.max(0, Math.ceil(ms.awakenUnlockAt - this.elapsed)),
        lureRoomId: ms.lureTimer > 0 ? ms.lureRoomId : null,
        voteCounts,
        myAccuseCd: viewerId ? Math.round((ms.accuseCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'chaos_royale') {
      return {
        kind: 'chaos_royale',
        bountyRoomId: ms.bountyRoomId,
        rouletteRemain: Math.max(0, Math.ceil(ms.rouletteTimer)),
        activeEvent: ms.activeEvent ? {
          id: ms.activeEvent.id,
          name: ms.activeEvent.name,
          desc: ms.activeEvent.desc,
          ttl: Math.ceil(ms.activeEvent.ttl),
        } : null,
        lureRoomId: ms.lureTimer > 0 ? ms.lureRoomId : null,
        lureTimer: Math.round(ms.lureTimer * 10) / 10,
        lureByName: ms.lureByName || '',
        myLureCd: viewerId ? Math.round((ms.lureCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
        mySiphonCd: viewerId ? Math.round((ms.siphonCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'blitz_box') {
      return {
        kind: 'blitz_box',
        econMult: ms.econMult,
        mysteryBoxCost: ms.mysteryBoxCost,
      };
    }
    if (ms.kind === 'infection') {
      return {
        kind: 'infection',
        dawnRemain: Math.ceil(ms.dawnRemain),
        infectedCount: this.hunters.filter(h => h.alive).length,
        surgeTimer: Math.round(ms.surgeTimer * 10) / 10,
        myFlareCd: viewerId ? Math.round((ms.flareCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'bounty_boss') {
      const topDps = Object.entries(ms.dmgByPlayer)
        .map(([id, dmg]) => ({ id, name: this.getSleeper(id)?.name || '宿友', dmg: Math.floor(dmg) }))
        .sort((a, b) => b.dmg - a.dmg)
        .slice(0, 3);
      return {
        kind: 'bounty_boss',
        bossPhase: ms.bossPhase,
        hornTimer: Math.round(ms.hornTimer * 10) / 10,
        topDps,
        mySupplyCd: viewerId ? Math.round((ms.supplyCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myHornCd: viewerId ? Math.round((ms.hornCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'swap_curse') {
      return {
        kind: 'swap_curse',
        swapRemain: Math.max(0, Math.ceil(ms.swapRemain)),
        swapCount: ms.swapCount,
        isMeAnchored: !!(viewerId && ms.anchoredIds[viewerId]),
        myAnchorCd: viewerId ? Math.round((ms.anchorCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myForceCd: viewerId ? Math.round((ms.forceCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'blood_eclipse') {
      return {
        kind: 'blood_eclipse',
        wave: ms.wave,
        maxWaves: ms.maxWaves,
        waveRestRemain: Math.ceil(ms.waveRestTimer),
        overloadTimer: Math.round(ms.overloadTimer * 10) / 10,
        myDropCd: viewerId ? Math.round((ms.dropCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myOverloadCd: viewerId ? Math.round((ms.overloadCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'gold_rush') {
      const topWealth = Object.entries(ms.wealthByPlayer)
        .map(([id, w]) => ({ id, name: this.getSleeper(id)?.name || '宿友', wealth: Math.floor(w) }))
        .sort((a, b) => b.wealth - a.wealth)
        .slice(0, 3);
      return {
        kind: 'gold_rush',
        targetWealth: ms.targetWealth,
        richestRoomId: ms.richestRoomId,
        topWealth,
        myWealth: viewerId ? Math.floor(ms.wealthByPlayer[viewerId] || 0) : 0,
        myBoostTimer: viewerId ? Math.round((ms.boostTimerByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myFreezeTimer: viewerId ? Math.round((ms.freezeTimerByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myBoostCd: viewerId ? Math.round((ms.boostCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myFreezeCd: viewerId ? Math.round((ms.freezeCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    if (ms.kind === 'iron_fortress') {
      return {
        kind: 'iron_fortress',
        assaultTimer: Math.round(ms.assaultTimer * 10) / 10,
        myFortifyCd: viewerId ? Math.round((ms.fortifyCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
        myAssaultCd: viewerId ? Math.round((ms.assaultCdByPlayer[viewerId] || 0) * 10) / 10 : 0,
      };
    }
    return null;
  }

  serializeHunter(h) {
    return {
      id: h.id,
      name: h.name,
      isAI: h.isAI,
      spawnIdx: h.spawnIdx,
      alive: h.alive,
      locked: h.locked,
      x: Math.round(h.x),
      y: Math.round(h.y),
      facing: Math.round(h.facing * 100) / 100,
      lv: h.lv,
      xp: Math.floor(h.xp),
      xpNext: h.xpNext,
      hp: Math.ceil(h.hp),
      maxHp: h.maxHp,
      atk: h.atk,
      buffs: { ...h.buffs },
      frenzyTimer: Math.round(h.frenzyTimer * 10) / 10,
      frenzyCd: Math.round(h.frenzyCd * 10) / 10,
      shockCd: Math.round(h.shockCd * 10) / 10,
      shadowTimer: Math.round(h.shadowTimer * 10) / 10,
      shadowCd: Math.round(h.shadowCd * 10) / 10,
      siphonTimer: Math.round(h.siphonTimer * 10) / 10,
      siphonCd: Math.round(h.siphonCd * 10) / 10,
      cloneCd: Math.round((h.cloneCd || 0) * 10) / 10,
      stunTimer: Math.round(h.stunTimer * 10) / 10,
      rootTimer: Math.round(h.rootTimer * 10) / 10,
      frostTimer: Math.round((h.frostTimer || 0) * 10) / 10,
      healing: h.healing,
      kills: h.kills,
    };
  }

  serializeRoom(r) {
    const bList = this.getRoomBuildingCache(r).list;
    return {
      id: r.id,
      ver: r._ver || 1,
      isDuo: !!r.isDuo,
      ownerId: r.ownerId,
      ownerIds: r.beds.filter(b => b.ownerId && this.getSleeper(b.ownerId)?.alive).map(b => b.ownerId),
      beds: r.beds.map(b => ({ idx: b.idx, tx: b.tx, ty: b.ty, ownerId: b.ownerId, bedLv: b.bedLv })),
      ownerDead: !!r.ownerDead,
      hasGrave: r.hasGrave,
      doorClosed: r.doorClosed,
      doorBroken: r.doorBroken,
      doorRebuildCd: Math.round((r.doorRebuildCd || 0) * 10) / 10,
      doorLv: r.doorLv,
      doorHp: Math.ceil(r.doorHp),
      doorMaxHp: r.doorMaxHp,
      bedLv: r.bedLv,
      shieldTimer: Math.round(r.shieldTimer * 10) / 10,
      mysteryCd: Math.round(r.mysteryCd * 10) / 10,
      overdriveTimer: Math.round(r.overdriveTimer * 10) / 10,
      repairBurstTimer: Math.round(r.repairBurstTimer * 10) / 10,
      buildings: bList.map(b => ({
        id: b.id,
        type: b.type,
        lv: b.lv,
        branch: b.branch || null,
        tx: b.tx,
        ty: b.ty,
        angle: Math.round(b.angle * 100) / 100,
        stunTimer: Math.round(b.stunTimer * 10) / 10,
        abandoned: !!b.abandoned,
      })),
    };
  }

  getSnapshot(viewerId = null) {
    return {
      modeState: this.serializeModeState(viewerId),
      gameMode: this.gameMode,
      aiDifficulty: this.aiDifficulty,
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
      hunter: this.serializeHunter(this.hunter),
      hunters: this.hunters.map(h => this.serializeHunter(h)),
      minions: this.minions.map(m => ({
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
      clones: this.clones.map(c => ({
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
      rooms: this.rooms.map(r => this.serializeRoom(r)),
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
        branch: p.branch || null,
      })),
      events: this.events.slice(-16),
    };
  }
}
