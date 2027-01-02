import {
  TILE_SIZE, MAP_COLS, MAP_ROWS, WORLD_W, WORLD_H,
  T_WALL,
  ROOM_DEFS, HUNTER_SPAWNS,
  BED_LEVELS, DOOR_LEVELS, TURRET_LEVELS, TURRET_BRANCHES, getTurretEffectiveStats, CONSOLE_LEVELS, MINE_LEVELS, REPAIR_LEVELS,
  HUNTER_DROP_DEFS,
  getBedSpriteKey, getDoorSpriteKey, getBuildingSpriteKey, getHunterSpriteKey, getHunterTitle,
  normalizeGameMode, getRoomDefsForMode, getRoomBedCoords,
  createMapGrid, isTileInRoom, getRoomInteriorTiles,
} from './constants.js?v=20270102-1';

const VER = '20270102-1';
const V = (p) => `${p}?v=${VER}`;

const ASSET_FILES = {
  sleeper: V('/assets/sleeper.png'),
  sleeper_bed: V('/assets/sleeper_bed.png'),
  hunter: V('/assets/hunter.png'),
  hunter_2: V('/assets/hunter_2.png'),
  hunter_3: V('/assets/hunter_3.png'),
  minion: V('/assets/minion.png'),
  // Beds (6 independent upgrade models)
  bed: V('/assets/bed.png'),
  bed_2: V('/assets/bed_2.png'),
  bed_3: V('/assets/bed_3.png'),
  bed_4: V('/assets/bed_4.png'),
  bed_5: V('/assets/bed_5.png'),
  bed_6: V('/assets/bed_6.png'),
  // Doors (5 independent upgrade models)
  door_1: V('/assets/door_1.png'),
  door_2: V('/assets/door_2.png'),
  door_3: V('/assets/door_3.png'),
  door_4: V('/assets/door_4.png'),
  door_5: V('/assets/door_5.png'),
  // Turrets (5 tier models + 5 branch models)
  turret: V('/assets/turret.png'),
  turret_2: V('/assets/turret_2.png'),
  turret_3: V('/assets/turret_3.png'),
  turret_4: V('/assets/turret_4.png'),
  turret_5: V('/assets/turret_5.png'),
  turret_auto: V('/assets/turret_auto.png'),
  turret_sniper: V('/assets/turret_sniper.png'),
  turret_cannon: V('/assets/turret_cannon.png'),
  turret_multi: V('/assets/turret_multi.png'),
  turret_frost: V('/assets/turret_frost.png'),
  // Consoles (5 independent upgrade models)
  console: V('/assets/console.png'),
  console_2: V('/assets/console_2.png'),
  console_3: V('/assets/console_3.png'),
  console_4: V('/assets/console_4.png'),
  console_5: V('/assets/console_5.png'),
  // Mines (4 independent upgrade models)
  mine: V('/assets/mine.png'),
  mine_2: V('/assets/mine_2.png'),
  mine_3: V('/assets/mine_3.png'),
  mine_4: V('/assets/mine_4.png'),
  // Repair Benches (2 independent upgrade models)
  repair: V('/assets/repair.png'),
  repair_2: V('/assets/repair_2.png'),
  // High-Tech, Black-Tech, Workshop & Lucky Grave (15 independent models)
  talisman: V('/assets/talisman.png'),
  fridge: V('/assets/fridge.png'),
  shield: V('/assets/shield.png'),
  battery: V('/assets/battery.png'),
  atm: V('/assets/atm.png'),
  trap: V('/assets/trap.png'),
  spikes: V('/assets/spikes.png'),
  guillotine: V('/assets/guillotine.png'),
  cursed_bell: V('/assets/cursed_bell.png'),
  watchtower: V('/assets/watchtower.png'),
  accelerator: V('/assets/accelerator.png'),
  coil: V('/assets/coil.png'),
  turret_smith: V('/assets/turret_smith.png'),
  mystery_box: V('/assets/mystery_box.png'),
  grave: V('/assets/grave.png'),
  // Hunter hallway equipment drops (12 independent models)
  drop_axe: V('/assets/drop_axe.png'),
  drop_amulet: V('/assets/drop_amulet.png'),
  drop_armor: V('/assets/drop_armor.png'),
  drop_hourglass: V('/assets/drop_hourglass.png'),
  drop_book: V('/assets/drop_book.png'),
  drop_boots: V('/assets/drop_boots.png'),
  drop_vamp: V('/assets/drop_vamp.png'),
  drop_cloak: V('/assets/drop_cloak.png'),
  drop_claw: V('/assets/drop_claw.png'),
  drop_lantern: V('/assets/drop_lantern.png'),
  drop_charm: V('/assets/drop_charm.png'),
  drop_core: V('/assets/drop_core.png'),
  // Seamless floors & walls
  floor_room: V('/assets/floor_room.jpg'),
  floor_hall: V('/assets/floor_hall.jpg'),
  wall: V('/assets/wall.jpg'),
  // Map zones, broken door, projectiles & generated resource icons
  heal_zone: V('/assets/heal_zone.png'),
  door_broken: V('/assets/door_broken.png'),
  proj_1: V('/assets/proj_1.png'),
  proj_2: V('/assets/proj_2.png'),
  icon_gold: V('/assets/icon_gold.png'),
  icon_power: V('/assets/icon_power.png'),
};

const STATIC_MAP_KEYS = new Set(['floor_room', 'floor_hall', 'wall', 'heal_zone']);

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.gameMode = 'classic';
    this.roomDefs = getRoomDefsForMode(this.gameMode);
    this.grid = createMapGrid(this.gameMode);
    this.images = {};
    this.loaded = false;

    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.dpr = 1;
    this.lowPowerMode = false;
    this.safeTop = 0;
    this.minimapRect = { x: 0, y: 0, w: 0, h: 0 };
    this.minimapDragging = false;
    this.roomInteriorCache = new Map();
    this._rebuildInteriorCache();
    this._frameCount = 0;
    this._seenSmoothKeys = new Set();
    this._sleeperMap = new Map();
    this._blackoutGrad = null;

    // Offscreen pre-rendered static map (hallway + room floors + 350+ walls + 4 heal zones)
    // Drawn as ONE single blit per frame for rock-solid high FPS
    this.staticMapCanvas = document.createElement('canvas');
    this.staticMapCanvas.width = WORLD_W;
    this.staticMapCanvas.height = WORLD_H;
    this.staticMapCtx = this.staticMapCanvas.getContext('2d', { alpha: false });
    this.staticMapDirty = true;

    this.cam = {
      x: WORLD_W / 2,
      y: WORLD_H / 2,
      zoom: 1.0,
      lockedToPlayer: true,
    };
    this.selectedTile = null;
    this.floaters = [];
    this.incomeFloaters = [];
    this.popAnims = new Map();
    this.shockwaves = [];
    this.arcs = [];
    this.slashes = [];
    this.pings = [];
    this.doorHits = new Map();
    this.particles = [];
    this.smoothPos = new Map();

    this.loadAssets();
    this.resize();
  }

  loadAssets() {
    const entries = Object.entries(ASSET_FILES);
    let done = 0;
    for (const [key, src] of entries) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.images[key] = img;
        if (STATIC_MAP_KEYS.has(key)) {
          this.staticMapDirty = true;
        }
        done++;
        if (done === entries.length) this.loaded = true;
      };
      img.src = src;
    }
  }

  rebuildStaticMap() {
    const ctx = this.staticMapCtx;
    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    // 1. Hallway floor base
    if (this.images.floor_hall) {
      const pat = ctx.createPattern(this.images.floor_hall, 'repeat');
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(TILE_SIZE, TILE_SIZE, WORLD_W - TILE_SIZE * 2, WORLD_H - TILE_SIZE * 2);
      }
      ctx.fillStyle = 'rgba(10, 13, 18, 0.36)';
      ctx.fillRect(TILE_SIZE, TILE_SIZE, WORLD_W - TILE_SIZE * 2, WORLD_H - TILE_SIZE * 2);
    } else {
      ctx.fillStyle = '#1a1e24';
      ctx.fillRect(TILE_SIZE, TILE_SIZE, WORLD_W - TILE_SIZE * 2, WORLD_H - TILE_SIZE * 2);
    }

    // 2. Handcrafted irregular Central-West Atrium Lobby markings
    ctx.save();
    ctx.strokeStyle = 'rgba(180, 198, 220, 0.20)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(10.5 * TILE_SIZE, 10.5 * TILE_SIZE, 5.5 * TILE_SIZE, 4.8 * TILE_SIZE);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(180, 198, 220, 0.04)';
    ctx.fillRect(10.5 * TILE_SIZE, 10.5 * TILE_SIZE, 5.5 * TILE_SIZE, 4.8 * TILE_SIZE);
    ctx.fillStyle = 'rgba(200, 214, 232, 0.42)';
    ctx.font = '600 12px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('宿舍中庭大廳', 13.25 * TILE_SIZE, 10.5 * TILE_SIZE - 8);
    ctx.restore();

    // 3. Hunter 4 edge spawn & healing zones
    const hzImg = this.images.heal_zone;
    for (const sp of HUNTER_SPAWNS) {
      const sx = sp.tx * TILE_SIZE;
      const sy = sp.ty * TILE_SIZE;
      ctx.save();
      if (hzImg) {
        ctx.drawImage(hzImg, sx - 2, sy - 2, TILE_SIZE * 2 + 4, TILE_SIZE + 4);
      } else {
        ctx.fillStyle = 'rgba(120, 44, 44, 0.22)';
        ctx.fillRect(sx, sy, TILE_SIZE * 2, TILE_SIZE);
      }
      ctx.fillStyle = 'rgba(10, 12, 16, 0.76)';
      ctx.fillRect(sx + 10, sy + TILE_SIZE - 16, TILE_SIZE * 2 - 20, 14);
      ctx.fillStyle = 'rgba(235, 195, 195, 0.94)';
      ctx.font = '600 10.5px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(sp.name + ' (回血)', sx + TILE_SIZE, sy + TILE_SIZE - 5);
      ctx.restore();
    }

    // 4. Dormitory room floors
    const roomPat = this.images.floor_room ? ctx.createPattern(this.images.floor_room, 'repeat') : null;
    for (const def of this.roomDefs) {
      ctx.fillStyle = roomPat || '#33363b';
      const rects = def.rects || [[def.x, def.y, def.w, def.h]];
      for (const [bx, by, bw, bh] of rects) {
        ctx.fillRect(bx * TILE_SIZE, by * TILE_SIZE, bw * TILE_SIZE, bh * TILE_SIZE);
      }
    }

    // 5. All walls baked once
    const wallImg = this.images.wall;
    ctx.strokeStyle = 'rgba(10, 13, 18, 0.72)';
    ctx.lineWidth = 1;
    for (let y = 0; y < MAP_ROWS; y++) {
      for (let x = 0; x < MAP_COLS; x++) {
        if (this.grid[y][x] === T_WALL) {
          const px = x * TILE_SIZE;
          const py = y * TILE_SIZE;
          if (wallImg) {
            ctx.drawImage(wallImg, px, py, TILE_SIZE, TILE_SIZE);
            ctx.fillStyle = 'rgba(10, 14, 20, 0.22)';
            ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
          } else {
            ctx.fillStyle = '#252a31';
            ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
          }
          ctx.strokeRect(px + 0.5, py + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
        }
      }
    }

    this.staticMapDirty = false;
  }

  _rebuildInteriorCache() {
    this.roomInteriorCache.clear();
    for (const def of this.roomDefs) {
      this.roomInteriorCache.set(def.id, getRoomInteriorTiles(def));
    }
  }

  getCachedInteriorTiles(def) {
    let tiles = this.roomInteriorCache.get(def.id);
    if (!tiles) {
      tiles = getRoomInteriorTiles(def);
      this.roomInteriorCache.set(def.id, tiles);
    }
    return tiles;
  }

  setGameMode(mode) {
    const norm = normalizeGameMode(mode);
    if (norm === this.gameMode) return;
    this.gameMode = norm;
    this.roomDefs = getRoomDefsForMode(this.gameMode);
    this.grid = createMapGrid(this.gameMode);
    this._rebuildInteriorCache();
    this.staticMapDirty = true;
  }

  resetSmooth() {
    this.smoothPos.clear();
    this.popAnims.clear();
    this.incomeFloaters.length = 0;
  }

  triggerIncomePop(tx, ty, kind, amt) {
    if (!amt || amt <= 0) return;
    this.popAnims.set(`${tx},${ty}`, { t: 0, dur: 0.34 });
    // Avoid unbounded buildup if tab was backgrounded
    if (this.incomeFloaters.length > 36) this.incomeFloaters.shift();
    this.incomeFloaters.push({
      x: (tx + 0.84) * TILE_SIZE,
      y: (ty + 0.16) * TILE_SIZE,
      kind,
      amt,
      life: 0.92,
      maxLife: 0.92,
    });
  }

  getPopScale(tx, ty) {
    const anim = this.popAnims.get(`${tx},${ty}`);
    if (!anim) return 1;
    const u = Math.min(1, anim.t / anim.dur);
    if (u < 0.35) {
      // Quick squash down to 0.85
      const k = u / 0.35;
      return 1.0 - 0.15 * Math.sin(k * Math.PI * 0.5);
    } else if (u < 0.72) {
      // Spring bounce overshoot up to 1.09
      const k = (u - 0.35) / 0.37;
      return 0.85 + 0.24 * Math.sin(k * Math.PI * 0.5);
    } else {
      // Settle smoothly back to 1.0
      const k = (u - 0.72) / 0.28;
      return 1.09 - 0.09 * k;
    }
  }

  getSmoothXY(key, x, y, dt) {
    this._seenSmoothKeys.add(key);
    const now = performance.now();
    let cur = this.smoothPos.get(key);
    if (!cur || Math.hypot(x - cur.x, y - cur.y) > 180) {
      cur = { x, y, tx: x, ty: y, vx: 0, vy: 0, lastSnapTs: now, angle: 0 };
      this.smoothPos.set(key, cur);
      return cur;
    }
    // Update estimated velocity only when authoritative target changes
    if (x !== cur.tx || y !== cur.ty) {
      const snapDt = Math.max(0.02, Math.min(0.25, (now - cur.lastSnapTs) / 1000));
      const newVx = (x - cur.tx) / snapDt;
      const newVy = (y - cur.ty) / snapDt;
      cur.vx = cur.vx * 0.35 + newVx * 0.65;
      cur.vy = cur.vy * 0.35 + newVy * 0.65;
      cur.tx = x;
      cur.ty = y;
      cur.lastSnapTs = now;
    } else if (now - cur.lastSnapTs > 130) {
      cur.vx *= 0.8;
      cur.vy *= 0.8;
    }
    // Light bounded dead-reckoning (max 65ms lead) reduces perceived multiplayer latency
    const leadSec = Math.min(0.065, Math.max(0, (now - cur.lastSnapTs) / 1000));
    const goalX = cur.tx + cur.vx * leadSec;
    const goalY = cur.ty + cur.vy * leadSec;
    const dx = goalX - cur.x;
    const dy = goalY - cur.y;
    if (dx * dx + dy * dy > 0.25) {
      cur.angle = Math.atan2(dy, dx);
    }
    const smoothK = this.isWeakNet ? 14 : 22;
    const alpha = 1 - Math.exp(-smoothK * dt);
    cur.x += dx * alpha;
    cur.y += dy * alpha;
    return cur;
  }

  addPing(x, y, label, role = 'sleeper') {
    if (this.pings.length >= 8) this.pings.shift();
    this.pings.push({ x, y, label, role, life: 4.0, maxLife: 4.0 });
  }

  setLowPowerMode(enabled) {
    this.lowPowerMode = !!enabled;
    this.resize();
  }

  addFloater(x, y, text, color = '#e6e1d6') {
    if (this.floaters.length >= 40) this.floaters.shift();
    this.floaters.push({ x, y, text, color, life: 1.15, maxLife: 1.15 });
  }

  addShockwave(x, y, maxR, color = 'rgba(180, 62, 62, 0.75)') {
    this.shockwaves.push({ x, y, r: 16, maxR, color, life: 0.55, maxLife: 0.55 });
  }

  addArc(fx, fy, tx, ty) {
    this.arcs.push({ fx, fy, tx, ty, life: 0.25, maxLife: 0.25 });
  }

  addAttackSlash(ax, ay, txPx, tyPx, isCrit = false, isMinion = false) {
    const angle = (typeof ax === 'number' && typeof ay === 'number')
      ? Math.atan2(tyPx - ay, txPx - ax)
      : -Math.PI / 4;
    const dur = isCrit ? 0.30 : 0.23;
    this.slashes.push({
      x: txPx,
      y: tyPx,
      angle,
      isCrit,
      isMinion,
      life: dur,
      maxLife: dur,
    });
    if (this.slashes.length > 24) this.slashes.shift();
  }

  triggerDoorHit(roomId, px, py, dmg, isCrit = false) {
    const dur = isCrit ? 0.26 : 0.20;
    this.doorHits.set(roomId, {
      t: 0,
      dur,
      intensity: isCrit ? 6.5 : 4.2,
      blocked: dmg <= 0,
      isCrit,
    });
    const sparkColor = dmg <= 0 ? '#e5c16c' : (isCrit ? '#ff9f5a' : '#e27d60');
    const cnt = this.lowPowerMode ? (isCrit ? 6 : 4) : (isCrit ? 12 : 8);
    this.addBurstParticles(px, py, sparkColor, cnt);
  }

  addBurstParticles(px, py, color = '#d9a46c', count = 12) {
    const maxParticles = this.lowPowerMode ? 55 : (this.vw <= 768 ? 110 : 180);
    const actualCount = this.lowPowerMode ? Math.max(2, Math.floor(count * 0.5)) : count;
    for (let i = 0; i < actualCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 48 + Math.random() * 140;
      const life = 0.24 + Math.random() * 0.28;
      if (this.particles.length >= maxParticles) this.particles.shift();
      this.particles.push({
        x: px + (Math.random() - 0.5) * 10,
        y: py + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.2 + Math.random() * 2.8,
        color,
        life,
        maxLife: life,
      });
    }
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    const maxDpr = this.lowPowerMode ? 1.0 : (w <= 640 ? 1.25 : (w <= 1024 ? 1.5 : 2));
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const cw = Math.floor(w * dpr);
    const ch = Math.floor(h * dpr);
    this.vw = w;
    this.vh = h;
    this.dpr = dpr;
    this._blackoutGrad = null;
    if (typeof getComputedStyle !== 'undefined') {
      this.safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-t')) || 0;
    }
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.vw / 2) / this.cam.zoom + this.cam.x,
      y: (sy - this.vh / 2) / this.cam.zoom + this.cam.y,
    };
  }

  centerOn(wx, wy) {
    this.cam.x = Math.max(0, Math.min(WORLD_W, wx));
    this.cam.y = Math.max(0, Math.min(WORLD_H, wy));
  }

  isPointInMinimap(sx, sy) {
    const r = this.minimapRect;
    if (!r || r.w <= 0 || r.h <= 0) return false;
    const pad = this.vw <= 768 ? 5 : 2;
    return sx >= r.x - pad && sx <= r.x + r.w + pad && sy >= r.y - pad && sy <= r.y + r.h + pad;
  }

  minimapToWorld(sx, sy) {
    const r = this.minimapRect;
    if (!r || r.w <= 0 || r.h <= 0) return { x: this.cam.x, y: this.cam.y };
    const nx = Math.max(0, Math.min(1, (sx - r.x) / r.w));
    const ny = Math.max(0, Math.min(1, (sy - r.y) / r.h));
    return { x: nx * WORLD_W, y: ny * WORLD_H };
  }

  canUpgradeBuilding(b, me, room) {
    let table = null;
    if (b.type === 'turret') table = TURRET_LEVELS;
    else if (b.type === 'console') table = CONSOLE_LEVELS;
    else if (b.type === 'mine') table = MINE_LEVELS;
    else if (b.type === 'repair') table = REPAIR_LEVELS;
    else return false;

    const next = table[b.lv + 1];
    if (!next) return false;
    if (next.reqBed && room.bedLv < next.reqBed) return false;
    return me.gold >= (next.costGold || 0) && me.power >= (next.costPower || 0);
  }

  canUpgradeBed(me, room, bedLv = null) {
    const lv = bedLv !== null ? bedLv : room.bedLv;
    const next = BED_LEVELS[lv + 1];
    if (!next) return false;
    if (room.doorLv < next.reqDoor) return false;
    return me.gold >= next.costGold && me.power >= next.costPower;
  }

  canUpgradeDoor(me, room) {
    if (room.doorBroken) return (room.doorRebuildCd || 0) <= 0;
    if (!room.doorClosed) return false;
    const next = DOOR_LEVELS[room.doorLv + 1];
    if (!next) return false;
    return me.gold >= next.costGold && me.power >= next.costPower;
  }

  drawUpgradeFrame(ctx, px, py, pulse) {
    ctx.save();
    ctx.fillStyle = `rgba(52, 211, 153, ${0.10 + 0.06 * pulse})`;
    ctx.fillRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4);

    ctx.strokeStyle = `rgba(52, 211, 153, ${0.72 + 0.26 * pulse})`;
    ctx.lineWidth = 2.4;
    ctx.strokeRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4);

    // Crisp corner brackets
    const c = 10;
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 3;
    ctx.beginPath();
    // TL
    ctx.moveTo(px + 2, py + 2 + c); ctx.lineTo(px + 2, py + 2); ctx.lineTo(px + 2 + c, py + 2);
    // TR
    ctx.moveTo(px + TILE_SIZE - 2 - c, py + 2); ctx.lineTo(px + TILE_SIZE - 2, py + 2); ctx.lineTo(px + TILE_SIZE - 2, py + 2 + c);
    // BL
    ctx.moveTo(px + 2, py + TILE_SIZE - 2 - c); ctx.lineTo(px + 2, py + TILE_SIZE - 2); ctx.lineTo(px + 2 + c, py + TILE_SIZE - 2);
    // BR
    ctx.moveTo(px + TILE_SIZE - 2 - c, py + TILE_SIZE - 2); ctx.lineTo(px + TILE_SIZE - 2, py + TILE_SIZE - 2); ctx.lineTo(px + TILE_SIZE - 2, py + TILE_SIZE - 2 - c);
    ctx.stroke();
    ctx.restore();
  }

  render(state, myPlayerId, myRole, dt) {
    if (state && state.gameMode && state.gameMode !== this.gameMode) {
      this.setGameMode(state.gameMode);
    }
    if (this.staticMapDirty) {
      this.rebuildStaticMap();
    }

    const ctx = this.ctx;
    const vw = this.vw;
    const vh = this.vh;
    this._frameCount++;
    this._seenSmoothKeys.clear();

    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.life -= dt;
      f.y -= 28 * dt;
      if (f.life <= 0) this.floaters.splice(i, 1);
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      sw.r = sw.maxR * (1 - sw.life / sw.maxLife);
      if (sw.life <= 0) this.shockwaves.splice(i, 1);
    }
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      this.arcs[i].life -= dt;
      if (this.arcs[i].life <= 0) this.arcs.splice(i, 1);
    }
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.slashes[i].life -= dt;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (const [rid, hit] of this.doorHits.entries()) {
      hit.t += dt;
      if (hit.t >= hit.dur) this.doorHits.delete(rid);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      const drag = Math.exp(-5.5 * dt);
      pt.vx *= drag;
      pt.vy *= drag;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
    for (const [k, anim] of this.popAnims.entries()) {
      anim.t += dt;
      if (anim.t >= anim.dur) this.popAnims.delete(k);
    }
    for (let i = this.incomeFloaters.length - 1; i >= 0; i--) {
      const inf = this.incomeFloaters[i];
      inf.life -= dt;
      inf.y -= 26 * dt;
      if (inf.life <= 0) this.incomeFloaters.splice(i, 1);
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      this.pings[i].life -= dt;
      if (this.pings[i].life <= 0) this.pings.splice(i, 1);
    }

    if (this.cam.lockedToPlayer && state) {
      let target = null;
      let key = null;
      if (myRole === 'hunter') {
        const huntersList = (state.hunters && state.hunters.length > 0) ? state.hunters : (state.hunter ? [state.hunter] : []);
        const myH = huntersList.find(h => h.id === myPlayerId) || state.hunter;
        if (myH && myH.alive) {
          target = myH;
          key = 'h_' + myH.id;
        } else {
          const aliveH = huntersList.find(h => h.alive);
          if (aliveH) {
            target = aliveH;
            key = 'h_' + aliveH.id;
          }
        }
      } else {
        const slp = state.sleepers.find(s => s.id === myPlayerId);
        if (slp && !slp.alive && state.minions) {
          const myM = state.minions.find(m => m.sleeperId === myPlayerId);
          if (myM) {
            target = myM;
            key = 'm_' + myM.id;
          }
        } else if (slp) {
          target = slp;
          key = 's_' + slp.id;
        }
      }
      if (target && key) {
        const sp = this.getSmoothXY(key, target.x, target.y, dt);
        const camAlpha = 1 - Math.exp(-16 * dt);
        this.cam.x += (sp.x - this.cam.x) * camAlpha;
        this.cam.y += (sp.y - this.cam.y) * camAlpha;
      }
    }

    this.cam.x = Math.max(0, Math.min(WORLD_W, this.cam.x));
    this.cam.y = Math.max(0, Math.min(WORLD_H, this.cam.y));

    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(0, 0, vw, vh);

    if (!state) return;

    const zoom = this.cam.zoom;
    const halfW = (vw / 2) / zoom;
    const halfH = (vh / 2) / zoom;
    const visL = this.cam.x - halfW - 72;
    const visR = this.cam.x + halfW + 72;
    const visT = this.cam.y - halfH - 72;
    const visB = this.cam.y + halfH + 72;

    ctx.save();
    ctx.translate(vw / 2, vh / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    // 1. Single fast GPU blit of the visible slice of the pre-rendered static map!
    const sx = Math.max(0, Math.floor(this.cam.x - halfW - 4));
    const sy = Math.max(0, Math.floor(this.cam.y - halfH - 4));
    const ex = Math.min(WORLD_W, Math.ceil(this.cam.x + halfW + 4));
    const ey = Math.min(WORLD_H, Math.ceil(this.cam.y + halfH + 4));
    const sw = ex - sx;
    const sh = ey - sy;
    if (sw > 0 && sh > 0) {
      ctx.drawImage(this.staticMapCanvas, sx, sy, sw, sh, sx, sy, sw, sh);
    }

    // 2. Dynamic room overlays, grid, selection & labels (viewport culled)
    const sleeperById = this._sleeperMap;
    sleeperById.clear();
    for (let i = 0; i < state.sleepers.length; i++) {
      const s = state.sleepers[i];
      sleeperById.set(s.id, s);
    }
    const mySleeper = sleeperById.get(myPlayerId) || null;
    const showUpgradeHighlights = !!(mySleeper && mySleeper.alive && mySleeper.state === 'sleeping');
    const upPulse = 0.5 + 0.5 * Math.sin(state.elapsed * 4.5);

    for (const rState of state.rooms) {
      const def = this.roomDefs[rState.id] || ROOM_DEFS[rState.id];
      const rx = def.x * TILE_SIZE;
      const ry = def.y * TILE_SIZE;
      const rw = def.w * TILE_SIZE;
      const rh = def.h * TILE_SIZE;
      if (rx + rw < visL || rx > visR || ry + rh < visT || ry > visB) continue;

      const isMine = mySleeper && mySleeper.roomId === rState.id;
      const hasOwner = !!(rState.ownerId || (rState.ownerIds && rState.ownerIds.length > 0));
      const hasInnerWalls = !!(def.innerWalls && def.innerWalls.length > 0);
      const rects = def.rects || [[def.x, def.y, def.w, def.h]];

      if (hasOwner) {
        ctx.fillStyle = isMine ? 'rgba(218, 178, 102, 0.12)' : 'rgba(195, 165, 110, 0.06)';
      } else {
        ctx.fillStyle = 'rgba(10, 12, 16, 0.34)';
      }
      if (hasInnerWalls) {
        for (const { tx, ty } of this.getCachedInteriorTiles(def)) {
          ctx.fillRect(tx * TILE_SIZE, ty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
        }
      } else {
        for (const [bx, by, bw, bh] of rects) {
          ctx.fillRect(bx * TILE_SIZE, by * TILE_SIZE, bw * TILE_SIZE, bh * TILE_SIZE);
        }
      }

      if (rState.overdriveTimer > 0) {
        ctx.strokeStyle = 'rgba(216, 175, 88, 0.82)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (const { tx, ty } of this.getCachedInteriorTiles(def)) {
          const px = tx * TILE_SIZE;
          const py = ty * TILE_SIZE;
          if (!isTileInRoom(def, tx, ty - 1)) { ctx.moveTo(px, py + 1.5); ctx.lineTo(px + TILE_SIZE, py + 1.5); }
          if (!isTileInRoom(def, tx, ty + 1)) { ctx.moveTo(px, py + TILE_SIZE - 1.5); ctx.lineTo(px + TILE_SIZE, py + TILE_SIZE - 1.5); }
          if (!isTileInRoom(def, tx - 1, ty)) { ctx.moveTo(px + 1.5, py); ctx.lineTo(px + 1.5, py + TILE_SIZE); }
          if (!isTileInRoom(def, tx + 1, ty)) { ctx.moveTo(px + TILE_SIZE - 1.5, py); ctx.lineTo(px + TILE_SIZE - 1.5, py + TILE_SIZE); }
        }
        ctx.stroke();
      }

      if (isMine && mySleeper.state === 'sleeping') {
        ctx.strokeStyle = 'rgba(200, 162, 88, 0.22)';
        ctx.lineWidth = 1;
        if (hasInnerWalls) {
          for (const { tx, ty } of this.getCachedInteriorTiles(def)) {
            ctx.strokeRect(tx * TILE_SIZE + 0.5, ty * TILE_SIZE + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
          }
        } else {
          ctx.beginPath();
          for (const [bx, by, bw, bh] of rects) {
            const x0 = bx * TILE_SIZE, y0 = by * TILE_SIZE;
            const x1 = (bx + bw) * TILE_SIZE, y1 = (by + bh) * TILE_SIZE;
            for (let gx = bx; gx <= bx + bw; gx++) {
              ctx.moveTo(gx * TILE_SIZE, y0);
              ctx.lineTo(gx * TILE_SIZE, y1);
            }
            for (let gy = by; gy <= by + bh; gy++) {
              ctx.moveTo(x0, gy * TILE_SIZE);
              ctx.lineTo(x1, gy * TILE_SIZE);
            }
          }
          ctx.stroke();
        }
      }

      if (this.selectedTile && isMine) {
        const stx = this.selectedTile.tx;
        const sty = this.selectedTile.ty;
        const isSelDoor = stx === def.door[0] && sty === def.door[1];
        const isSelInRoom = isTileInRoom(def, stx, sty);
        if (isSelDoor || isSelInRoom) {
          ctx.fillStyle = 'rgba(200, 162, 88, 0.22)';
          ctx.fillRect(stx * TILE_SIZE, sty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          ctx.strokeStyle = '#d4af64';
          ctx.lineWidth = 2;
          ctx.strokeRect(stx * TILE_SIZE + 1, sty * TILE_SIZE + 1, TILE_SIZE - 2, TILE_SIZE - 2);

          const selBld = rState.buildings.find(b => b.tx === stx && b.ty === sty);
          if (selBld && selBld.type === 'turret') {
            const hasWatchtower = rState.buildings.some(b => b.type === 'watchtower');
            const rangePx = getTurretEffectiveStats(selBld.lv, selBld.branch).range * (hasWatchtower ? 1.22 : 1.0) * TILE_SIZE;
            ctx.save();
            ctx.strokeStyle = 'rgba(212, 175, 100, 0.48)';
            ctx.fillStyle = 'rgba(212, 175, 100, 0.06)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.arc((stx + 0.5) * TILE_SIZE, (sty + 0.5) * TILE_SIZE, rangePx, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      const livingOwners = (rState.beds && rState.beds.length > 0)
        ? rState.beds.map(b => b.ownerId ? sleeperById.get(b.ownerId) : null).filter(o => o && o.alive)
        : (rState.ownerId ? [sleeperById.get(rState.ownerId)].filter(Boolean) : []);
      ctx.fillStyle = isMine ? '#e8cfa0' : (rState.isDuo ? '#b7cadc' : (rState.hasGrave ? '#d9bc7a' : 'rgba(220, 215, 205, 0.65)'));
      ctx.font = '600 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'left';
      const ms = state.modeState;
      const isBountyRoom = ms?.kind === 'chaos_royale' && ms.bountyRoomId === rState.id;
      const isRichestRoom = ms?.kind === 'gold_rush' && ms.richestRoomId === rState.id;
      const isLureRoom = (ms?.kind === 'chaos_royale' || ms?.kind === 'traitor') && ms.lureRoomId === rState.id;
      if (isBountyRoom || isLureRoom || isRichestRoom) {
        ctx.save();
        ctx.strokeStyle = isLureRoom
          ? `rgba(196, 68, 68, ${(0.62 + 0.3 * upPulse).toFixed(2)})`
          : `rgba(218, 174, 78, ${(0.62 + 0.3 * upPulse).toFixed(2)})`;
        ctx.lineWidth = isLureRoom ? 3.8 : 3.0;
        for (const [bx, by, bw, bh] of rects) {
          ctx.strokeRect(bx * TILE_SIZE + 2, by * TILE_SIZE + 2, bw * TILE_SIZE - 4, bh * TILE_SIZE - 4);
        }
        ctx.restore();
      }
      const graveTag = rState.hasGrave ? ' [聚財+20%]' : '';
      const overdriveTag = rState.overdriveTimer > 0 ? ' [超載]' : '';
      const bountyTag = isBountyRoom ? ' [懸賞+30%]' : (isRichestRoom ? ' [首富目標]' : '');
      const lureTag = isLureRoom ? ' [引鬼目標]' : '';
      const duoTag = rState.isDuo ? ` [${livingOwners.length}/2人]` : '';
      let label;
      if (livingOwners.length > 0) {
        label = `${def.name} · ${livingOwners.map(o => o.name).join(' & ')}${duoTag}${graveTag}${overdriveTag}${bountyTag}${lureTag}`;
      } else if (rState.ownerDead) {
        label = `${def.name} · (陣亡)${graveTag}`;
      } else {
        label = `${def.name} · ${rState.isDuo ? '雙人空房' : '空房'}${duoTag}${graveTag}`;
      }
      const lx = (def.labelPos ? def.labelPos[0] : def.x) * TILE_SIZE;
      const ly = (def.labelPos ? def.labelPos[1] : def.y) * TILE_SIZE;
      ctx.fillText(label, lx + 6, ly + 14);
    }

    // 3. Hallway Hunter Equipment Drops
    if (state.drops && state.drops.length > 0) {
      this.drawDrops(ctx, state.drops, state.elapsed, visL, visR, visT, visB);
    }

    // 4. Doors, Beds & Buildings (viewport culled + green upgradeable frames)
    for (const rState of state.rooms) {
      const def = this.roomDefs[rState.id] || ROOM_DEFS[rState.id];
      const rx = (def.x - 1) * TILE_SIZE;
      const ry = (def.y - 1) * TILE_SIZE;
      const rw = (def.w + 2) * TILE_SIZE;
      const rh = (def.h + 2) * TILE_SIZE;
      if (rx + rw < visL || rx > visR || ry + rh < visT || ry > visB) continue;

      const isMine = showUpgradeHighlights && mySleeper.roomId === rState.id;

      this.drawDoor(ctx, def, rState, isMine && this.canUpgradeDoor(mySleeper, rState), upPulse);
      const beds = (rState.beds && rState.beds.length > 0)
        ? rState.beds
        : getRoomBedCoords(def).map((c, idx) => ({ idx, tx: c[0], ty: c[1], ownerId: rState.ownerId, bedLv: rState.bedLv }));
      for (const bed of beds) {
        const isMyBed = isMine && bed.ownerId === myPlayerId;
        this.drawBed(ctx, def, rState, state, isMyBed && this.canUpgradeBed(mySleeper, rState, bed.bedLv), upPulse, myPlayerId, bed);
      }

      for (const b of rState.buildings) {
        const canUp = isMine && this.canUpgradeBuilding(b, mySleeper, rState);
        this.drawBuilding(ctx, b, rState, canUp, upPulse, state);
      }
    }

    // 5. Walking Sleepers
    for (const s of state.sleepers) {
      if (!s.alive || s.state !== 'walking') continue;
      const sp = this.getSmoothXY('s_' + s.id, s.x, s.y, dt);
      if (sp.x < visL || sp.x > visR || sp.y < visT || sp.y > visB) continue;
      this.drawSleeperWalking(ctx, s, sp.x, sp.y, s.id === myPlayerId);
    }

    // 6. Projectiles & Electromagnetic Coil Arcs
    for (const p of state.projectiles) {
      const pp = this.getSmoothXY('p_' + p.id, p.x, p.y, dt);
      if (pp.x < visL || pp.x > visR || pp.y < visT || pp.y > visB) continue;
      const pImg = p.lv >= 6 ? this.images.proj_2 : this.images.proj_1;
      ctx.save();
      ctx.translate(pp.x, pp.y);
      if (p.branch === 'frost') {
        ctx.fillStyle = '#9bb5c9';
        ctx.strokeStyle = '#dce8f2';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, Math.min(7, 4 + p.lv * 0.25), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (pImg) {
        ctx.rotate(pp.angle || 0);
        const sz = p.lv >= 6 ? 26 : Math.min(22, 16 + p.lv * 0.9);
        ctx.drawImage(pImg, -sz / 2, -sz / 2, sz, sz);
      } else {
        const radius = Math.min(7, 3.2 + p.lv * 0.35);
        ctx.fillStyle = p.lv >= 6 ? '#d98c3a' : '#d6c18f';
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const arc of this.arcs) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, arc.life / arc.maxLife);
      ctx.strokeStyle = '#d4a957';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(arc.fx, arc.fy);
      const midX = (arc.fx + arc.tx) / 2 + (Math.random() - 0.5) * 18;
      const midY = (arc.fy + arc.ty) / 2 + (Math.random() - 0.5) * 18;
      ctx.lineTo(midX, midY);
      ctx.lineTo(arc.tx, arc.ty);
      ctx.stroke();
      ctx.restore();
    }

    // 7. 倀鬼 Minions & Hunter Phantom Clones
    if (state.minions && state.minions.length > 0) {
      this.drawMinions(ctx, state.minions, dt, visL, visR, visT, visB, myPlayerId);
    }
    if (state.clones && state.clones.length > 0) {
      this.drawClones(ctx, state.clones, dt, visL, visR, visT, visB);
    }

    // 8. Dream Hunter(s)
    const huntersList = (state.hunters && state.hunters.length > 0) ? state.hunters : (state.hunter ? [state.hunter] : []);
    for (const h of huntersList) {
      if (!h || !h.alive) continue;
      const hp = this.getSmoothXY('h_' + h.id, h.x, h.y, dt);
      if (hp.x >= visL && hp.x <= visR && hp.y >= visT && hp.y <= visB) {
        this.drawHunter(ctx, h, hp.x, hp.y, state.prepTimer, h.id === myPlayerId);
      }
    }

    // 9. Attack Slashes, Debris Particles, Shockwaves, Tactical Pings & Floating Combat Text
    for (const sl of this.slashes) {
      if (sl.x < visL || sl.x > visR || sl.y < visT || sl.y > visB) continue;
      const p = 1 - (sl.life / sl.maxLife);
      const alpha = Math.max(0, 1 - p * p);
      const r = (sl.isCrit ? 34 : 26) * (0.75 + 0.35 * p);
      ctx.save();
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.angle);
      ctx.globalAlpha = alpha;
      const mainCol = sl.isCrit ? '#ffb454' : (sl.isMinion ? '#d96b96' : '#e05252');
      const coreCol = sl.isCrit ? '#fff3d6' : '#ffd8d8';
      const offsets = [-9, 0, 9];
      for (let k = 0; k < offsets.length; k++) {
        const oy = offsets[k];
        const span = 1.15 - Math.abs(k - 1) * 0.22;
        const startA = -span * (1 - p * 0.35);
        const endA = span * Math.min(1, p * 2.2 + 0.25);
        ctx.strokeStyle = mainCol;
        ctx.lineWidth = (sl.isCrit ? 4.2 : 3.0) * (1 - p * 0.45);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(-8, oy, r, startA, endA);
        ctx.stroke();

        ctx.strokeStyle = coreCol;
        ctx.lineWidth = (sl.isCrit ? 1.8 : 1.3) * (1 - p * 0.5);
        ctx.beginPath();
        ctx.arc(-8, oy, r, startA + 0.08, endA);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (this.particles.length > 0) {
      for (const pt of this.particles) {
        if (pt.x < visL || pt.x > visR || pt.y < visT || pt.y > visB) continue;
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      }
      ctx.globalAlpha = 1;
    }

    for (const sw of this.shockwaves) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sw.life / sw.maxLife);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const pg of this.pings) {
      if (pg.x < visL - 80 || pg.x > visR + 80 || pg.y < visT - 80 || pg.y > visB + 80) continue;
      const frac = pg.life / pg.maxLife;
      const wave = ((1 - frac) * 3) % 1;
      const col = pg.role === 'hunter' ? '#d46a6a' : '#e0b868';
      ctx.save();
      ctx.globalAlpha = Math.min(1, frac * 2.2) * (1 - wave * 0.75);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(pg.x, pg.y, 18 + wave * 42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, frac * 2.5);
      ctx.font = '700 12px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
      const pw = ctx.measureText(pg.label).width + 14;
      ctx.fillRect(pg.x - pw / 2, pg.y - 34, pw, 18);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.strokeRect(pg.x - pw / 2, pg.y - 34, pw, 18);
      ctx.fillStyle = col;
      ctx.fillText(pg.label, pg.x, pg.y - 21);
      ctx.restore();
    }

    for (const f of this.floaters) {
      if (f.x < visL || f.x > visR || f.y < visT || f.y > visB) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.font = '700 13px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0b0d10';
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // Production floating gold/power popups using generated PNG icons
    const goldIco = this.images.icon_gold;
    const powerIco = this.images.icon_power;
    for (const inf of this.incomeFloaters) {
      if (inf.x < visL || inf.x > visR || inf.y < visT || inf.y > visB) continue;
      const p = inf.life / inf.maxLife;
      const alpha = p < 0.28 ? (p / 0.28) : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.translate(inf.x, inf.y);

      const isGold = inf.kind === 'gold';
      const label = `+${inf.amt}`;
      ctx.font = '700 11.5px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'left';

      const ico = isGold ? goldIco : powerIco;
      if (ico) {
        ctx.drawImage(ico, -12, -11, 13, 13);
      } else {
        ctx.fillStyle = isGold ? '#d4a957' : '#8da9c4';
        ctx.beginPath();
        ctx.arc(-5, -4, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(8, 10, 14, 0.9)';
      ctx.fillText(label, 3, 0.5);
      ctx.fillStyle = isGold ? '#ebd299' : '#c7d9ea';
      ctx.fillText(label, 2, -0.5);
      ctx.restore();
    }

    ctx.restore();

    // Prune stale smoothPos keys (e.g. expired projectiles) periodically to keep Map tiny
    if (this._frameCount % 90 === 0 && this.smoothPos.size > 32) {
      for (const k of this.smoothPos.keys()) {
        if (!this._seenSmoothKeys.has(k)) this.smoothPos.delete(k);
      }
    }

    // 10. Subtle Vintage Edge Indicators & Top-Right Minimap
    if (!this.lowPowerMode) {
      if (state.modeState?.kind === 'swap_curse' && state.phase === 'hunt' && state.modeState.swapRemain <= 5) {
        const pulse = 0.14 + 0.08 * Math.sin(state.elapsed * 10);
        ctx.save();
        ctx.strokeStyle = `rgba(176, 132, 168, ${(pulse + 0.30).toFixed(2)})`;
        ctx.lineWidth = 7;
        ctx.strokeRect(4, 4, vw - 8, vh - 8);
        ctx.restore();
      } else if ((state.modeState?.kind === 'bounty_boss' && state.modeState.hornTimer > 0) ||
                 (state.modeState?.kind === 'blood_eclipse' && state.modeState.overloadTimer > 0)) {
        ctx.save();
        ctx.strokeStyle = 'rgba(218, 174, 78, 0.40)';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, vw - 6, vh - 6);
        ctx.restore();
      } else if (state.modeState?.kind === 'infection' && state.modeState.surgeTimer > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(94, 146, 114, 0.38)';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, vw - 6, vh - 6);
        ctx.restore();
      }
    }
    if (state.modeState?.kind === 'traitor' && state.modeState.blackoutTimer > 0) {
      const pulse = 0.22 + 0.08 * Math.sin(state.elapsed * 8);
      ctx.save();
      if (!this._blackoutGrad) {
        const grad = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.25, vw / 2, vh / 2, Math.max(vw, vh) * 0.72);
        grad.addColorStop(0, 'rgba(60, 8, 12, 0.08)');
        grad.addColorStop(1, 'rgba(130, 12, 22, 0.50)');
        this._blackoutGrad = grad;
      }
      ctx.globalAlpha = 0.72 + pulse * 0.5;
      ctx.fillStyle = this._blackoutGrad;
      ctx.fillRect(0, 0, vw, vh);
      ctx.restore();
    }
    this.drawMinimap(ctx, vw, state, myPlayerId, sleeperById);
  }

  drawDrops(ctx, drops, elapsed, visL, visR, visT, visB) {
    const pulse = 0.65 + 0.35 * Math.sin(elapsed * 4.0);
    for (const dr of drops) {
      if (dr.x < visL || dr.x > visR || dr.y < visT || dr.y > visB) continue;
      const def = HUNTER_DROP_DEFS[dr.type];
      const img = def ? this.images[def.sprite] : null;
      ctx.save();
      ctx.translate(dr.x, dr.y);

      ctx.strokeStyle = `rgba(184, 76, 68, ${0.45 + 0.35 * pulse})`;
      ctx.fillStyle = 'rgba(140, 42, 42, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (img) {
        ctx.drawImage(img, -19, -19, 38, 38);
      }

      const label = `${def ? def.name : '裝備'} ${dr.ttl}s`;
      ctx.font = '600 10px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0a0c0e';
      ctx.fillText(label, 1, 31);
      ctx.fillStyle = dr.ttl <= 6 ? '#e07a7a' : '#e8c488';
      ctx.fillText(label, 0, 30);
      ctx.restore();
    }
  }

  drawMinions(ctx, minions, dt, visL, visR, visT, visB, myPlayerId) {
    const img = this.images.minion;
    for (const m of minions) {
      const mp = this.getSmoothXY('m_' + m.id, m.x, m.y, dt);
      if (mp.x < visL || mp.x > visR || mp.y < visT || mp.y > visB) continue;
      ctx.save();
      ctx.translate(mp.x, mp.y);

      const isMyMinion = m.sleeperId && m.sleeperId === myPlayerId;
      ctx.strokeStyle = isMyMinion ? 'rgba(235, 198, 114, 0.92)' : 'rgba(156, 70, 104, 0.55)';
      ctx.fillStyle = isMyMinion ? 'rgba(168, 72, 108, 0.28)' : 'rgba(92, 34, 58, 0.22)';
      ctx.lineWidth = isMyMinion ? 2.4 : 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, isMyMinion ? 25 : 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      if (Math.cos(m.facing || 0) < -0.1) ctx.scale(-1, 1);
      const scale = 1 + ((m.lv || 1) - 1) * 0.02;
      const sz = Math.min(58, 46 * scale);
      if (img) {
        ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
      } else {
        ctx.fillStyle = '#7a3552';
        ctx.beginPath();
        ctx.arc(0, 0, 15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      const label = `${m.name} Lv.${m.lv || 1}`;
      ctx.font = '600 10.5px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090a0d';
      ctx.fillText(label, 1, -30);
      ctx.fillStyle = '#d9a0b8';
      ctx.fillText(label, 0, -31);

      const bw = 44;
      const ratio = Math.max(0, Math.min(1, m.hp / m.maxHp));
      ctx.fillStyle = 'rgba(10, 12, 16, 0.85)';
      ctx.fillRect(-bw / 2, -26, bw, 5);
      ctx.fillStyle = '#a8486c';
      ctx.fillRect(-bw / 2 + 1, -25, (bw - 2) * ratio, 3);
      ctx.restore();
    }
  }

  drawClones(ctx, clones, dt, visL, visR, visT, visB) {
    for (const c of clones) {
      const cp = this.getSmoothXY('cl_' + c.id, c.x, c.y, dt);
      if (cp.x < visL || cp.x > visR || cp.y < visT || cp.y > visB) continue;
      const spriteKey = getHunterSpriteKey(c.lv || 1);
      const img = this.images[spriteKey] || this.images.hunter;
      ctx.save();
      ctx.translate(cp.x, cp.y);

      ctx.strokeStyle = 'rgba(186, 200, 218, 0.58)';
      ctx.fillStyle = 'rgba(71, 85, 105, 0.24)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, 25, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.save();
      ctx.globalAlpha = 0.54;
      if (Math.cos(c.facing || 0) < -0.1) ctx.scale(-1, 1);
      const sz = 54;
      if (img) {
        ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
      } else {
        ctx.fillStyle = '#64748b';
        ctx.beginPath();
        ctx.arc(0, 0, 17, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      const label = `虛影 ${Math.ceil(c.ttl)}s`;
      ctx.font = '600 10.5px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090a0d';
      ctx.fillText(label, 1, -33);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(label, 0, -34);

      const bw = 46;
      const ratio = Math.max(0, Math.min(1, c.hp / Math.max(1, c.maxHp)));
      ctx.fillStyle = 'rgba(10, 12, 16, 0.85)';
      ctx.fillRect(-bw / 2, -28, bw, 5);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(-bw / 2 + 1, -27, (bw - 2) * ratio, 3);
      ctx.restore();
    }
  }

  drawDoor(ctx, def, rState, canUpgrade, upPulse) {
    const [dx, dy] = def.door;
    const px = dx * TILE_SIZE;
    const py = dy * TILE_SIZE;
    const cx = px + TILE_SIZE / 2;
    const cy = py + TILE_SIZE / 2;
    const horiz = (def.facing === 'N' || def.facing === 'S');

    if (rState.doorBroken) {
      const brokenImg = this.images.door_broken;
      if (brokenImg) {
        ctx.save();
        ctx.translate(cx, cy);
        if (!horiz) ctx.rotate(Math.PI / 2);
        ctx.drawImage(brokenImg, -TILE_SIZE * 0.52, -TILE_SIZE * 0.52, TILE_SIZE * 1.04, TILE_SIZE * 1.04);
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(72, 46, 32, 0.45)';
        ctx.fillRect(px + 6, py + 6, TILE_SIZE - 12, TILE_SIZE - 12);
      }
      if (rState.ownerId && !rState.ownerDead && (rState.doorRebuildCd || 0) > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
        ctx.fillRect(px + 8, cy - 9, TILE_SIZE - 16, 18);
        ctx.fillStyle = '#fbbf24';
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.ceil(rState.doorRebuildCd)}s`, cx, cy);
        ctx.restore();
      }
      return;
    }

    if (!rState.doorClosed) {
      ctx.fillStyle = 'rgba(130, 108, 78, 0.25)';
      ctx.fillRect(px + 4, py + 4, TILE_SIZE - 8, TILE_SIZE - 8);
      return;
    }

    const spriteKey = getDoorSpriteKey(rState.doorLv);
    const img = this.images[spriteKey];
    const hit = this.doorHits.get(rState.id);
    let shakeX = 0;
    let shakeY = 0;
    let hitAlpha = 0;
    if (hit) {
      const prog = hit.t / hit.dur;
      const damp = 1 - prog;
      const osc = Math.sin(hit.t * 68);
      if (horiz) {
        shakeY = osc * hit.intensity * damp;
        shakeX = Math.cos(hit.t * 52) * hit.intensity * 0.35 * damp;
      } else {
        shakeX = osc * hit.intensity * damp;
        shakeY = Math.cos(hit.t * 52) * hit.intensity * 0.35 * damp;
      }
      hitAlpha = Math.max(0, damp);
    }

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) {
      ctx.translate(shakeX, shakeY);
    }
    if (img) {
      ctx.save();
      ctx.translate(cx, cy);
      if (!horiz) ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -TILE_SIZE * 0.52, -TILE_SIZE * 0.52, TILE_SIZE * 1.04, TILE_SIZE * 1.04);
      ctx.restore();
    } else {
      ctx.fillStyle = '#5f6870';
      if (horiz) ctx.fillRect(px + 2, py + 16, TILE_SIZE - 4, 24);
      else ctx.fillRect(px + 16, py + 2, 24, TILE_SIZE - 4);
    }

    if (hit && hitAlpha > 0.02) {
      ctx.save();
      ctx.fillStyle = hit.blocked
        ? `rgba(228, 192, 108, ${(0.38 * hitAlpha).toFixed(3)})`
        : (hit.isCrit ? `rgba(255, 168, 76, ${(0.52 * hitAlpha).toFixed(3)})` : `rgba(235, 92, 82, ${(0.44 * hitAlpha).toFixed(3)})`);
      ctx.fillRect(px + 3, py + 3, TILE_SIZE - 6, TILE_SIZE - 6);
      ctx.strokeStyle = hit.blocked
        ? `rgba(255, 232, 166, ${(0.9 * hitAlpha).toFixed(3)})`
        : `rgba(255, 224, 210, ${(0.88 * hitAlpha).toFixed(3)})`;
      ctx.lineWidth = hit.isCrit ? 2.6 : 1.8;
      ctx.strokeRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4);
      ctx.restore();
    }

    if (canUpgrade) {
      this.drawUpgradeFrame(ctx, px, py, upPulse);
    }

    if (rState.shieldTimer > 0) {
      ctx.strokeStyle = '#d4af64';
      ctx.lineWidth = 3;
      ctx.strokeRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2);
    }

    ctx.fillStyle = 'rgba(12, 14, 18, 0.82)';
    ctx.fillRect(cx - 14, cy - 7, 28, 13);
    ctx.fillStyle = '#f2ece0';
    ctx.font = '700 9.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`門${rState.doorLv}`, cx, cy + 3);

    const ratio = Math.max(0, Math.min(1, rState.doorHp / rState.doorMaxHp));
    if (ratio < 1 || rState.shieldTimer > 0 || rState.repairBurstTimer > 0) {
      const bw = TILE_SIZE - 6;
      const bx = px + 3;
      const by = py - 7;
      ctx.fillStyle = 'rgba(12, 14, 18, 0.85)';
      ctx.fillRect(bx, by, bw, 6);
      ctx.fillStyle = rState.shieldTimer > 0 ? '#d4af64' : (ratio < 0.35 ? '#b84242' : '#5e8c6a');
      ctx.fillRect(bx + 1, by + 1, (bw - 2) * ratio, 4);
    }
    ctx.restore();
  }

  drawBed(ctx, def, rState, state, canUpgrade, upPulse, myPlayerId, bedObj = null) {
    const bx = bedObj ? bedObj.tx : def.bed[0];
    const by = bedObj ? bedObj.ty : def.bed[1];
    const bedLv = bedObj ? bedObj.bedLv : rState.bedLv;
    const bedOwnerId = bedObj ? bedObj.ownerId : rState.ownerId;
    const px = bx * TILE_SIZE;
    const py = by * TILE_SIZE;
    const spriteKey = getBedSpriteKey(bedLv);
    const img = this.images[spriteKey] || this.images.bed;

    const popScale = this.getPopScale(bx, by);
    const owner = bedOwnerId ? state.sleepers.find(s => s.id === bedOwnerId) : null;

    ctx.save();
    ctx.save();
    if (popScale !== 1) {
      ctx.translate(px + TILE_SIZE / 2, py + TILE_SIZE / 2);
      ctx.scale(popScale, popScale);
      ctx.translate(-(px + TILE_SIZE / 2), -(py + TILE_SIZE / 2));
    }
    if (img) {
      ctx.drawImage(img, px - 2, py - 2, TILE_SIZE + 4, TILE_SIZE + 4);
    } else {
      ctx.fillStyle = '#6b655c';
      ctx.fillRect(px + 6, py + 4, TILE_SIZE - 12, TILE_SIZE - 8);
    }
    if (owner && owner.alive && owner.state === 'sleeping') {
      const sbImg = this.images.sleeper_bed;
      if (sbImg) {
        ctx.drawImage(sbImg, px + TILE_SIZE * 0.14, py + TILE_SIZE * 0.14, TILE_SIZE * 0.72, TILE_SIZE * 0.76);
      } else {
        ctx.fillStyle = '#38302a';
        ctx.beginPath();
        ctx.arc(px + TILE_SIZE / 2, py + 17, 8.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    if (owner && owner.alive && owner.state === 'sleeping') {

      if (canUpgrade) {
        this.drawUpgradeFrame(ctx, px, py, upPulse);
      }

      ctx.fillStyle = 'rgba(15, 18, 22, 0.86)';
      ctx.fillRect(px + 7, py + TILE_SIZE - 15, TILE_SIZE - 14, 13);
      ctx.fillStyle = '#e4c47a';
      ctx.font = '700 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`床 Lv.${bedLv}`, px + TILE_SIZE / 2, py + TILE_SIZE - 5);

      // Sleeper name tag directly above head while in bed
      const isMe = owner.id === myPlayerId;
      ctx.font = '600 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      const nameText = owner.name;
      const tw = ctx.measureText(nameText).width;
      const pw = Math.max(36, tw + 12);
      const ph = 16;
      const cx = px + TILE_SIZE / 2;
      const ny = py - 15;
      ctx.fillStyle = 'rgba(11, 14, 19, 0.84)';
      ctx.strokeStyle = isMe ? 'rgba(218, 178, 102, 0.72)' : 'rgba(180, 192, 208, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(cx - pw / 2, ny, pw, ph, 5);
      } else {
        ctx.rect(cx - pw / 2, ny, pw, ph);
      }
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isMe ? '#ebd299' : '#e8e5de';
      ctx.fillText(nameText, cx, ny + 12);
    }
    ctx.restore();
  }

  drawBuilding(ctx, b, rState, canUpgrade, upPulse, state = null) {
    const px = b.tx * TILE_SIZE;
    const py = b.ty * TILE_SIZE;
    const cx = px + TILE_SIZE / 2;
    const cy = py + TILE_SIZE / 2;
    const spriteKey = getBuildingSpriteKey(b.type, b.lv, b.branch);
    const img = this.images[spriteKey] || this.images[b.type];

    const popScale = (b.type === 'mine' || b.type === 'console') ? this.getPopScale(b.tx, b.ty) : 1;
    ctx.save();
    ctx.translate(cx, cy);
    if (popScale !== 1) {
      ctx.scale(popScale, popScale);
    }
    if (b.type === 'turret') {
      let aimAngle = b.angle || 0;
      if (state && state.phase === 'hunt' && !(b.stunTimer > 0)) {
        const hasWatchtower = rState && rState.buildings && rState.buildings.some(x => x.type === 'watchtower');
        const maxR = getTurretEffectiveStats(b.lv, b.branch).range * (hasWatchtower ? 1.22 : 1.0) * TILE_SIZE;
        let bestD = maxR;
        const hList = state.hunters || [];
        for (let i = 0; i < hList.length; i++) {
          const h = hList[i];
          if (!h.alive || h.locked) continue;
          const d = Math.hypot(h.x - cx, h.y - cy);
          if (d <= bestD) { bestD = d; aimAngle = Math.atan2(h.y - cy, h.x - cx); }
        }
      }
      ctx.rotate(aimAngle);
    }
    if (img) {
      ctx.drawImage(img, -TILE_SIZE * 0.47, -TILE_SIZE * 0.47, TILE_SIZE * 0.94, TILE_SIZE * 0.94);
    } else {
      ctx.fillStyle = '#5a636e';
      ctx.fillRect(-18, -18, 36, 36);
    }
    ctx.restore();

    if (canUpgrade) {
      this.drawUpgradeFrame(ctx, px, py, upPulse);
    }

    if (b.type === 'mystery_box' && rState && rState.mysteryCd <= 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(216, 178, 92, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(px + 3, py + 3, TILE_SIZE - 6, TILE_SIZE - 6);
      ctx.restore();
    }

    if (b.abandoned) {
      ctx.save();
      ctx.fillStyle = 'rgba(18, 22, 28, 0.85)';
      ctx.fillRect(px + 2, py + 2, 26, 12);
      ctx.fillStyle = '#c8b482';
      ctx.font = '700 9px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('遺留', px + 15, py + 11);
      ctx.restore();
    }

    if (b.stunTimer > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(158, 48, 48, 0.55)';
      ctx.fillRect(px + 4, py + 4, TILE_SIZE - 8, TILE_SIZE - 8);
      ctx.fillStyle = '#f5d6d6';
      ctx.font = '700 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('眩暈', cx, cy + 4);
      ctx.restore();
    }

    if (rState && rState.ownerDead && b.type !== 'grave') {
      ctx.save();
      ctx.strokeStyle = 'rgba(224, 178, 86, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(px + 2, py + 2, TILE_SIZE - 4, TILE_SIZE - 4);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(20, 18, 12, 0.88)';
      ctx.fillRect(px + 2, py + 2, 26, 12);
      ctx.fillStyle = '#f2cc78';
      ctx.font = '700 9px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('可售', px + 15, py + 11);
      ctx.restore();
    }

    if (b.type === 'turret' && b.branch && TURRET_BRANCHES[b.branch]) {
      ctx.save();
      const shortLbl = TURRET_BRANCHES[b.branch].short;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.88)';
      ctx.fillRect(px + 2, py + TILE_SIZE - 14, 30, 12);
      ctx.fillStyle = '#93c5fd';
      ctx.font = '700 8.5px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(shortLbl, px + 17, py + TILE_SIZE - 5);
      ctx.restore();
    }

    if (['turret', 'console', 'mine', 'repair'].includes(b.type)) {
      ctx.fillStyle = 'rgba(14, 16, 20, 0.86)';
      ctx.fillRect(px + TILE_SIZE - 22, py + TILE_SIZE - 14, 20, 12);
      ctx.fillStyle = canUpgrade ? '#6ee7b7' : '#dfc180';
      ctx.font = '700 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`L${b.lv}`, px + TILE_SIZE - 12, py + TILE_SIZE - 5);
    }
  }

  drawSleeperWalking(ctx, s, sx, sy, isMe) {
    ctx.save();
    ctx.translate(sx, sy);

    if (s.invulnTimer > 0) {
      ctx.strokeStyle = 'rgba(110, 231, 183, 0.92)';
      ctx.fillStyle = 'rgba(110, 231, 183, 0.18)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, 27, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (isMe) {
      ctx.strokeStyle = 'rgba(200, 162, 88, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    if (Math.cos(s.facing || 0) < -0.1) ctx.scale(-1, 1);
    const img = this.images.sleeper;
    if (img) {
      ctx.drawImage(img, -24, -24, 48, 48);
    } else {
      ctx.fillStyle = '#5c826a';
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.font = '600 11px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    const slpLabel = s.invulnTimer > 0 ? `${s.name} · 無敵 ${Math.ceil(s.invulnTimer)}s` : s.name;
    ctx.fillStyle = '#0a0c0e';
    ctx.fillText(slpLabel, 1, -27);
    ctx.fillStyle = s.invulnTimer > 0 ? '#86efac' : (isMe ? '#ebd299' : '#d8d5ce');
    ctx.fillText(slpLabel, 0, -28);
    ctx.restore();
  }

  drawHunter(ctx, h, hx, hy, prepTimer, isMe = false) {
    ctx.save();
    ctx.translate(hx, hy);

    if (isMe) {
      ctx.strokeStyle = 'rgba(232, 198, 114, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 31, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (h.locked) {
      ctx.strokeStyle = 'rgba(176, 58, 58, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (h.frenzyTimer > 0) {
      ctx.strokeStyle = 'rgba(205, 68, 52, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (h.rootTimer > 0) {
      ctx.strokeStyle = '#c8a258';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-26, -26, 52, 52);
    }
    if (h.frostTimer > 0) {
      ctx.strokeStyle = 'rgba(155, 181, 201, 0.85)';
      ctx.fillStyle = 'rgba(125, 154, 178, 0.16)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const spriteKey = getHunterSpriteKey(h.lv);
    const img = this.images[spriteKey] || this.images.hunter;

    ctx.save();
    if (Math.cos(h.facing || 0) < -0.1) ctx.scale(-1, 1);
    const isTitan = h.name && h.name.includes('泰坦');
    const scale = (1 + (h.lv - 1) * 0.032) * (isTitan ? 1.38 : 1.0);
    const size = Math.min(isTitan ? 108 : 78, 56 * scale);
    if (img) {
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
    } else {
      ctx.fillStyle = '#9e3535';
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.font = '700 12px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    const statusTag = h.locked
      ? `禁錮 ${Math.ceil(prepTimer)}s`
      : (h.stunTimer > 0 ? '定身中' : (h.rootTimer > 0 ? '受困中' : (h.frostTimer > 0 ? '冰緩中' : (h.healing ? '回血中' : ''))));
    const title = `${h.name} · ${getHunterTitle(h.lv)} Lv.${h.lv}${statusTag ? ' · ' + statusTag : ''}`;
    ctx.fillStyle = '#08090c';
    ctx.fillText(title, 1, -43);
    ctx.fillStyle = '#e69595';
    ctx.fillText(title, 0, -44);

    const bw = 66;
    const ratio = Math.max(0, Math.min(1, h.hp / h.maxHp));
    ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
    ctx.fillRect(-bw / 2, -38, bw, 7);
    ctx.fillStyle = '#b83c3c';
    ctx.fillRect(-bw / 2 + 1, -37, (bw - 2) * ratio, 5);

    ctx.restore();
  }

  drawMinimap(ctx, vw, state, myPlayerId, sleeperById = null) {
    const isPortraitPhone = vw <= 768 && this.vh > vw;
    const compact = vw < 768;
    const safeTop = this.safeTop || 0;
    const mw = isPortraitPhone
      ? Math.min(112, Math.max(92, Math.round(vw * 0.28)))
      : (compact ? 124 : 172);
    const mh = Math.round(mw * (MAP_ROWS / MAP_COLS));
    const mx = vw - mw - (isPortraitPhone ? 8 : (compact ? 10 : 14));
    const my = isPortraitPhone ? Math.round(80 + safeTop) : (compact ? 92 : 62);
    this.minimapRect = { x: mx, y: my, w: mw, h: mh };

    ctx.save();
    ctx.fillStyle = 'rgba(14, 17, 21, 0.90)';
    ctx.fillRect(mx, my, mw, mh);
    ctx.strokeStyle = this.minimapDragging ? '#e0b868' : '#3a4452';
    ctx.lineWidth = this.minimapDragging ? 2 : 1.5;
    ctx.strokeRect(mx, my, mw, mh);

    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    for (const rState of state.rooms) {
      const def = this.roomDefs[rState.id] || ROOM_DEFS[rState.id];
      const ownerIds = rState.ownerIds || (rState.ownerId ? [rState.ownerId] : []);
      const isMine = ownerIds.includes(myPlayerId);
      const hasAlive = ownerIds.some(id => (sleeperById ? sleeperById.get(id) : state.sleepers.find(s => s.id === id))?.alive);
      const msMini = state.modeState;
      const isMiniLure = (msMini?.kind === 'chaos_royale' || msMini?.kind === 'traitor') && msMini.lureRoomId === rState.id;
      const isMiniBounty = (msMini?.kind === 'chaos_royale' && msMini.bountyRoomId === rState.id) ||
                           (msMini?.kind === 'gold_rush' && msMini.richestRoomId === rState.id);
      if (isMiniLure) {
        ctx.fillStyle = 'rgba(196, 68, 68, 0.72)';
      } else if (isMiniBounty) {
        ctx.fillStyle = 'rgba(218, 174, 78, 0.68)';
      } else if (isMine) {
        ctx.fillStyle = 'rgba(200, 162, 88, 0.58)';
      } else if (hasAlive) {
        ctx.fillStyle = rState.isDuo ? 'rgba(116, 152, 186, 0.50)' : 'rgba(92, 130, 106, 0.45)';
      } else if (rState.isDuo) {
        ctx.fillStyle = 'rgba(116, 152, 186, 0.28)';
      } else if (rState.hasGrave) {
        ctx.fillStyle = 'rgba(182, 148, 76, 0.35)';
      } else {
        ctx.fillStyle = 'rgba(65, 72, 82, 0.35)';
      }
      const rects = def.rects || [[def.x, def.y, def.w, def.h]];
      for (const [bx, by, bw, bh] of rects) {
        ctx.fillRect(
          mx + bx * TILE_SIZE * sx,
          my + by * TILE_SIZE * sy,
          bw * TILE_SIZE * sx,
          bh * TILE_SIZE * sy
        );
      }
    }

    if (state.drops) {
      for (const dr of state.drops) {
        ctx.fillStyle = '#d4af64';
        ctx.fillRect(mx + dr.x * sx - 2, my + dr.y * sy - 2, 4, 4);
      }
    }

    if (state.minions) {
      for (const m of state.minions) {
        ctx.fillStyle = '#a8486c';
        ctx.beginPath();
        ctx.arc(mx + m.x * sx, my + m.y * sy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (state.clones) {
      for (const cl of state.clones) {
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(mx + cl.x * sx, my + cl.y * sy, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (const s of state.sleepers) {
      if (!s.alive) continue;
      ctx.fillStyle = s.id === myPlayerId ? '#ebd299' : '#7cb08d';
      ctx.beginPath();
      ctx.arc(mx + s.x * sx, my + s.y * sy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    const huntersList = (state.hunters && state.hunters.length > 0) ? state.hunters : (state.hunter ? [state.hunter] : []);
    for (const h of huntersList) {
      if (!h || !h.alive) continue;
      const hmx = mx + h.x * sx;
      const hmy = my + h.y * sy;
      ctx.fillStyle = '#e04f4f';
      ctx.beginPath();
      ctx.arc(hmx, hmy, 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (h.id === myPlayerId) {
        ctx.strokeStyle = '#f5d487';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    for (const pg of this.pings) {
      const px = mx + pg.x * sx;
      const py = my + pg.y * sy;
      ctx.strokeStyle = pg.role === 'hunter' ? '#e06c6c' : '#ebd299';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, 4.5 + ((1 - pg.life / pg.maxLife) * 6 % 5), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Live camera viewport rectangle on minimap (draggable & clickable)
    const viewW = (vw / this.cam.zoom) * sx;
    const viewH = (this.vh / this.cam.zoom) * sy;
    const vx = Math.max(mx, Math.min(mx + mw - Math.min(mw, viewW), mx + this.cam.x * sx - viewW / 2));
    const vy = Math.max(my, Math.min(my + mh - Math.min(mh, viewH), my + this.cam.y * sy - viewH / 2));
    ctx.strokeStyle = this.minimapDragging ? 'rgba(245, 212, 135, 0.96)' : 'rgba(224, 188, 114, 0.72)';
    ctx.lineWidth = 1.3;
    ctx.strokeRect(vx, vy, Math.min(mw, viewW), Math.min(mh, viewH));
    ctx.restore();
  }
}
