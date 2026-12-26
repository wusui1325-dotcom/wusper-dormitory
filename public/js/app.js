import {
  TILE_SIZE, ROOM_DEFS,
  BED_LEVELS, DOOR_LEVELS, TURRET_LEVELS, CONSOLE_LEVELS, MINE_LEVELS, REPAIR_LEVELS,
  GADGET_DEFS, HUNTER_DROP_DEFS, MYSTERY_BOX_COST,
  getBuildingSpriteKey, getHunterTitle,
} from './constants.js';
import { GameEngine } from './engine.js';
import { GameRenderer } from './renderer.js';
import { sound } from './audio.js';

const $ = (id) => document.getElementById(id);

const screens = {
  nickname: $('screen-nickname'),
  lobby: $('screen-lobby'),
  training: $('screen-training'),
  game: $('screen-game'),
};

function showScreen(name) {
  for (const [k, el] of Object.entries(screens)) {
    el.classList.toggle('hidden', k !== name);
  }
}

// Persistent player identity
let nickname = (localStorage.getItem('wusper_dor_nick') || '').trim();
let playerId = localStorage.getItem('wusper_dor_pid');
if (!playerId) {
  playerId = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  localStorage.setItem('wusper_dor_pid', playerId);
}

// App state
let matchWs = null;
let roomWs = null;
let matchTimerInt = null;
let matchWaitSec = 0;

let trainingRole = 'sleeper';
let trainingDiff = 'normal';

let activeMode = null; // 'training' | 'online'
let localEngine = null;
let lastState = null;
let myRole = 'sleeper';
let lastEventSeq = 0;
let rafId = null;
let lastFrameTs = 0;
let resultShown = false;

const renderer = new GameRenderer($('game-canvas'));

// Input state
const keys = new Set();
let lastSentMove = { dx: 0, dy: 0 };
let isDragging = false;
let dragMoved = false;
let dragStart = { x: 0, y: 0, camX: 0, camY: 0 };
let toastTimer = null;

function showToast(text) {
  const el = $('game-toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function pushFeed(text, alert = false) {
  const feed = $('combat-feed');
  const item = document.createElement('div');
  item.className = 'feed-item' + (alert ? ' alert' : '');
  item.textContent = text;
  feed.prepend(item);
  while (feed.children.length > 5) feed.lastChild.remove();
  setTimeout(() => item.remove(), 7000);
}

function wsOrigin() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}`;
}

// ---- Screen 1: Nickname ----
$('nickname-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const val = $('nickname-input').value.trim();
  if (val.length < 2) {
    $('nickname-input').focus();
    return;
  }
  nickname = val.slice(0, 16);
  localStorage.setItem('wusper_dor_nick', nickname);
  enterLobby();
});

function enterLobby() {
  stopActiveGame();
  cancelMatchmaking();
  $('lobby-nickname').textContent = nickname;
  showScreen('lobby');
}

$('btn-edit-name').addEventListener('click', () => {
  cancelMatchmaking();
  $('nickname-input').value = nickname;
  showScreen('nickname');
  setTimeout(() => $('nickname-input').focus(), 40);
});

// ---- Screen 2: Online Matchmaking ----
$('btn-match-start').addEventListener('click', startMatchmaking);
$('btn-match-cancel').addEventListener('click', cancelMatchmaking);

function startMatchmaking() {
  cancelMatchmaking();
  $('btn-match-start').classList.add('hidden');
  $('btn-match-cancel').classList.remove('hidden');
  $('match-status-box').classList.remove('hidden');
  $('match-status-title').textContent = '正在連線配對伺服器...';
  $('match-status-sub').textContent = '已等待 0 秒';

  matchWaitSec = 0;
  matchTimerInt = setInterval(() => {
    matchWaitSec++;
    const sub = $('match-status-sub');
    if (sub && !sub.dataset.matched) {
      sub.textContent = `已等待 ${matchWaitSec} 秒 · 需 2 名玩家開局`;
    }
  }, 1000);

  const url = `${wsOrigin()}/ws/matchmaking?name=${encodeURIComponent(nickname)}&pid=${encodeURIComponent(playerId)}`;
  matchWs = new WebSocket(url);

  matchWs.addEventListener('open', () => {
    $('match-status-title').textContent = '正在搜尋對手...';
  });

  matchWs.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'queue') {
        $('match-status-title').textContent = `正在搜尋對手（目前排隊 ${msg.count} / 2）`;
      } else if (msg.type === 'matched') {
        $('match-status-sub').dataset.matched = '1';
        const roleTxt = msg.role === 'hunter' ? '獵夢者' : '躺平者';
        $('match-status-title').textContent = `配對成功！對手：${msg.opponentName}`;
        $('match-status-sub').textContent = `隨機身分：${roleTxt}，正在進入宿舍...`;
        setTimeout(() => {
          cancelMatchmaking();
          startOnlineRoom(msg.roomId, msg.role);
        }, 900);
      }
    } catch {}
  });

  matchWs.addEventListener('error', () => {
    $('match-status-title').textContent = '連線失敗，請稍後重試或先使用人機訓練';
  });

  matchWs.addEventListener('close', () => {
    if (!$('btn-match-cancel').classList.contains('hidden')) {
      clearInterval(matchTimerInt);
    }
  });
}

function cancelMatchmaking() {
  clearInterval(matchTimerInt);
  matchTimerInt = null;
  if (matchWs) {
    try { matchWs.close(); } catch {}
    matchWs = null;
  }
  $('btn-match-start').classList.remove('hidden');
  $('btn-match-cancel').classList.add('hidden');
  $('match-status-box').classList.add('hidden');
  delete $('match-status-sub').dataset.matched;
}

// ---- Screen 3: Bot Training Room ----
$('btn-open-training').addEventListener('click', () => {
  cancelMatchmaking();
  showScreen('training');
});

$('btn-training-back').addEventListener('click', () => {
  showScreen('lobby');
});

document.querySelectorAll('.role-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.role-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    trainingRole = card.dataset.role;
  });
});

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    trainingDiff = btn.dataset.diff;
  });
});

$('btn-training-start').addEventListener('click', () => {
  startTrainingMatch(trainingRole, trainingDiff);
});

// ---- Start Match (Training or Online) ----
function startTrainingMatch(role, diff) {
  stopActiveGame();
  activeMode = 'training';
  myRole = role;
  lastEventSeq = 0;
  resultShown = false;

  localEngine = new GameEngine({
    mode: 'training',
    aiDifficulty: diff,
    humanPlayers: [{ id: playerId, name: nickname, role }],
  });
  lastState = localEngine.getSnapshot();
  enterGameScreen();
}

function startOnlineRoom(roomId, role) {
  stopActiveGame();
  activeMode = 'online';
  myRole = role;
  lastEventSeq = 0;
  resultShown = false;
  localEngine = null;
  lastState = null;

  enterGameScreen();
  showToast('正在同步線上房間...');

  const url = `${wsOrigin()}/ws/room/${encodeURIComponent(roomId)}?pid=${encodeURIComponent(playerId)}`;
  roomWs = new WebSocket(url);

  roomWs.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'init') {
        myRole = msg.role;
        lastState = msg.state;
        updateRoleBadge();
        centerCameraOnMe();
      } else if (msg.type === 'state') {
        lastState = msg.state;
        processEvents(lastState.events);
      } else if (msg.type === 'toast') {
        showToast(msg.text);
      }
    } catch {}
  });

  roomWs.addEventListener('close', () => {
    if (activeMode === 'online' && !resultShown) {
      showToast('與伺服器連線中斷');
    }
  });
}

function enterGameScreen() {
  showScreen('game');
  $('overlay-result').classList.add('hidden');
  $('combat-feed').innerHTML = '';
  closeTileModal();
  renderer.selectedTile = null;
  renderer.cam.lockedToPlayer = true;
  renderer.cam.zoom = 1.0;
  updateRoleBadge();
  centerCameraOnMe();

  lastFrameTs = performance.now();
  rafId = requestAnimationFrame(gameLoop);
}

function updateRoleBadge() {
  const badge = $('hud-role-badge');
  badge.textContent = myRole === 'hunter' ? '獵夢者' : '躺平者';
  badge.classList.toggle('hunter', myRole === 'hunter');
  $('hud-sleeper-stats').classList.toggle('hidden', myRole === 'hunter');
  $('hud-hunter-stats').classList.toggle('hidden', myRole !== 'hunter');
}

function centerCameraOnMe() {
  if (!lastState) return;
  const ent = myRole === 'hunter'
    ? lastState.hunter
    : lastState.sleepers.find(s => s.id === playerId);
  if (ent) {
    renderer.centerOn(ent.x, ent.y);
    renderer.cam.lockedToPlayer = true;
  }
}

function stopActiveGame() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (roomWs) {
    try { roomWs.close(); } catch {}
    roomWs = null;
  }
  localEngine = null;
  lastState = null;
  activeMode = null;
  keys.clear();
  closeTileModal();
}

function sendCmd(cmd) {
  if (activeMode === 'training' && localEngine) {
    const res = localEngine.handleCommand(playerId, cmd);
    if (res && !res.ok && res.reason) showToast(res.reason);
  } else if (activeMode === 'online' && roomWs && roomWs.readyState === 1) {
    roomWs.send(JSON.stringify({ type: 'cmd', cmd }));
  }
}

// ---- Main Render & Loop ----
function gameLoop(ts) {
  const dt = Math.min(0.05, (ts - lastFrameTs) / 1000);
  lastFrameTs = ts;

  updateKeyboardMove();

  if (activeMode === 'training' && localEngine) {
    localEngine.step(dt);
    lastState = localEngine.getSnapshot();
    processEvents(lastState.events);
  }

  if (lastState) {
    renderer.render(lastState, playerId, myRole, dt);
    updateHud(lastState);

    if (lastState.phase === 'ended' && !resultShown) {
      resultShown = true;
      showResultOverlay(lastState);
    }
  }

  rafId = requestAnimationFrame(gameLoop);
}

function updateKeyboardMove() {
  let dx = 0, dy = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) dy -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) dy += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;

  if (dx !== lastSentMove.dx || dy !== lastSentMove.dy) {
    lastSentMove = { dx, dy };
    sendCmd({ type: 'move', dx, dy });
    if (dx !== 0 || dy !== 0) {
      renderer.cam.lockedToPlayer = true;
    }
  }
}

// ---- Events & SFX ----
function processEvents(events) {
  if (!events) return;
  for (const ev of events) {
    if (ev.seq <= lastEventSeq) continue;
    lastEventSeq = ev.seq;

    if (ev.type === 'bedClaim') {
      if (ev.sleeperId === playerId) {
        sound.playBedClaim();
        let extra = '';
        if (ev.hasGrave) extra += '（幸運古碑房，金幣產出 +20%）';
        if (ev.inherited > 0) extra += `（繼承 ${ev.inherited} 件遺留設施）`;
        pushFeed(`已進入 ${ev.roomName} 並上鎖房門，開始賺取金幣${extra}`);
        if (extra) showToast(`入住成功${extra}`);
        renderer.cam.lockedToPlayer = false;
      }
    } else if (ev.type === 'huntStart') {
      sound.playHuntStart();
      pushFeed('30 秒倒數結束，獵夢者已解除禁錮！', true);
    } else if (ev.type === 'doorHit') {
      const px = (ev.tx + 0.5) * TILE_SIZE;
      const py = (ev.ty + 0.5) * TILE_SIZE;
      if (ev.dmg > 0) {
        renderer.addFloater(px, py - 10, `-${ev.dmg}`, '#e06c6c');
      } else {
        renderer.addFloater(px, py - 10, '免疫', '#d4af64');
      }
      if (Math.hypot(px - renderer.cam.x, py - renderer.cam.y) < 520) {
        sound.playDoorHit();
      }
    } else if (ev.type === 'doorBreak') {
      sound.playDoorBreak();
      pushFeed(`${ev.roomName} 房門已被摧毀！`, true);
    } else if (ev.type === 'sleeperKilled') {
      sound.playKill();
      const extra = ev.destroyedCount > 0 ? `（摧毀 ${ev.destroyedCount} 設施 +${ev.xpGained} XP）` : '';
      const cond = ev.condolence > 0 ? ` · 節哀順變 +${ev.condolence} 金` : '';
      pushFeed(`${ev.name} 已被獵夢者淘汰！${extra}${cond}`, true);
      renderer.addFloater(ev.x, ev.y - 16, `淘汰 +${ev.xpGained || 150} XP`, '#d85b5b');
      if (ev.sleeperId === playerId) {
        closeTileModal();
        renderer.cam.lockedToPlayer = false;
      }
    } else if (ev.type === 'minionSpawn') {
      sound.playHunterSkill();
      pushFeed(`${ev.name} 化為倀鬼現身走廊，協助獵夢者攻門！`, true);
      renderer.addFloater(ev.x, ev.y - 18, '倀鬼甦醒', '#d9a0b8');
      renderer.addShockwave(ev.x, ev.y, 70, 'rgba(156, 70, 104, 0.78)');
    } else if (ev.type === 'minionBanished') {
      pushFeed(`${ev.name} 已被炮台擊退（22 秒後重生）`);
      renderer.addFloater(ev.x, ev.y - 16, '擊退倀鬼', '#d4af64');
    } else if (ev.type === 'relicSmash') {
      sound.playDoorHit();
      pushFeed(`獵夢者砸毀空房遺留設施，獲得 +${ev.xp} XP`);
      renderer.addFloater(ev.x, ev.y - 16, `+${ev.xp} XP`, '#e8c488');
    } else if (ev.type === 'mysteryResult') {
      sound.playUpgrade();
      pushFeed(`神秘魔盒：${ev.text}`);
      renderer.addFloater(ev.x, ev.y - 20, ev.text, '#ebd299');
      if (ev.sleeperId === playerId) showToast(`魔盒開啟：${ev.text}`);
    } else if (ev.type === 'hunterLevelUp') {
      sound.playHunterLevelUp();
      pushFeed(`獵夢者升級至 Lv.${ev.lv}！`, true);
      renderer.addFloater(ev.x, ev.y - 24, `升級 Lv.${ev.lv}`, '#e6b85c');
      renderer.addShockwave(ev.x, ev.y, 120, 'rgba(200, 140, 60, 0.85)');
    } else if (ev.type === 'hunterSkill') {
      sound.playHunterSkill();
      if (ev.skill === 'frenzy') {
        pushFeed('獵夢者發動「猛鬼狂暴」！', true);
        renderer.addShockwave(ev.x, ev.y, 110, 'rgba(190, 56, 56, 0.85)');
      } else if (ev.skill === 'shock') {
        pushFeed('獵夢者發動「猛鬼震懾」，周圍炮台眩暈！', true);
        renderer.addShockwave(ev.x, ev.y, 6.5 * TILE_SIZE, 'rgba(180, 60, 60, 0.75)');
      }
    } else if (ev.type === 'talismanStun') {
      pushFeed('符咒彈射器觸發！獵夢者被定身 3 秒');
      renderer.addFloater(ev.x, ev.y - 20, '符咒定身!', '#ebd299');
    } else if (ev.type === 'netTrap') {
      pushFeed('鐵網誘捕觸發！獵夢者被束縛 3.5 秒');
      renderer.addFloater(ev.x, ev.y - 20, '鐵網束縛!', '#ebd299');
    } else if (ev.type === 'shieldTrigger') {
      pushFeed('黃銅能量罩啟動！房門無敵 3 秒');
    } else if (ev.type === 'spikesHit') {
      renderer.addFloater(ev.x, ev.y - 24, `倒刺 -${ev.dmg}`, '#d89b60');
    } else if (ev.type === 'guillotineStrike') {
      sound.playDoorBreak();
      pushFeed(`處決斷頭台觸發！斬殺獵夢者 -${ev.dmg} HP`, true);
      renderer.addFloater(ev.x, ev.y - 28, `斷頭台 -${ev.dmg}`, '#e05858');
      renderer.addShockwave(ev.x, ev.y, 90, 'rgba(200, 62, 62, 0.85)');
    } else if (ev.type === 'coilShock') {
      renderer.addArc(ev.fx, ev.fy, ev.tx, ev.ty);
      renderer.addFloater(ev.tx, ev.ty - 14, `電擊 -${ev.dmg}`, '#d8ba76');
    } else if (ev.type === 'hunterDropSpawn') {
      pushFeed(`走廊出現獵夢者裝備：${ev.name}`);
    } else if (ev.type === 'hunterDropPickup') {
      sound.playUpgrade();
      pushFeed(`獵夢者拾取「${ev.name}」（${ev.desc}，${ev.stacks} 層）`, true);
      renderer.addFloater(ev.x, ev.y - 26, `+${ev.name}`, '#e8c488');
    } else if (ev.type === 'build') {
      sound.playBuild();
    } else if (ev.type === 'upgrade') {
      sound.playUpgrade();
    }
  }
}

// ---- HUD Updates ----
function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateHud(state) {
  const aliveCount = state.sleepers.filter(s => s.alive).length;
  const minionCount = state.minions ? state.minions.length : 0;
  const minionSuffix = minionCount > 0 ? ` · 倀鬼 ${minionCount}` : '';
  $('hud-alive-count').textContent = `存活躺平者 ${aliveCount} / ${state.sleepers.length}${minionSuffix} · ${formatTime(state.elapsed)}`;

  const banner = $('hud-phase-banner');
  if (state.phase === 'prep') {
    banner.textContent = `獵夢者蘇醒倒數 ${Math.ceil(state.prepTimer)}s`;
    banner.classList.remove('danger');
  } else if (state.phase === 'hunt') {
    banner.textContent = `${getHunterTitle(state.hunter.lv)}出沒中 · Lv.${state.hunter.lv}`;
    banner.classList.add('danger');
  } else {
    banner.textContent = state.winner === 'hunter' ? '獵夢者勝利' : '躺平者勝利';
  }

  if (myRole === 'hunter') {
    const h = state.hunter;
    $('hud-hlv').textContent = h.lv;
    $('hud-hhp').textContent = `${h.hp}/${h.maxHp}`;
    $('hud-hxp').textContent = `${h.xp}/${h.xpNext}`;
    $('hud-hkills').textContent = `${h.kills}/6`;

    $('hud-walk-hint').classList.add('hidden');
    $('hud-sleeper-bar').classList.add('hidden');
    $('hud-hunter-bar').classList.remove('hidden');

    const btnF = $('act-skill-frenzy');
    const btnS = $('act-skill-shock');
    btnF.disabled = h.locked || h.frenzyCd > 0 || !h.alive;
    btnS.disabled = h.locked || h.shockCd > 0 || !h.alive;
    $('lbl-frenzy-cd').textContent = h.locked ? '禁錮中' : (h.frenzyCd > 0 ? `冷卻 ${Math.ceil(h.frenzyCd)}s` : '就緒（+85%攻速）');
    $('lbl-shock-cd').textContent = h.locked ? '禁錮中' : (h.shockCd > 0 ? `冷卻 ${Math.ceil(h.shockCd)}s` : '就緒（暈炮台3秒）');
  } else {
    const me = state.sleepers.find(s => s.id === playerId);
    if (!me) return;
    $('hud-gold').textContent = me.gold;
    $('hud-power').textContent = me.power;

    const myRoom = me.roomId !== null ? state.rooms.find(r => r.id === me.roomId) : null;
    let gps = 0, pps = 0;
    if (myRoom && me.alive && me.state === 'sleeping') {
      gps = BED_LEVELS[myRoom.bedLv].gps;
      for (const b of myRoom.buildings) {
        if (b.type === 'console') pps += CONSOLE_LEVELS[b.lv].pps;
        if (b.type === 'mine') gps += MINE_LEVELS[b.lv].gps;
      }
      if (myRoom.hasGrave) gps = Math.round(gps * 1.2);
    }
    $('hud-gps').textContent = `+${gps}/s`;
    $('hud-pps').textContent = `+${pps}/s`;

    $('hud-hunter-bar').classList.add('hidden');
    const hintEl = $('hud-walk-hint');
    if (me.state === 'walking' && me.alive) {
      hintEl.textContent = '使用 WASD / 方向鍵或點擊走廊移動，進入任意房間靠近床鋪自動上床並關門';
      hintEl.classList.remove('hidden');
      $('hud-sleeper-bar').classList.add('hidden');
    } else if (me.state === 'sleeping' && myRoom && me.alive) {
      hintEl.classList.add('hidden');
      $('hud-sleeper-bar').classList.remove('hidden');

      // Bed quick button
      const nextBed = BED_LEVELS[myRoom.bedLv + 1];
      $('lbl-bed-lv').textContent = `Lv.${myRoom.bedLv}`;
      if (nextBed) {
        const reqOk = myRoom.doorLv >= nextBed.reqDoor;
        const afford = me.gold >= nextBed.costGold && me.power >= nextBed.costPower;
        $('act-upgrade-bed').disabled = !reqOk || !afford;
        const costStr = nextBed.costPower > 0 ? `${nextBed.costGold}金 ${nextBed.costPower}電` : `${nextBed.costGold}金`;
        $('lbl-bed-cost').textContent = reqOk ? `${costStr} (+${nextBed.gps}/s)` : `需房門 Lv.${nextBed.reqDoor}`;
      } else {
        $('act-upgrade-bed').disabled = true;
        $('lbl-bed-cost').textContent = '已滿級';
      }

      // Door quick button
      const nextDoor = DOOR_LEVELS[myRoom.doorLv + 1];
      $('lbl-door-lv').textContent = `Lv.${myRoom.doorLv}`;
      if (myRoom.doorBroken) {
        $('act-upgrade-door').disabled = true;
        $('lbl-door-cost').textContent = '房門已破';
      } else if (nextDoor) {
        const afford = me.gold >= nextDoor.costGold && me.power >= nextDoor.costPower;
        $('act-upgrade-door').disabled = !afford;
        const costStr = nextDoor.costPower > 0 ? `${nextDoor.costGold}金 ${nextDoor.costPower}電` : `${nextDoor.costGold}金`;
        $('lbl-door-cost').textContent = `${costStr} (滿血)`;
      } else {
        $('act-upgrade-door').disabled = true;
        $('lbl-door-cost').textContent = '已滿級';
      }

      // Repair skill
      $('act-repair-door').disabled = myRoom.doorBroken || me.repairCd > 0;
      $('lbl-repair-cd').textContent = me.repairCd > 0 ? `冷卻 ${Math.ceil(me.repairCd)}s` : '就緒（4秒回35%）';
    } else if (!me.alive) {
      hintEl.textContent = '已陣亡 · 拖曳畫面可自由觀戰，你已化為倀鬼協助獵夢者';
      hintEl.classList.remove('hidden');
      $('hud-sleeper-bar').classList.add('hidden');
    } else {
      hintEl.classList.add('hidden');
      $('hud-sleeper-bar').classList.add('hidden');
    }
  }
}

// ---- Tile Build / Upgrade Popover ----
function closeTileModal() {
  $('tile-modal').classList.add('hidden');
  renderer.selectedTile = null;
}

$('tile-modal-close').addEventListener('click', closeTileModal);

function openBuildModal(tx, ty) {
  if (!lastState || myRole !== 'sleeper') return;
  const me = lastState.sleepers.find(s => s.id === playerId);
  if (!me || me.state !== 'sleeping' || me.roomId === null) return;
  const room = lastState.rooms.find(r => r.id === me.roomId);
  const def = ROOM_DEFS[room.id];
  if (!room || !def) return;

  // Clicked own door -> upgrade door directly
  if (tx === def.door[0] && ty === def.door[1]) {
    sendCmd({ type: 'upgradeDoor' });
    return;
  }
  // Clicked own bed -> upgrade bed directly
  if (tx === def.bed[0] && ty === def.bed[1]) {
    sendCmd({ type: 'upgradeBed' });
    return;
  }

  // Must be inside own room interior
  if (tx < def.x || tx >= def.x + def.w || ty < def.y || ty >= def.y + def.h) {
    closeTileModal();
    return;
  }

  renderer.selectedTile = { tx, ty };
  const existing = room.buildings.find(b => b.tx === tx && b.ty === ty);
  const modal = $('tile-modal');
  const body = $('tile-modal-body');
  body.innerHTML = '';

  if (existing) {
    $('tile-modal-title').textContent = '設施管理';
    renderUpgradePanel(body, existing, me, room);
  } else {
    $('tile-modal-title').textContent = '在空地建造設施';
    renderBuildList(body, tx, ty, me, room);
  }
  modal.classList.remove('hidden');
}

function formatGadgetCost(g) {
  const parts = [];
  if (g.costGold > 0) parts.push(`${g.costGold} 金`);
  if (g.costPower > 0) parts.push(`${g.costPower} 電`);
  return parts.join(' + ') || '免費';
}

function renderBuildList(container, tx, ty, me, room) {
  const repairCount = room.buildings.filter(b => b.type === 'repair').length;
  const groups = [
    {
      label: '基礎設施與產礦',
      items: [
        {
          type: 'turret', name: '防禦炮台', img: '/assets/turret.png',
          cost: `${TURRET_LEVELS[1].costGold} 金`,
          desc: `自動鎖定並射擊獵夢者與倀鬼（傷害 ${TURRET_LEVELS[1].dmg}，升級進化模型）`,
          can: me.gold >= TURRET_LEVELS[1].costGold,
        },
        {
          type: 'console', name: '遊戲機（發電）', img: '/assets/console.png',
          cost: `${CONSOLE_LEVELS[1].costGold} 金`,
          desc: room.bedLv < 4 ? '需要床鋪 Lv.4 解鎖' : '持續產出電力（5 階段獨立模型）',
          can: room.bedLv >= 4 && me.gold >= CONSOLE_LEVELS[1].costGold,
        },
        {
          type: 'repair', name: `維修台 (${repairCount}/4)`, img: '/assets/repair.png',
          cost: `${REPAIR_LEVELS[1].costPower} 電`,
          desc: '每秒自動修復房門 2% 最大血量（可升級至 3.5%）',
          can: repairCount < 4 && me.power >= REPAIR_LEVELS[1].costPower,
        },
        {
          type: 'mine', name: '銅礦開採機', img: '/assets/mine.png',
          cost: `${MINE_LEVELS[1].costPower} 電`,
          desc: '每秒產出 +8 金幣，可升級為銀/金/鑽石礦機',
          can: me.power >= MINE_LEVELS[1].costPower,
        },
      ],
    },
    {
      label: '高科技設施',
      items: Object.values(GADGET_DEFS).filter(g => g.category === 'hightech').map(g => {
        const built = room.buildings.some(b => b.type === g.id);
        return {
          type: g.id, name: g.name + (built ? '（已建）' : ''), img: `/assets/${g.sprite}.png`,
          cost: formatGadgetCost(g),
          desc: g.desc,
          can: !built && me.gold >= (g.costGold || 0) && me.power >= (g.costPower || 0),
        };
      }),
    },
    {
      label: '黑科技與蜜獾工坊',
      items: Object.values(GADGET_DEFS).filter(g => g.category === 'blacktech' || g.category === 'workshop').map(g => {
        const built = room.buildings.some(b => b.type === g.id);
        return {
          type: g.id, name: g.name + (built ? '（已建）' : ''), img: `/assets/${g.sprite}.png`,
          cost: formatGadgetCost(g),
          desc: g.desc,
          can: !built && me.gold >= (g.costGold || 0) && me.power >= (g.costPower || 0),
        };
      }),
    },
  ];

  for (const grp of groups) {
    const hdr = document.createElement('div');
    hdr.className = 'build-group-title';
    hdr.textContent = grp.label;
    container.appendChild(hdr);

    for (const it of grp.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'build-item';
      btn.disabled = !it.can;
      btn.innerHTML = `
        <img src="${it.img}" alt="" />
        <div class="build-info">
          <div class="build-name"><span>${it.name}</span><span class="build-cost">${it.cost}</span></div>
          <div class="build-desc">${it.desc}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        sendCmd({ type: 'build', tx, ty, bType: it.type });
        closeTileModal();
      });
      container.appendChild(btn);
    }
  }
}

function renderUpgradePanel(container, b, me, room) {
  let table = null;
  let title = '';
  let statDesc = '';
  let canSell = true;

  if (b.type === 'grave') {
    title = '聚財古碑（幸運房）';
    statDesc = '永久提升本房間金幣產出 +20%，不可拆除';
    canSell = false;
  } else if (b.type === 'turret') {
    table = TURRET_LEVELS;
    const cur = table[b.lv];
    title = `${cur.name} (Lv.${b.lv})`;
    statDesc = `傷害 ${cur.dmg} · 射程 ${cur.range} 格`;
  } else if (b.type === 'console') {
    table = CONSOLE_LEVELS;
    const cur = table[b.lv];
    title = `${cur.name} (Lv.${b.lv})`;
    statDesc = `產電 +${cur.pps} 電/秒`;
  } else if (b.type === 'mine') {
    table = MINE_LEVELS;
    const cur = table[b.lv];
    title = `${cur.name} (Lv.${b.lv})`;
    statDesc = `產金 +${cur.gps} 金/秒`;
  } else if (b.type === 'repair') {
    table = REPAIR_LEVELS;
    const cur = table[b.lv];
    title = `${cur.name} (Lv.${b.lv})`;
    statDesc = `自動修復 +${(cur.healPct * 100).toFixed(1)}% 門血/秒`;
  } else if (GADGET_DEFS[b.type]) {
    const g = GADGET_DEFS[b.type];
    title = g.name;
    statDesc = g.desc;
  }

  const next = table ? table[b.lv + 1] : null;
  const box = document.createElement('div');
  box.className = 'upgrade-box';

  let nextInfo = b.type === 'grave' ? '幸運古碑加成生效中' : '已達最高等級或無法升級';
  let canUpgrade = false;
  if (next) {
    const reqOk = !next.reqBed || room.bedLv >= next.reqBed;
    const cG = next.costGold || 0;
    const cP = next.costPower || 0;
    canUpgrade = reqOk && me.gold >= cG && me.power >= cP;
    const costParts = [];
    if (cG > 0) costParts.push(`${cG} 金`);
    if (cP > 0) costParts.push(`${cP} 電`);
    nextInfo = reqOk ? `升級至 ${next.name}：${costParts.join(' + ')}` : `需床鋪 Lv.${next.reqBed}`;
  } else if (b.type === 'mystery_box') {
    nextInfo = room.mysteryCd > 0
      ? `冷卻中（剩餘 ${Math.ceil(room.mysteryCd)} 秒）`
      : `每次開啟花費 ${MYSTERY_BOX_COST} 金，隨機開出稀有獎勵或空盒`;
  }

  const curSprite = getBuildingSpriteKey(b.type, b.lv);
  const nextSprite = next ? getBuildingSpriteKey(b.type, b.lv + 1) : null;
  const evolvePreview = (nextSprite && nextSprite !== curSprite)
    ? `<span class="evolve-arrow">→</span><img class="evolve-next" src="/assets/${nextSprite}.png" alt="" title="升級後新外觀" />`
    : '';

  const canRollMystery = b.type === 'mystery_box' && room.mysteryCd <= 0 && me.gold >= MYSTERY_BOX_COST;
  const mysteryBtnHtml = b.type === 'mystery_box'
    ? `<button id="btn-tile-mystery" class="btn btn-primary" type="button" ${canRollMystery ? '' : 'disabled'}>${room.mysteryCd > 0 ? `冷卻 ${Math.ceil(room.mysteryCd)}s` : `開啟魔盒（${MYSTERY_BOX_COST} 金）`}</button>`
    : '';

  box.innerHTML = `
    <div class="upgrade-head">
      <div class="upgrade-sprites"><img src="/assets/${curSprite}.png" alt="" />${evolvePreview}</div>
      <div class="upgrade-meta">
        <strong>${title}</strong>
        <div>${statDesc}</div>
        <div style="color:var(--brass);margin-top:3px;">${nextInfo}</div>
      </div>
    </div>
    <div class="upgrade-actions">
      ${mysteryBtnHtml}
      ${next ? `<button id="btn-tile-up" class="btn btn-primary" type="button" ${canUpgrade ? '' : 'disabled'}>升級</button>` : ''}
      ${canSell ? `<button id="btn-tile-sell" class="btn btn-danger" type="button">拆除（退 50%）</button>` : ''}
    </div>
  `;
  container.appendChild(box);

  const mysteryBtn = box.querySelector('#btn-tile-mystery');
  if (mysteryBtn) {
    mysteryBtn.addEventListener('click', () => {
      sendCmd({ type: 'rollMysteryBox' });
      closeTileModal();
    });
  }
  const upBtn = box.querySelector('#btn-tile-up');
  if (upBtn) {
    upBtn.addEventListener('click', () => {
      sendCmd({ type: 'upgradeBuilding', tx: b.tx, ty: b.ty });
      closeTileModal();
    });
  }
  const sellBtn = box.querySelector('#btn-tile-sell');
  if (sellBtn) {
    sellBtn.addEventListener('click', () => {
      sendCmd({ type: 'sellBuilding', tx: b.tx, ty: b.ty });
      closeTileModal();
    });
  }
}

// ---- Result Overlay ----
function showResultOverlay(state) {
  const iWon = (myRole === 'hunter' && state.winner === 'hunter') ||
               (myRole === 'sleeper' && state.winner === 'sleepers');
  $('result-tag').textContent = state.winner === 'hunter' ? '獵夢者陣營勝出' : '躺平者陣營勝出';
  $('result-title').textContent = iWon ? '勝利' : '落敗';
  $('result-title').style.color = iWon ? '#d4af64' : '#d85b5b';
  $('result-reason').textContent = state.winReason;

  const alive = state.sleepers.filter(s => s.alive).length;
  $('result-stats').innerHTML = `
    <div><span>對局時長</span><strong>${formatTime(state.elapsed)}</strong></div>
    <div><span>獵夢者等級</span><strong>Lv.${state.hunter.lv}</strong></div>
    <div><span>存活躺平者</span><strong>${alive} / 6</strong></div>
    <div><span>獵夢者擊殺</span><strong>${state.hunter.kills} 人</strong></div>
  `;
  $('overlay-result').classList.remove('hidden');
}

$('btn-result-lobby').addEventListener('click', enterLobby);
$('btn-result-again').addEventListener('click', () => {
  if (activeMode === 'training') {
    startTrainingMatch(trainingRole, trainingDiff);
  } else {
    enterLobby();
    startMatchmaking();
  }
});

// ---- HUD Action Buttons ----
$('act-upgrade-bed').addEventListener('click', () => sendCmd({ type: 'upgradeBed' }));
$('act-upgrade-door').addEventListener('click', () => sendCmd({ type: 'upgradeDoor' }));
$('act-repair-door').addEventListener('click', () => sendCmd({ type: 'repairDoor' }));
$('act-skill-frenzy').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'frenzy' }));
$('act-skill-shock').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'shock' }));

$('btn-mute').addEventListener('click', () => {
  const muted = sound.toggleMute();
  $('btn-mute').textContent = muted ? '音效: 關' : '音效: 開';
});
$('btn-center-cam').addEventListener('click', centerCameraOnMe);
$('btn-leave-game').addEventListener('click', enterLobby);

// ---- Keyboard & Canvas Pointer Events ----
window.addEventListener('keydown', (e) => {
  if (!activeMode) return;
  if (['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) {
    keys.add(e.code);
  } else if (e.code === 'Space') {
    if (myRole === 'sleeper') {
      e.preventDefault();
      sendCmd({ type: 'repairDoor' });
    }
  } else if (e.code === 'KeyQ' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'frenzy' });
  } else if (e.code === 'KeyE' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'shock' });
  } else if (e.code === 'Escape') {
    closeTileModal();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

const canvas = $('game-canvas');
canvas.addEventListener('pointerdown', (e) => {
  if (!activeMode) return;
  isDragging = true;
  dragMoved = false;
  dragStart = { x: e.clientX, y: e.clientY, camX: renderer.cam.x, camY: renderer.cam.y };
});

window.addEventListener('pointermove', (e) => {
  if (!isDragging || !activeMode) return;
  const dx = e.clientX - dragStart.x;
  const dy = e.clientY - dragStart.y;
  if (Math.hypot(dx, dy) > 8) {
    dragMoved = true;
    renderer.cam.lockedToPlayer = false;
    renderer.cam.x = dragStart.camX - dx / renderer.cam.zoom;
    renderer.cam.y = dragStart.camY - dy / renderer.cam.zoom;
  }
});

window.addEventListener('pointerup', (e) => {
  if (!isDragging) return;
  isDragging = false;
  if (!activeMode || dragMoved || !lastState) return;

  const rect = canvas.getBoundingClientRect();
  if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;

  const world = renderer.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  const tx = Math.floor(world.x / TILE_SIZE);
  const ty = Math.floor(world.y / TILE_SIZE);

  if (myRole === 'hunter') {
    renderer.cam.lockedToPlayer = true;
    sendCmd({ type: 'moveTo', x: world.x, y: world.y });
    return;
  }

  const me = lastState.sleepers.find(s => s.id === playerId);
  if (!me || !me.alive) return;

  if (me.state === 'walking') {
    renderer.cam.lockedToPlayer = true;
    sendCmd({ type: 'moveTo', x: world.x, y: world.y });
  } else if (me.state === 'sleeping') {
    openBuildModal(tx, ty);
  }
});

canvas.addEventListener('wheel', (e) => {
  if (!activeMode) return;
  e.preventDefault();
  const factor = e.deltaY > 0 ? 0.92 : 1.09;
  renderer.cam.zoom = Math.max(0.55, Math.min(1.65, renderer.cam.zoom * factor));
}, { passive: false });

// ---- Boot ----
if (nickname.length >= 2) {
  enterLobby();
} else {
  showScreen('nickname');
  setTimeout(() => $('nickname-input').focus(), 40);
}
