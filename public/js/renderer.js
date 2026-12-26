import {
  TILE_SIZE, MAP_COLS, MAP_ROWS, WORLD_W, WORLD_H,
  T_HALL, T_WALL, T_ROOM, T_DOOR, T_BED, T_HEAL,
  ROOM_DEFS, HUNTER_SPAWNS, DOOR_LEVELS, TURRET_LEVELS,
  createMapGrid,
} from './constants.js';

const ASSET_FILES = {
  sleeper: '/assets/sleeper.png',
  hunter: '/assets/hunter.png',
  bed: '/assets/bed.png',
  turret: '/assets/turret.png',
  console: '/assets/console.png',
  repair: '/assets/repair.png',
  mine: '/assets/mine.png',
  talisman: '/assets/talisman.png',
  fridge: '/assets/fridge.png',
  shield: '/assets/shield.png',
  atm: '/assets/atm.png',
  trap: '/assets/trap.png',
  floor_room: '/assets/floor_room.jpg',
  floor_hall: '/assets/floor_hall.jpg',
};

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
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
    this.selectedTile = null; // { tx, ty }
    this.floaters = [];       // [{ x, y, text, color, life, maxLife }]
    this.shockwaves = [];     // [{ x, y, r, maxR, color, life }]
    this.loadAssets();
  }

  loadAssets() {
    const entries = Object.entries(ASSET_FILES);
    let done = 0;
    for (const [key, src] of entries) {
      const img = new Image();
      img.onload = () => {
        this.images[key] = img;
        if (key === 'floor_room' || key === 'floor_hall') {
          this.patterns[key] = this.ctx.createPattern(img, 'repeat');
        }
        done++;
        if (done === entries.length) this.loaded = true;
      };
      img.src = src;
    }
  }

  addFloater(x, y, text, color = '#e6e1d6') {
    this.floaters.push({ x, y, text, color, life: 1.1, maxLife: 1.1 });
  }

  addShockwave(x, y, maxR, color = 'rgba(180, 62, 62, 0.75)') {
    this.shockwaves.push({ x, y, r: 16, maxR, color, life: 0.55, maxLife: 0.55 });
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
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

    // Update transient effects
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

    // Smooth camera follow when locked
    if (this.cam.lockedToPlayer && state) {
      let target = null;
      if (myRole === 'hunter') target = state.hunter;
      else target = state.sleepers.find(s => s.id === myPlayerId);
      if (target) {
        this.cam.x += (target.x - this.cam.x) * Math.min(1, dt * 7);
        this.cam.y += (target.y - this.cam.y) * Math.min(1, dt * 7);
      }
    }

    // Clamp camera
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
      // Darken hallway slightly for mood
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
      ctx.fillStyle = isCurrentSpawn && state.hunter.locked
        ? 'rgba(158, 48, 48, 0.30)'
        : 'rgba(120, 44, 44, 0.18)';
      ctx.fillRect(sx, sy, TILE_SIZE * 2, TILE_SIZE);
      ctx.strokeStyle = 'rgba(175, 65, 65, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 2, sy + 2, TILE_SIZE * 2 - 4, TILE_SIZE - 4);
      ctx.fillStyle = 'rgba(220, 150, 150, 0.65)';
      ctx.font = '600 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(sp.name + ' (回血)', sx + TILE_SIZE, sy + TILE_SIZE / 2 + 4);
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

      // Room floor
      if (this.patterns.floor_room) {
        ctx.fillStyle = this.patterns.floor_room;
        ctx.fillRect(rx, ry, rw, rh);
      } else {
        ctx.fillStyle = '#33363b';
        ctx.fillRect(rx, ry, rw, rh);
      }

      // Warm tungsten tint if occupied, cold dark shadow if empty
      if (rState.ownerId) {
        ctx.fillStyle = isMine ? 'rgba(218, 178, 102, 0.14)' : 'rgba(195, 165, 110, 0.08)';
        ctx.fillRect(rx, ry, rw, rh);
      } else {
        ctx.fillStyle = 'rgba(10, 12, 16, 0.36)';
        ctx.fillRect(rx, ry, rw, rh);
      }

      // Subtle buildable grid inside own room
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

      // Highlight selected tile
      if (this.selectedTile && isMine) {
        const stx = this.selectedTile.tx;
        const sty = this.selectedTile.ty;
        if (stx >= def.x && stx < def.x + def.w && sty >= def.y && sty < def.y + def.h) {
          ctx.fillStyle = 'rgba(200, 162, 88, 0.22)';
          ctx.fillRect(stx * TILE_SIZE, sty * TILE_SIZE, TILE_SIZE, TILE_SIZE);
          ctx.strokeStyle = '#d4af64';
          ctx.lineWidth = 2;
          ctx.strokeRect(stx * TILE_SIZE + 1, sty * TILE_SIZE + 1, TILE_SIZE - 2, TILE_SIZE - 2);
        }
      }

      // Room label
      const owner = rState.ownerId ? state.sleepers.find(s => s.id === rState.ownerId) : null;
      ctx.fillStyle = isMine ? '#e8cfa0' : 'rgba(220, 215, 205, 0.65)';
      ctx.font = '600 11px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'left';
      const label = owner ? `${def.name} · ${owner.name}${owner.alive ? '' : ' (陣亡)'}` : `${def.name} · 空房`;
      ctx.fillText(label, rx + 6, ry + 14);
    }

    // 5. Walls
    ctx.fillStyle = '#252a31';
    ctx.strokeStyle = '#14171c';
    ctx.lineWidth = 1;
    for (let y = 0; y < MAP_ROWS; y++) {
      for (let x = 0; x < MAP_COLS; x++) {
        if (this.grid[y][x] === T_WALL) {
          const px = x * TILE_SIZE;
          const py = y * TILE_SIZE;
          ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
          // Subtle top bevel for architectural wall depth
          ctx.fillStyle = '#313842';
          ctx.fillRect(px + 2, py + 2, TILE_SIZE - 4, 6);
          ctx.fillStyle = '#252a31';
          ctx.strokeRect(px, py, TILE_SIZE, TILE_SIZE);
        }
      }
    }

    // 6. Doors, Beds & Buildings
    for (const rState of state.rooms) {
      const def = ROOM_DEFS[rState.id];
      this.drawDoor(ctx, def, rState);
      this.drawBed(ctx, def, rState, state);

      for (const b of rState.buildings) {
        this.drawBuilding(ctx, b);
      }
    }

    // 7. Walking Sleepers
    for (const s of state.sleepers) {
      if (!s.alive || s.state !== 'walking') continue;
      this.drawSleeperWalking(ctx, s, s.id === myPlayerId);
    }

    // 8. Projectiles
    for (const p of state.projectiles) {
      ctx.save();
      const radius = Math.min(7, 3.2 + p.lv * 0.35);
      ctx.fillStyle = p.lv >= 6 ? '#d98c3a' : '#d6c18f';
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4a3519';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

    // 9. Dream Hunter
    if (state.hunter.alive) {
      this.drawHunter(ctx, state.hunter, state.prepTimer);
    }

    // 10. Shockwaves & Floating Combat Text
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

    // 11. Subtle Vignette for Dormitory Horror Atmosphere (NOT neon)
    const vig = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.32, vw / 2, vh / 2, Math.max(vw, vh) * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(6,8,10,0.52)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, vw, vh);

    // 12. Top-Right Minimap
    this.drawMinimap(ctx, vw, state, myPlayerId);
  }

  drawDoor(ctx, def, rState) {
    const [dx, dy] = def.door;
    const px = dx * TILE_SIZE;
    const py = dy * TILE_SIZE;
    const horiz = (def.facing === 'N' || def.facing === 'S');

    if (rState.doorBroken) {
      // Splintered doorframe debris
      ctx.fillStyle = 'rgba(72, 46, 32, 0.45)';
      ctx.fillRect(px + 6, py + 6, TILE_SIZE - 12, TILE_SIZE - 12);
      return;
    }

    if (!rState.doorClosed) {
      // Open doorway threshold
      ctx.fillStyle = 'rgba(130, 108, 78, 0.25)';
      ctx.fillRect(px + 4, py + 4, TILE_SIZE - 8, TILE_SIZE - 8);
      return;
    }

    // Color by door tier (Wood -> Iron -> Steel -> Vibranium)
    let fill = '#6e4e34';
    let border = '#3b2818';
    if (rState.doorLv >= 2 && rState.doorLv <= 5) { fill = '#5f6870'; border = '#2f353b'; }
    else if (rState.doorLv >= 6 && rState.doorLv <= 9) { fill = '#45505c'; border = '#8e9ba8'; }
    else if (rState.doorLv >= 10) { fill = '#5d4a2e'; border = '#d2ad63'; }

    ctx.save();
    if (horiz) {
      ctx.fillStyle = fill;
      ctx.fillRect(px + 2, py + 16, TILE_SIZE - 4, 24);
      ctx.strokeStyle = border;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 2, py + 16, TILE_SIZE - 4, 24);
    } else {
      ctx.fillStyle = fill;
      ctx.fillRect(px + 16, py + 2, 24, TILE_SIZE - 4);
      ctx.strokeStyle = border;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 16, py + 2, 24, TILE_SIZE - 4);
    }

    // Energy shield active aura
    if (rState.shieldTimer > 0) {
      ctx.strokeStyle = '#d4af64';
      ctx.lineWidth = 3;
      ctx.strokeRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2);
    }

    // Door LV tag
    ctx.fillStyle = '#f2ece0';
    ctx.font = '700 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`門${rState.doorLv}`, px + TILE_SIZE / 2, py + TILE_SIZE / 2 + 3);

    // Door HP bar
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
    const img = this.images.bed;

    ctx.save();
    if (img) {
      ctx.drawImage(img, px - 2, py - 2, TILE_SIZE + 4, TILE_SIZE + 4);
    } else {
      ctx.fillStyle = '#6b655c';
      ctx.fillRect(px + 6, py + 4, TILE_SIZE - 12, TILE_SIZE - 8);
    }

    // If occupied and alive, draw subtle head/blanket presence + bed level
    const owner = rState.ownerId ? state.sleepers.find(s => s.id === rState.ownerId) : null;
    if (owner && owner.alive && owner.state === 'sleeping') {
      // Draw sleeper portrait head near pillow
      ctx.fillStyle = '#38302a';
      ctx.beginPath();
      ctx.arc(px + TILE_SIZE / 2, py + 17, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#c8a258';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Level pill
      ctx.fillStyle = 'rgba(15, 18, 22, 0.85)';
      ctx.fillRect(px + 8, py + TILE_SIZE - 15, TILE_SIZE - 16, 13);
      ctx.fillStyle = '#e4c47a';
      ctx.font = '700 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`床 Lv.${rState.bedLv}`, px + TILE_SIZE / 2, py + TILE_SIZE - 5);
    }
    ctx.restore();
  }

  drawBuilding(ctx, b) {
    const px = b.tx * TILE_SIZE;
    const py = b.ty * TILE_SIZE;
    const cx = px + TILE_SIZE / 2;
    const cy = py + TILE_SIZE / 2;
    const img = this.images[b.type];

    ctx.save();
    ctx.translate(cx, cy);
    if (b.type === 'turret') {
      // Turret sprite barrels point UP (-PI/2), rotate to face target angle
      ctx.rotate(b.angle + Math.PI / 2);
    }
    if (img) {
      ctx.drawImage(img, -TILE_SIZE * 0.46, -TILE_SIZE * 0.46, TILE_SIZE * 0.92, TILE_SIZE * 0.92);
    } else {
      ctx.fillStyle = '#5a636e';
      ctx.fillRect(-18, -18, 36, 36);
    }
    ctx.restore();

    // Stunned indicator on turret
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

    // Level badge for upgradeable buildings
    if (['turret', 'console', 'mine', 'repair'].includes(b.type)) {
      ctx.fillStyle = 'rgba(14, 16, 20, 0.84)';
      ctx.fillRect(px + TILE_SIZE - 22, py + TILE_SIZE - 14, 20, 12);
      ctx.fillStyle = '#dfc180';
      ctx.font = '700 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`L${b.lv}`, px + TILE_SIZE - 12, py + TILE_SIZE - 5);
    }
  }

  drawSleeperWalking(ctx, s, isMe) {
    ctx.save();
    ctx.translate(s.x, s.y);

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

    // Nameplate
    ctx.font = '600 11px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0a0c0e';
    ctx.fillText(s.name, 1, -27);
    ctx.fillStyle = isMe ? '#ebd299' : '#d8d5ce';
    ctx.fillText(s.name, 0, -28);
    ctx.restore();
  }

  drawHunter(ctx, h, prepTimer) {
    ctx.save();
    ctx.translate(h.x, h.y);

    // 30s seal boundary ring while locked
    if (h.locked) {
      ctx.strokeStyle = 'rgba(176, 58, 58, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Frenzy crimson ring
    if (h.frenzyTimer > 0) {
      ctx.strokeStyle = 'rgba(205, 68, 52, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Rooted iron net ring
    if (h.rootTimer > 0) {
      ctx.strokeStyle = '#c8a258';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-26, -26, 52, 52);
    }

    // Draw Hunter sprite rotated toward facing
    ctx.save();
    ctx.rotate(h.facing + Math.PI / 2);
    const img = this.images.hunter;
    const scale = 1 + (h.lv - 1) * 0.035;
    const size = Math.min(76, 56 * scale);
    if (img) {
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
    } else {
      ctx.fillStyle = '#9e3535';
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Name + LV
    ctx.font = '700 12px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    const statusTag = h.locked
      ? `禁錮 ${Math.ceil(prepTimer)}s`
      : (h.stunTimer > 0 ? '定身中' : (h.rootTimer > 0 ? '受困中' : (h.healing ? '回血中' : '')));
    const title = `${h.name} Lv.${h.lv}${statusTag ? ' · ' + statusTag : ''}`;
    ctx.fillStyle = '#08090c';
    ctx.fillText(title, 1, -43);
    ctx.fillStyle = '#e69595';
    ctx.fillText(title, 0, -44);

    // HP Bar
    const bw = 64;
    const ratio = Math.max(0, Math.min(1, h.hp / h.maxHp));
    ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
    ctx.fillRect(-bw / 2, -38, bw, 7);
    ctx.fillStyle = '#b83c3c';
    ctx.fillRect(-bw / 2 + 1, -37, (bw - 2) * ratio, 5);

    ctx.restore();
  }

  drawMinimap(ctx, vw, state, myPlayerId) {
    const mw = 172;
    const mh = Math.round(mw * (MAP_ROWS / MAP_COLS));
    const mx = vw - mw - 14;
    const my = 62;

    ctx.save();
    ctx.fillStyle = 'rgba(14, 17, 21, 0.88)';
    ctx.fillRect(mx, my, mw, mh);
    ctx.strokeStyle = '#363e4a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mx, my, mw, mh);

    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    // Rooms on minimap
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
      } else {
        ctx.fillStyle = 'rgba(65, 72, 82, 0.35)';
      }
      ctx.fillRect(rx, ry, rw, rh);
    }

    // Sleepers
    for (const s of state.sleepers) {
      if (!s.alive) continue;
      ctx.fillStyle = s.id === myPlayerId ? '#ebd299' : '#7cb08d';
      ctx.beginPath();
      ctx.arc(mx + s.x * sx, my + s.y * sy, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hunter
    if (state.hunter.alive) {
      ctx.fillStyle = '#d44c4c';
      ctx.beginPath();
      ctx.arc(mx + state.hunter.x * sx, my + state.hunter.y * sy, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
