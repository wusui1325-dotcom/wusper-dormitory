import {
  TILE_SIZE, MAP_COLS, MAP_ROWS, WORLD_W, WORLD_H,
  T_HALL, T_WALL, T_ROOM, T_DOOR, T_BED, T_HEAL,
  ROOM_DEFS, HUNTER_SPAWNS, DOOR_LEVELS, TURRET_LEVELS, HUNTER_DROP_DEFS,
  getBedSpriteKey, getDoorSpriteKey, getBuildingSpriteKey, getHunterSpriteKey, getHunterTitle,
  createMapGrid,
} from './constants.js?v=20261227-1';

const ASSET_FILES = {
  sleeper: '/assets/sleeper.png?v=20261227-1',
  sleeper_bed: '/assets/sleeper_bed.png?v=20261227-1',
  hunter: '/assets/hunter.png?v=20261227-1',
  hunter_2: '/assets/hunter_2.png?v=20261227-1',
  hunter_3: '/assets/hunter_3.png?v=20261227-1',
  minion: '/assets/minion.png?v=20261227-1',
  // Beds (6 independent upgrade models)
  bed: '/assets/bed.png?v=20261227-1',
  bed_2: '/assets/bed_2.png?v=20261227-1',
  bed_3: '/assets/bed_3.png?v=20261227-1',
  bed_4: '/assets/bed_4.png?v=20261227-1',
  bed_5: '/assets/bed_5.png?v=20261227-1',
  bed_6: '/assets/bed_6.png?v=20261227-1',
  // Doors (5 independent upgrade models)
  door_1: '/assets/door_1.png?v=20261227-1',
  door_2: '/assets/door_2.png?v=20261227-1',
  door_3: '/assets/door_3.png?v=20261227-1',
  door_4: '/assets/door_4.png?v=20261227-1',
  door_5: '/assets/door_5.png?v=20261227-1',
  // Turrets (5 independent upgrade models)
  turret: '/assets/turret.png?v=20261227-1',
  turret_2: '/assets/turret_2.png?v=20261227-1',
  turret_3: '/assets/turret_3.png?v=20261227-1',
  turret_4: '/assets/turret_4.png?v=20261227-1',
  turret_5: '/assets/turret_5.png?v=20261227-1',
  // Consoles (5 independent upgrade models)
  console: '/assets/console.png?v=20261227-1',
  console_2: '/assets/console_2.png?v=20261227-1',
  console_3: '/assets/console_3.png?v=20261227-1',
  console_4: '/assets/console_4.png?v=20261227-1',
  console_5: '/assets/console_5.png?v=20261227-1',
  // Mines (4 independent upgrade models)
  mine: '/assets/mine.png?v=20261227-1',
  mine_2: '/assets/mine_2.png?v=20261227-1',
  mine_3: '/assets/mine_3.png?v=20261227-1',
  mine_4: '/assets/mine_4.png?v=20261227-1',
  // Repair Benches (2 independent upgrade models)
  repair: '/assets/repair.png?v=20261227-1',
  repair_2: '/assets/repair_2.png?v=20261227-1',
  // High-Tech, Black-Tech, Honey Badger Workshop & Lucky Grave (12 independent models)
  talisman: '/assets/talisman.png?v=20261227-1',
  fridge: '/assets/fridge.png?v=20261227-1',
  shield: '/assets/shield.png?v=20261227-1',
  atm: '/assets/atm.png?v=20261227-1',
  trap: '/assets/trap.png?v=20261227-1',
  spikes: '/assets/spikes.png?v=20261227-1',
  guillotine: '/assets/guillotine.png?v=20261227-1',
  watchtower: '/assets/watchtower.png?v=20261227-1',
  accelerator: '/assets/accelerator.png?v=20261227-1',
  coil: '/assets/coil.png?v=20261227-1',
  mystery_box: '/assets/mystery_box.png?v=20261227-1',
  grave: '/assets/grave.png?v=20261227-1',
  // Hunter hallway equipment drops (6 independent models)
  drop_axe: '/assets/drop_axe.png?v=20261227-1',
  drop_amulet: '/assets/drop_amulet.png?v=20261227-1',
  drop_armor: '/assets/drop_armor.png?v=20261227-1',
  drop_hourglass: '/assets/drop_hourglass.png?v=20261227-1',
  drop_book: '/assets/drop_book.png?v=20261227-1',
  drop_boots: '/assets/drop_boots.png?v=20261227-1',
  // Seamless floors & walls
  floor_room: '/assets/floor_room.jpg?v=20261227-1',
  floor_hall: '/assets/floor_hall.jpg?v=20261227-1',
  wall: '/assets/wall.jpg?v=20261227-1',
  // Map zones, broken door & projectiles
  heal_zone: '/assets/heal_zone.png?v=20261227-1',
  door_broken: '/assets/door_broken.png?v=20261227-1',
  proj_1: '/assets/proj_1.png?v=20261227-1',
  proj_2: '/assets/proj_2.png?v=20261227-1',
};

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.grid = createMapGrid();
    this.images = {};
    this.patterns = {};
    this.loaded = false;

    this.cam = {
      x: WORLD_W / 2,
      y: WORLD_H / 2,
      zoom: 1.0,
      lockedToPlayer: true,
    };
    this.selectedTile = null;
    this.floaters = [];
    this.shockwaves = [];
    this.arcs = [];
    // Smooth high-refresh (up to 120fps) entity interpolation cache
    this.smoothPos = new Map();
    this.vigCache = { w: 0, h: 0, grad: null };
    this.loadAssets();
  }

  loadAssets() {
    const entries = Object.entries(ASSET_FILES);
    let done = 0;
    for (const [key, src] of entries) {
      const img = new Image();
      img.onload = () => {
        this.images[key] = img;
        if (key === 'floor_room' || key === 'floor_hall' || key === 'wall') {
          this.patterns[key] = this.ctx.createPattern(img, 'repeat');
        }
        done++;
        if (done === entries.length) this.loaded = true;
      };
      img.src = src;
    }
  }

  resetSmooth() {
    this.smoothPos.clear();
  }

  getSmoothXY(key, x, y, dt) {
    let cur = this.smoothPos.get(key);
    if (!cur || Math.hypot(x - cur.x, y - cur.y) > 180) {
      cur = { x, y, angle: 0 };
      this.smoothPos.set(key, cur);
      return cur;
    }
    const dx = x - cur.x;
    const dy = y - cur.y;
    if (dx * dx + dy * dy > 0.25) {
      cur.angle = Math.atan2(dy, dx);
    }
    const alpha = Math.min(1, dt * 22);
    cur.x += dx * alpha;
    cur.y += dy * alpha;
    return cur;
  }

  addFloater(x, y, text, color = '#e6e1d6') {
    this.floaters.push({ x, y, text, color, life: 1.15, maxLife: 1.15 });
  }

  addShockwave(x, y, maxR, color = 'rgba(180, 62, 62, 0.75)') {
    this.shockwaves.push({ x, y, r: 16, maxR, color, life: 0.55, maxLife: 0.55 });
  }

  addArc(fx, fy, tx, ty) {
    this.arcs.push({ fx, fy, tx, ty, life: 0.25, maxLife: 0.25 });
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const cw = Math.floor(w * dpr);
    const ch = Math.floor(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(sx, sy) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    return {
      x: (sx - w / 2) / this.cam.zoom + this.cam.x,
      y: (sy - h / 2) / this.cam.zoom + this.cam.y,
    };
  }

  centerOn(wx, wy) {
    this.cam.x = wx;
    this.cam.y = wy;
  }

  render(state, myPlayerId, myRole, dt) {
    this.resize();
    const ctx = this.ctx;
    const vw = this.canvas.clientWidth;
    const vh = this.canvas.clientHeight;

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

    if (this.cam.lockedToPlayer && state) {
      let target = null;
      let key = null;
      if (myRole === 'hunter') {
        target = state.hunter;
        key = 'hunter';
      } else {
        target = state.sleepers.find(s => s.id === myPlayerId);
        if (target) key = 's_' + target.id;
      }
      if (target && key) {
        const sp = this.getSmoothXY(key, target.x, target.y, dt);
        const camAlpha = Math.min(1, dt * 10);
        this.cam.x += (sp.x - this.cam.x) * camAlpha;
        this.cam.y += (sp.y - this.cam.y) * camAlpha;
      }
    }

    this.cam.x = Math.max(0, Math.min(WORLD_W, this.cam.x));
    this.cam.y = Math.max(0, Math.min(WORLD_H, this.cam.y));

    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(0, 0, vw, vh);

    if (!state) return;

    ctx.save();
    ctx.translate(vw / 2, vh / 2);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    // 1. Hallway floor base
    if (this.patterns.floor_hall) {
      ctx.fillStyle = this.patterns.floor_hall;
      ctx.fillRect(TILE_SIZE, TILE_SIZE, WORLD_W - TILE_SIZE * 2, WORLD_H - TILE_SIZE * 2);
      ctx.fillStyle = 'rgba(10, 13, 18, 0.42)';
      ctx.fillRect(TILE_SIZE, TILE_SIZE, WORLD_W - TILE_SIZE * 2, WORLD_H - TILE_SIZE * 2);
    } else {
      ctx.fillStyle = '#1a1e24';
      ctx.fillRect(TILE_SIZE, TILE_SIZE, WORLD_W - TILE_SIZE * 2, WORLD_H - TILE_SIZE * 2);
    }

    // 2. Central sleeper spawn plaza markings
    ctx.save();
    ctx.strokeStyle = 'rgba(200, 162, 88, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(15 * TILE_SIZE, 10 * TILE_SIZE, 6 * TILE_SIZE, 6 * TILE_SIZE);
    ctx.fillStyle = 'rgba(200, 162, 88, 0.05)';
    ctx.fillRect(15 * TILE_SIZE, 10 * TILE_SIZE, 6 * TILE_SIZE, 6 * TILE_SIZE);
    ctx.fillStyle = 'rgba(200, 162, 88, 0.35)';
    ctx.font = '600 12px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('宿舍中庭集合點', 18 * TILE_SIZE, 10 * TILE_SIZE - 8);
    ctx.restore();

    // 3. Hunter 4 edge spawn & healing zones
    for (const sp of HUNTER_SPAWNS) {
      const sx = sp.tx * TILE_SIZE;
      const sy = sp.ty * TILE_SIZE;
      const isCurrentSpawn = state.hunter.spawnIdx === sp.id;
      ctx.save();
      const hzImg = this.images.heal_zone;
      if (hzImg) {
        ctx.globalAlpha = isCurrentSpawn && state.hunter.locked ? 0.96 : 0.82;
        ctx.drawImage(hzImg, sx - 2, sy - 2, TILE_SIZE * 2 + 4, TILE_SIZE + 4);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = isCurrentSpawn && state.hunter.locked
          ? 'rgba(158, 48, 48, 0.30)'
          : 'rgba(120, 44, 44, 0.18)';
        ctx.fillRect(sx, sy, TILE_SIZE * 2, TILE_SIZE);
      }
      ctx.fillStyle = 'rgba(10, 12, 16, 0.72)';
      ctx.fillRect(sx + 10, sy + TILE_SIZE - 16, TILE_SIZE * 2 - 20, 14);
      ctx.fillStyle = 'rgba(235, 195, 195, 0.92)';
      ctx.font = '600 10.5px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(sp.name + ' (回血)', sx + TILE_SIZE, sy + TILE_SIZE - 5);
      ctx.restore();
    }

    // 4. Dormitory Rooms
    const mySleeper = state.sleepers.find(s => s.id === myPlayerId);
    for (const rState of state.rooms) {
      const def = ROOM_DEFS[rState.id];
      const rx = def.x * TILE_SIZE;
      const ry = def.y * TILE_SIZE;
      const rw = def.w * TILE_SIZE;
      const rh = def.h * TILE_SIZE;
      const isMine = mySleeper && mySleeper.roomId === rState.id;

      if (this.patterns.floor_room) {
        ctx.fillStyle = this.patterns.floor_room;
        ctx.fillRect(rx, ry, rw, rh);
      } else {
        ctx.fillStyle = '#33363b';
        ctx.fillRect(rx, ry, rw, rh);
      }

      if (rState.ownerId) {
        ctx.fillStyle = isMine ? 'rgba(218, 178, 102, 0.14)' : 'rgba(195, 165, 110, 0.08)';
        ctx.fillRect(rx, ry, rw, rh);
      } else {
        ctx.fillStyle = 'rgba(10, 12, 16, 0.36)';
        ctx.fillRect(rx, ry, rw, rh);
      }

      if (rState.overdriveTimer > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(216, 175, 88, 0.78)';
        ctx.lineWidth = 3;
        ctx.strokeRect(rx + 2, ry + 2, rw - 4, rh - 4);
        ctx.restore();
      }

      if (isMine && mySleeper.state === 'sleeping') {
        ctx.strokeStyle = 'rgba(200, 162, 88, 0.24)';
        ctx.lineWidth = 1;
        for (let gx = def.x; gx <= def.x + def.w; gx++) {
          ctx.beginPath();
          ctx.moveTo(gx * TILE_SIZE, ry);
          ctx.lineTo(gx * TILE_SIZE, ry + rh);
          ctx.stroke();
        }
        for (let gy = def.y; gy <= def.y + def.h; gy++) {
          ctx.beginPath();
          ctx.moveTo(rx, gy * TILE_SIZE);
          ctx.lineTo(rx + rw, gy * TILE_SIZE);
          ctx.stroke();
        }
      }

      if (this.selectedTile && isMine) {
        const stx = this.selectedTile.tx;
        const sty = this.selectedTile.ty;
        if (stx >= def.x && stx < def.x + def.w && sty >= def.y && sty < def.y + def.h) {
          ctx.fillStyle = 'rgba(200, 162, 88, 0.22)';
          ctx.fillRect(stx * TILE_SIZE, sty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          ctx.strokeStyle = '#d4af64';
          ctx.lineWidth = 2;
          ctx.strokeRect(stx * TILE_SIZE + 1, sty * TILE_SIZE + 1, TILE_SIZE - 2, TILE_SIZE - 2);

          const selBld = rState.buildings.find(b => b.tx === stx && b.ty === sty);
          if (selBld && selBld.type === 'turret') {
            const hasWatchtower = rState.buildings.some(b => b.type === 'watchtower');
            const rangePx = TURRET_LEVELS[selBld.lv].range * (hasWatchtower ? 1.25 : 1.0) * TILE_SIZE;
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

      const owner = rState.ownerId ? state.sleepers.find(s => s.id === rState.ownerId) : null;
      ctx.fillStyle = isMine ? '#e8cfa0' : (rState.hasGrave ? '#d9bc7a' : 'rgba(220, 215, 205, 0.65)');
      ctx.font = '600 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'left';
      const graveTag = rState.hasGrave ? ' [聚財+20%]' : '';
      const overdriveTag = rState.overdriveTimer > 0 ? ' [超載]' : '';
      const label = owner
        ? `${def.name} · ${owner.name}${owner.alive ? '' : ' (陣亡)'}${graveTag}${overdriveTag}`
        : `${def.name} · 空房${graveTag}`;
      ctx.fillText(label, rx + 6, ry + 14);
    }

    // 5. Walls (modern concrete wall texture)
    const wallImg = this.images.wall;
    ctx.strokeStyle = 'rgba(10, 13, 18, 0.75)';
    ctx.lineWidth = 1;
    for (let y = 0; y < MAP_ROWS; y++) {
      for (let x = 0; x < MAP_COLS; x++) {
        if (this.grid[y][x] === T_WALL) {
          const px = x * TILE_SIZE;
          const py = y * TILE_SIZE;
          if (wallImg) {
            ctx.drawImage(wallImg, px, py, TILE_SIZE, TILE_SIZE);
            ctx.fillStyle = 'rgba(10, 14, 20, 0.24)';
            ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
          } else {
            ctx.fillStyle = '#252a31';
            ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
          }
          ctx.strokeRect(px + 0.5, py + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
        }
      }
    }

    // 6. Hallway Hunter Equipment Drops
    if (state.drops && state.drops.length > 0) {
      this.drawDrops(ctx, state.drops, state.elapsed);
    }

    // 7. Doors, Beds & Buildings
    for (const rState of state.rooms) {
      const def = ROOM_DEFS[rState.id];
      this.drawDoor(ctx, def, rState);
      this.drawBed(ctx, def, rState, state);

      for (const b of rState.buildings) {
        this.drawBuilding(ctx, b, rState);
      }
    }

    // 8. Walking Sleepers (interpolated for silky 120fps)
    for (const s of state.sleepers) {
      if (!s.alive || s.state !== 'walking') continue;
      const sp = this.getSmoothXY('s_' + s.id, s.x, s.y, dt);
      this.drawSleeperWalking(ctx, s, sp.x, sp.y, s.id === myPlayerId);
    }

    // 9. Projectiles & Electromagnetic Coil Arcs
    for (const p of state.projectiles) {
      const pp = this.getSmoothXY('p_' + p.id, p.x, p.y, dt);
      const pImg = p.lv >= 6 ? this.images.proj_2 : this.images.proj_1;
      ctx.save();
      ctx.translate(pp.x, pp.y);
      if (pImg) {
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

    // 10. 倀鬼 Minions (independent levels + interpolated 120fps)
    if (state.minions && state.minions.length > 0) {
      this.drawMinions(ctx, state.minions, dt);
    }

    // 11. Dream Hunter (interpolated 120fps)
    if (state.hunter.alive) {
      const hp = this.getSmoothXY('hunter', state.hunter.x, state.hunter.y, dt);
      this.drawHunter(ctx, state.hunter, hp.x, hp.y, state.prepTimer);
    }

    // 12. Shockwaves & Floating Combat Text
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

    for (const f of this.floaters) {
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

    ctx.restore();

    // 13. Cached Subtle Vignette (zero per-frame gradient allocations for 120fps)
    if (this.vigCache.w !== vw || this.vigCache.h !== vh || !this.vigCache.grad) {
      const vig = ctx.createRadialGradient(
        vw / 2, vh / 2, Math.min(vw, vh) * 0.32,
        vw / 2, vh / 2, Math.max(vw, vh) * 0.72
      );
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(6,8,10,0.52)');
      this.vigCache = { w: vw, h: vh, grad: vig };
    }
    ctx.fillStyle = this.vigCache.grad;
    ctx.fillRect(0, 0, vw, vh);

    // 14. Top-Right Minimap
    this.drawMinimap(ctx, vw, state, myPlayerId);
  }

  drawDrops(ctx, drops, elapsed) {
    const pulse = 0.65 + 0.35 * Math.sin(elapsed * 4.0);
    for (const dr of drops) {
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

  drawMinions(ctx, minions, dt) {
    const img = this.images.minion;
    for (const m of minions) {
      const mp = this.getSmoothXY('m_' + m.id, m.x, m.y, dt);
      ctx.save();
      ctx.translate(mp.x, mp.y);

      ctx.strokeStyle = 'rgba(156, 70, 104, 0.55)';
      ctx.fillStyle = 'rgba(92, 34, 58, 0.22)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.rotate(m.facing - Math.PI / 2);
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

  drawDoor(ctx, def, rState) {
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
      return;
    }

    if (!rState.doorClosed) {
      ctx.fillStyle = 'rgba(130, 108, 78, 0.25)';
      ctx.fillRect(px + 4, py + 4, TILE_SIZE - 8, TILE_SIZE - 8);
      return;
    }

    const spriteKey = getDoorSpriteKey(rState.doorLv);
    const img = this.images[spriteKey];

    ctx.save();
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

  drawBed(ctx, def, rState, state) {
    const [bx, by] = def.bed;
    const px = bx * TILE_SIZE;
    const py = by * TILE_SIZE;
    const spriteKey = getBedSpriteKey(rState.bedLv);
    const img = this.images[spriteKey] || this.images.bed;

    ctx.save();
    if (img) {
      ctx.drawImage(img, px - 2, py - 2, TILE_SIZE + 4, TILE_SIZE + 4);
    } else {
      ctx.fillStyle = '#6b655c';
      ctx.fillRect(px + 6, py + 4, TILE_SIZE - 12, TILE_SIZE - 8);
    }

    const owner = rState.ownerId ? state.sleepers.find(s => s.id === rState.ownerId) : null;
    if (owner && owner.alive && owner.state === 'sleeping') {
      const sbImg = this.images.sleeper_bed;
      if (sbImg) {
        ctx.drawImage(sbImg, px + 2, py + 1, TILE_SIZE - 4, TILE_SIZE - 4);
      } else {
        ctx.fillStyle = '#38302a';
        ctx.beginPath();
        ctx.arc(px + TILE_SIZE / 2, py + 17, 8.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(15, 18, 22, 0.86)';
      ctx.fillRect(px + 7, py + TILE_SIZE - 15, TILE_SIZE - 14, 13);
      ctx.fillStyle = '#e4c47a';
      ctx.font = '700 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`床 Lv.${rState.bedLv}`, px + TILE_SIZE / 2, py + TILE_SIZE - 5);
    }
    ctx.restore();
  }

  drawBuilding(ctx, b, rState) {
    const px = b.tx * TILE_SIZE;
    const py = b.ty * TILE_SIZE;
    const cx = px + TILE_SIZE / 2;
    const cy = py + TILE_SIZE / 2;
    const spriteKey = getBuildingSpriteKey(b.type, b.lv);
    const img = this.images[spriteKey] || this.images[b.type];

    ctx.save();
    ctx.translate(cx, cy);
    if (b.type === 'turret') {
      ctx.rotate(b.angle);
    }
    if (img) {
      ctx.drawImage(img, -TILE_SIZE * 0.47, -TILE_SIZE * 0.47, TILE_SIZE * 0.94, TILE_SIZE * 0.94);
    } else {
      ctx.fillStyle = '#5a636e';
      ctx.fillRect(-18, -18, 36, 36);
    }
    ctx.restore();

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

    if (['turret', 'console', 'mine', 'repair'].includes(b.type)) {
      ctx.fillStyle = 'rgba(14, 16, 20, 0.86)';
      ctx.fillRect(px + TILE_SIZE - 22, py + TILE_SIZE - 14, 20, 12);
      ctx.fillStyle = '#dfc180';
      ctx.font = '700 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`L${b.lv}`, px + TILE_SIZE - 12, py + TILE_SIZE - 5);
    }
  }

  drawSleeperWalking(ctx, s, sx, sy, isMe) {
    ctx.save();
    ctx.translate(sx, sy);

    if (isMe) {
      ctx.strokeStyle = 'rgba(200, 162, 88, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.rotate(s.facing + Math.PI / 2);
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
    ctx.fillStyle = '#0a0c0e';
    ctx.fillText(s.name, 1, -27);
    ctx.fillStyle = isMe ? '#ebd299' : '#d8d5ce';
    ctx.fillText(s.name, 0, -28);
    ctx.restore();
  }

  drawHunter(ctx, h, hx, hy, prepTimer) {
    ctx.save();
    ctx.translate(hx, hy);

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

    const spriteKey = getHunterSpriteKey(h.lv);
    const img = this.images[spriteKey] || this.images.hunter;
    const angleOffset = spriteKey === 'hunter_3' ? Math.PI / 2 : -Math.PI / 2;

    ctx.save();
    ctx.rotate(h.facing + angleOffset);
    const scale = 1 + (h.lv - 1) * 0.032;
    const size = Math.min(78, 56 * scale);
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
      : (h.stunTimer > 0 ? '定身中' : (h.rootTimer > 0 ? '受困中' : (h.healing ? '回血中' : '')));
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

  drawMinimap(ctx, vw, state, myPlayerId) {
    const compact = vw < 768;
    const mw = compact ? 124 : 172;
    const mh = Math.round(mw * (MAP_ROWS / MAP_COLS));
    const mx = vw - mw - (compact ? 10 : 14);
    const my = compact ? 98 : 62;

    ctx.save();
    ctx.fillStyle = 'rgba(14, 17, 21, 0.88)';
    ctx.fillRect(mx, my, mw, mh);
    ctx.strokeStyle = '#363e4a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mx, my, mw, mh);

    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    for (const rState of state.rooms) {
      const def = ROOM_DEFS[rState.id];
      const rx = mx + def.x * TILE_SIZE * sx;
      const ry = my + def.y * TILE_SIZE * sy;
      const rw = def.w * TILE_SIZE * sx;
      const rh = def.h * TILE_SIZE * sy;
      const owner = rState.ownerId ? state.sleepers.find(s => s.id === rState.ownerId) : null;
      if (owner && owner.id === myPlayerId) {
        ctx.fillStyle = 'rgba(200, 162, 88, 0.55)';
      } else if (owner && owner.alive) {
        ctx.fillStyle = 'rgba(92, 130, 106, 0.45)';
      } else if (rState.hasGrave) {
        ctx.fillStyle = 'rgba(182, 148, 76, 0.35)';
      } else {
        ctx.fillStyle = 'rgba(65, 72, 82, 0.35)';
      }
      ctx.fillRect(rx, ry, rw, rh);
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

    for (const s of state.sleepers) {
      if (!s.alive) continue;
      ctx.fillStyle = s.id === myPlayerId ? '#ebd299' : '#7cb08d';
      ctx.beginPath();
      ctx.arc(mx + s.x * sx, my + s.y * sy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    if (state.hunter.alive) {
      ctx.fillStyle = '#d44c4c';
      ctx.beginPath();
      ctx.arc(mx + state.hunter.x * sx, my + state.hunter.y * sy, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
