import {
  TILE_SIZE, ROOM_DEFS, GAME_MODES, normalizeGameMode, getRoomDefsForMode, isTileInRoom,
  BED_LEVELS, DOOR_LEVELS, TURRET_LEVELS, TURRET_BRANCHES, TURRET_BRANCH_UNLOCK_LV, getTurretEffectiveStats, CONSOLE_LEVELS, MINE_LEVELS, REPAIR_LEVELS,
  GADGET_DEFS, MYSTERY_BOX_COST, HUNTER_PASSIVES,
  getBedSpriteKey, getDoorSpriteKey, getBuildingSpriteKey, getHunterTitle,
} from './constants.js?v=20261228-13';
import { GameEngine } from './engine.js?v=20261228-13';
import { GameRenderer } from './renderer.js?v=20261228-13';
import { sound } from './audio.js?v=20261228-13';

const $ = (id) => document.getElementById(id);

const screens = {
  nickname: $('screen-nickname'),
  lobby: $('screen-lobby'),
  mode: $('screen-mode'),
  pool: $('screen-pool'),
  training: $('screen-training'),
  game: $('screen-game'),
};

function showScreen(name) {
  for (const [k, el] of Object.entries(screens)) {
    const show = k === name;
    el.classList.toggle('hidden', !show);
    if (show) {
      el.classList.remove('screen-enter');
      void el.offsetWidth;
      el.classList.add('screen-enter');
    }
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
let myPoolReady = false;

let pendingFlow = 'online'; // 'online' | 'training'
let selectedGameMode = 'classic'; // 'classic' | 'duo'
let trainingRole = 'sleeper';
let trainingDiff = 'normal';

let activeMode = null; // 'training' | 'online'
let localEngine = null;
let lastState = null;
let myRole = 'sleeper';
let lastEventSeq = 0;
let rafId = null;
let lastFrameTs = 0;
let simAccum = 0;
let lastHudTs = 0;
let resultShown = false;
const hudCache = new Map();

function setText(id, val) {
  const s = String(val);
  if (hudCache.get(id) === s) return;
  hudCache.set(id, s);
  const el = $(id);
  if (el) el.textContent = s;
}

const renderer = new GameRenderer($('game-canvas'));

// Input state (Keyboard + Floating-Fixed Virtual Joystick)
const keys = new Set();
const joyMove = { dx: 0, dy: 0 };
let lastSentMove = { dx: 0, dy: 0 };

let isDragging = false;
let isMinimapDragging = false;
let dragPointerId = null;
let dragMoved = false;
let dragStart = { x: 0, y: 0, camX: 0, camY: 0 };
let toastTimer = null;
let activeBuildTab = 'basic';
let tileModalCloseTimer = null;

function showToast(text) {
  const el = $('game-toast');
  el.textContent = text;
  el.classList.remove('hidden');
  requestAnimationFrame(() => el.classList.add('is-visible'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('is-visible');
    setTimeout(() => {
      if (!el.classList.contains('is-visible')) el.classList.add('hidden');
    }, 220);
  }, 2400);
}

function pushFeed(text, alert = false) {
  const feed = $('combat-feed');
  const item = document.createElement('div');
  item.className = 'feed-item' + (alert ? ' alert' : '');
  item.textContent = text;
  feed.prepend(item);
  const maxFeed = (window.innerWidth <= 640 && window.innerHeight > window.innerWidth) ? 3 : 5;
  while (feed.children.length > maxFeed) feed.lastChild.remove();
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
  sound.playUiClick();
  nickname = val.slice(0, 16);
  localStorage.setItem('wusper_dor_nick', nickname);
  enterLobby();
});

function enterLobby() {
  stopActiveGame();
  leaveMatchPool(false);
  $('lobby-nickname').textContent = nickname;
  showScreen('lobby');
}

$('btn-edit-name').addEventListener('click', () => {
  sound.playUiClick();
  leaveMatchPool(false);
  $('nickname-input').value = nickname;
  showScreen('nickname');
  setTimeout(() => $('nickname-input').focus(), 40);
});

// ---- Screen 2 -> Screen 2M: Multi-Mode Selection ----
function openModeSelect(flow) {
  pendingFlow = flow === 'training' ? 'training' : 'online';
  leaveMatchPool(false);
  const isOnline = pendingFlow === 'online';
  $('mode-flow-tag').textContent = isOnline ? '線上匹配 · 選擇模式' : '人機訓練 · 選擇模式';
  $('mode-flow-title').textContent = isOnline ? '選擇聯機對局模式' : '選擇訓練模式';
  $('mode-flow-pill').textContent = isOnline ? '線上匹配' : '人機訓練';
  $('mode-flow-desc').textContent = isOnline
    ? '各模式擁有完全獨立的線上匹配池，點擊下方模式卡片立即進入對應準備室。'
    : '挑選想練習的地圖與規則；雙人模式開局直入雙人房床上，且室友自動為進階 AI。';
  $('mode-classic-slot-tag').textContent = isOnline ? '7 人獨立匹配池' : '雙陣營可選';
  $('mode-duo-slot-tag').textContent = isOnline ? '2 人獨立匹配池' : '室友進階 AI';
  $('mode-duo-hunter-slot-tag').textContent = isOnline ? '2 人獨立匹配池' : '搭檔進階 AI';
  if ($('mode-traitor-slot-tag')) $('mode-traitor-slot-tag').textContent = isOnline ? '2–7 人獨立池' : '內鬼 / 宿友可選';
  if ($('mode-chaos-slot-tag')) $('mode-chaos-slot-tag').textContent = isOnline ? '2–7 人大逃殺' : '全員互坑吃雞';
  if ($('mode-blitz-slot-tag')) $('mode-blitz-slot-tag').textContent = isOnline ? '2–6 人爽局池' : '3×經濟極速局';
  if ($('mode-infection-slot-tag')) $('mode-infection-slot-tag').textContent = isOnline ? '2–6 人屍潮池' : '陣營反轉訓練';
  if ($('mode-boss-slot-tag')) $('mode-boss-slot-tag').textContent = isOnline ? '2–6 人共鬥池' : '世界 Boss 討伐';
  if ($('mode-swap-slot-tag')) $('mode-swap-slot-tag').textContent = isOnline ? '2–7 人爆笑池' : '35 秒靈魂換房';
  $('mode-classic-cta-text').textContent = isOnline ? '進入經典匹配準備室' : '進入經典訓練選角';
  $('mode-duo-cta-text').textContent = isOnline ? '進入雙人匹配準備室' : '進入雙人訓練選角';
  $('mode-duo-hunter-cta-text').textContent = isOnline ? '進入雙獵夢者準備室' : '進入雙獵夢者訓練';
  if ($('mode-traitor-cta-text')) $('mode-traitor-cta-text').textContent = isOnline ? '進入血月內鬼準備室' : '進入血月內鬼訓練';
  if ($('mode-chaos-cta-text')) $('mode-chaos-cta-text').textContent = isOnline ? '進入大亂鬥準備室' : '進入大亂鬥訓練';
  if ($('mode-blitz-cta-text')) $('mode-blitz-cta-text').textContent = isOnline ? '進入魔盒狂歡準備室' : '進入魔盒狂歡訓練';
  if ($('mode-infection-cta-text')) $('mode-infection-cta-text').textContent = isOnline ? '進入屍潮感染準備室' : '進入屍潮感染訓練';
  if ($('mode-boss-cta-text')) $('mode-boss-cta-text').textContent = isOnline ? '進入巨獸討伐準備室' : '進入巨獸討伐訓練';
  if ($('mode-swap-cta-text')) $('mode-swap-cta-text').textContent = isOnline ? '進入靈魂互換準備室' : '進入靈魂互換訓練';
  showScreen('mode');
  if (isOnline) {
    fetch('/api/modes-status').then(r => r.ok ? r.json() : null).then(data => {
      if (!data || !data.counts) return;
      const mapIds = {
        classic: ['mode-classic-slot-tag', '7 人池'],
        duo: ['mode-duo-slot-tag', '2 人池'],
        duo_hunter: ['mode-duo-hunter-slot-tag', '2 人池'],
        traitor: ['mode-traitor-slot-tag', '7 人池'],
        chaos_royale: ['mode-chaos-slot-tag', '7 人池'],
        blitz_box: ['mode-blitz-slot-tag', '6 人池'],
        infection: ['mode-infection-slot-tag', '6 人池'],
        bounty_boss: ['mode-boss-slot-tag', '6 人池'],
        swap_curse: ['mode-swap-slot-tag', '7 人池'],
      };
      let totalOnline = 0;
      for (const [m, [elId, label]] of Object.entries(mapIds)) {
        totalOnline += (data.counts[m] || 0);
        const el = $(elId);
        const cnt = data.counts[m] || 0;
        if (el && cnt > 0) el.textContent = `${label} · ${cnt} 人在線`;
      }
      if (totalOnline > 0 && $('mode-flow-pill')) $('mode-flow-pill').textContent = `線上匹配 · ${totalOnline} 人等待中`;
    }).catch(() => {});
  }
}

$('btn-enter-pool').addEventListener('click', () => {
  sound.playUiClick();
  openModeSelect('online');
});

$('btn-mode-back').addEventListener('click', () => {
  sound.playUiClick();
  enterLobby();
});

document.querySelectorAll('.mode-card').forEach((card) => {
  card.addEventListener('click', () => {
    sound.playUiClick();
    selectedGameMode = normalizeGameMode(card.dataset.mode);
    if (pendingFlow === 'online') {
      enterMatchPool(selectedGameMode);
    } else {
      openTrainingRoom(selectedGameMode);
    }
  });
});

// ---- Screen 2M -> Screen 2B: Mode-Isolated Match Pool & Ready System ----
$('btn-pool-leave').addEventListener('click', () => {
  sound.playUiClick();
  leaveMatchPool(false);
  openModeSelect('online');
});

let hunterVoteMode = false;
let myHunterVote = null;
let poolMaxSlots = 7;
let poolAllowHunterVote = true;
let lastPoolSlots = Array(7).fill(null);

function updateVoteButton(disabled) {
  const btn = $('btn-pool-vote-hunter');
  if (!btn) return;
  btn.disabled = disabled;
  if (hunterVoteMode) {
    btn.textContent = '請點選玩家（點此取消）';
    btn.classList.add('active-vote');
  } else if (myHunterVote) {
    const target = lastPoolSlots.find(s => s && s.id === myHunterVote);
    btn.textContent = target ? `已投獵夢者：${target.name}` : '指定獵夢者投票';
    btn.classList.remove('active-vote');
  } else {
    btn.textContent = '指定獵夢者投票';
    btn.classList.remove('active-vote');
  }
}

$('btn-pool-vote-hunter').addEventListener('click', () => {
  if (!matchWs || matchWs.readyState !== 1) return;
  sound.playUiClick();
  hunterVoteMode = !hunterVoteMode;
  updateVoteButton(false);
  renderPoolSeats(lastPoolSlots);
  if (hunterVoteMode) {
    showToast('請點擊任一玩家卡片，投票指定該玩家為獵夢者（再點已投玩家可取消）');
  }
});

$('btn-pool-ready').addEventListener('click', () => {
  if (!matchWs || matchWs.readyState !== 1) return;
  const nextReady = !myPoolReady;
  sound.playReady(nextReady);
  matchWs.send(JSON.stringify({ type: 'setReady', ready: nextReady }));
});

function enterMatchPool(gameMode = selectedGameMode) {
  leaveMatchPool(false);
  selectedGameMode = normalizeGameMode(gameMode);
  const modeCfg = GAME_MODES[selectedGameMode];
  poolMaxSlots = modeCfg.maxPoolSlots || 7;
  poolAllowHunterVote = !!modeCfg.allowHunterVote;
  myPoolReady = false;
  hunterVoteMode = false;
  myHunterVote = null;
  lastPoolSlots = Array(poolMaxSlots).fill(null);

  $('pool-mode-tag').textContent = `${modeCfg.name} · 獨立匹配池`;
  const poolTitles = {
    classic: '經典匹配準備室',
    duo: '雙人合租準備室',
    duo_hunter: '雙人獵夢者準備室',
    traitor: '血月內鬼準備室',
    chaos_royale: '宿管大亂鬥準備室',
    blitz_box: '魔盒極速狂歡準備室',
    infection: '屍潮感染準備室',
    bounty_boss: '巨獸討伐準備室',
    swap_curse: '靈魂互換準備室',
  };
  $('pool-title').textContent = poolTitles[selectedGameMode] || '匹配準備室';
  $('btn-pool-vote-hunter').classList.toggle('hidden', !poolAllowHunterVote);
  showScreen('pool');
  $('pool-badge').textContent = `0 / ${poolMaxSlots}`;
  $('pool-status-text').textContent = `正在連線至 ${modeCfg.name}（${poolMaxSlots} 人獨立匹配池）...`;
  $('pool-ready-summary').textContent = '已準備 0 / 0';
  updateReadyButton(false, true);
  updateVoteButton(true);
  renderPoolSeats(lastPoolSlots);

  const url = `${wsOrigin()}/ws/matchmaking?mode=${encodeURIComponent(selectedGameMode)}&name=${encodeURIComponent(nickname)}&pid=${encodeURIComponent(playerId)}`;
  matchWs = new WebSocket(url);

  matchWs.addEventListener('open', () => {
    $('pool-status-text').textContent = selectedGameMode === 'duo'
      ? '已進入雙人專屬匹配池，兩人皆點擊「準備」即刻進入合租大宅'
      : (selectedGameMode === 'duo_hunter'
        ? '已進入雙人獵夢者專屬匹配池，兩人皆點擊「準備」即刻聯手出擊'
        : '已進入經典匹配準備室，點擊下方「準備」即可等待開局');
  });

  matchWs.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'poolState') {
        if (msg.maxSlots) poolMaxSlots = msg.maxSlots;
        if (typeof msg.allowHunterVote === 'boolean') {
          poolAllowHunterVote = msg.allowHunterVote;
          $('btn-pool-vote-hunter').classList.toggle('hidden', !poolAllowHunterVote);
        }
        lastPoolSlots = msg.slots || Array(poolMaxSlots).fill(null);
        const mySlot = lastPoolSlots.find(s => s && s.id === playerId);
        myPoolReady = !!(mySlot && mySlot.ready);
        myHunterVote = (mySlot && mySlot.hunterVote) ? mySlot.hunterVote : null;
        $('pool-badge').textContent = `${msg.poolId || '房間'} · ${msg.seatedCount} / ${poolMaxSlots}`;
        $('pool-ready-summary').textContent = `已準備 ${msg.readyCount} / ${msg.seatedCount}`;
        if (msg.seatedCount < 2) {
          $('pool-status-text').textContent = selectedGameMode === 'duo'
            ? (myPoolReady ? '已準備，等待第 2 位合租搭檔加入...' : '等待第 2 位合租搭檔加入（可先點擊準備）')
            : (selectedGameMode === 'duo_hunter'
              ? (myPoolReady ? '已準備，等待第 2 位獵夢者搭檔加入...' : '等待第 2 位獵夢者搭檔加入（可先點擊準備）')
              : (myPoolReady
                ? '已準備，等待其他玩家加入（至少 2 人且全員準備即刻開局）'
                : '等待更多玩家加入中（預設未準備，可先點擊準備）'));
        } else if (msg.readyCount < msg.seatedCount) {
          $('pool-status-text').textContent = '尚有玩家未準備，全員準備後立即開局';
        } else {
          $('pool-status-text').textContent = selectedGameMode === 'duo'
            ? '雙人就緒！正在生成 C1 雙人合租大宅...'
            : (selectedGameMode === 'duo_hunter'
              ? '雙鬼就緒！正在分配異地禁區並啟動宿舍...'
              : '全員準備完成，正在分配陣營並啟動宿舍...');
        }
        updateReadyButton(myPoolReady, false);
        updateVoteButton(!poolAllowHunterVote);
        renderPoolSeats(lastPoolSlots);
      } else if (msg.type === 'matched') {
        const matchedMode = normalizeGameMode(msg.gameMode || selectedGameMode);
        selectedGameMode = matchedMode;
        const roleTxt = msg.role === 'hunter' ? '獵夢者' : '躺平者';
        const modeTxt = matchedMode === 'duo'
          ? '雙人合租協作'
          : (matchedMode === 'duo_hunter' ? '雙獵夢者聯手' : (msg.selectedByVote ? '投票指定' : '隨機分配'));
        $('pool-status-text').textContent = `全員就緒！本局身分（${modeTxt}）：${roleTxt}，正在進入宿舍...`;
        hunterVoteMode = false;
        updateReadyButton(true, true);
        updateVoteButton(true);
        const wsToClose = matchWs;
        matchWs = null;
        if (wsToClose) {
          try { wsToClose.close(); } catch {}
        }
        setTimeout(() => {
          startOnlineRoom(msg.roomId, msg.role, matchedMode);
        }, 550);
      }
    } catch {}
  });

  matchWs.addEventListener('error', () => {
    $('pool-status-text').textContent = '連線失敗，請退出重試或先使用人機訓練';
    updateReadyButton(false, true);
  });

  matchWs.addEventListener('close', () => {
    if (!screens.pool.classList.contains('hidden') && matchWs) {
      $('pool-status-text').textContent = '與匹配伺服器連線中斷，請退出後重新進入';
      updateReadyButton(false, true);
    }
  });
}

function leaveMatchPool(goLobby = true) {
  if (matchWs) {
    const ws = matchWs;
    matchWs = null;
    try { ws.close(); } catch {}
  }
  myPoolReady = false;
  hunterVoteMode = false;
  myHunterVote = null;
  if (goLobby) {
    $('lobby-nickname').textContent = nickname;
    showScreen('lobby');
  }
}

function updateReadyButton(isReady, disabled) {
  const btn = $('btn-pool-ready');
  btn.disabled = disabled;
  if (isReady) {
    btn.textContent = '取消準備';
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-danger');
  } else {
    btn.textContent = '準備';
    btn.classList.remove('btn-danger');
    btn.classList.add('btn-primary');
  }
}

function renderPoolSeats(slots) {
  const grid = $('pool-seats');
  const totalSlots = Math.max(2, poolMaxSlots || slots.length || 7);
  grid.classList.toggle('duo-seats', totalSlots <= 2);
  grid.innerHTML = '';
  for (let i = 0; i < totalSlots; i++) {
    const s = slots[i];
    const card = document.createElement('div');
    const isMe = s && s.id === playerId;
    const isVotedByMe = s && myHunterVote === s.id;
    card.className = 'seat-card'
      + (!s ? ' empty' : '')
      + (isMe ? ' is-me' : '')
      + (s && s.ready ? ' is-ready' : '')
      + (s && hunterVoteMode ? ' vote-selectable' : '')
      + (isVotedByMe ? ' is-voted' : '');
    const seatNo = String(i + 1).padStart(2, '0');
    if (s) {
      const voteBadge = (s.votes > 0)
        ? `<div class="seat-vote-badge">獵夢者票數 ${s.votes}${isVotedByMe ? ' · 已投' : ''}</div>`
        : (hunterVoteMode ? `<div class="seat-vote-hint">點擊投此人</div>` : '');
      card.innerHTML = `
        <div class="seat-top">
          <span>席位 ${seatNo}</span>
          ${isMe ? '<span class="seat-self-tag">你</span>' : ''}
        </div>
        <div class="seat-name">${escapeHtml(s.name)}</div>
        <div class="seat-state ${s.ready ? 'ready' : 'unready'}">${s.ready ? '已準備' : '未準備'}</div>
        ${voteBadge}
      `;
      if (hunterVoteMode) {
        card.addEventListener('click', () => {
          if (!matchWs || matchWs.readyState !== 1) return;
          sound.playUiClick();
          hunterVoteMode = false;
          matchWs.send(JSON.stringify({ type: 'voteHunter', targetId: s.id }));
          updateVoteButton(false);
        });
      }
    } else {
      card.innerHTML = `
        <div class="seat-top"><span>席位 ${seatNo}</span></div>
        <div class="seat-name">等待玩家加入...</div>
        <div class="seat-state vacant">空位</div>
      `;
    }
    grid.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---- Screen 3: Bot Training Room ----
function openTrainingRoom(gameMode = selectedGameMode) {
  selectedGameMode = normalizeGameMode(gameMode);
  const modeCfg = GAME_MODES[selectedGameMode];
  const isDuo = selectedGameMode === 'duo';
  const isDuoHunter = selectedGameMode === 'duo_hunter';
  const allowHunter = modeCfg.allowHunterRole !== false;

  $('training-mode-tag').textContent = `${modeCfg.name} · 單人訓練室`;
  const isTraitor = selectedGameMode === 'traitor';
  const isChaos = selectedGameMode === 'chaos_royale';
  const isBlitz = selectedGameMode === 'blitz_box';
  const isInfection = selectedGameMode === 'infection';
  const isBoss = selectedGameMode === 'bounty_boss';
  const isSwap = selectedGameMode === 'swap_curse';
  $('training-title').textContent = isTraitor
    ? '選擇你的身分（宿友 / 血月內鬼）'
    : (isChaos ? '宿管大亂鬥 · 全員互坑' : (isBoss ? '巨獸討伐戰 · 全員共鬥' : (allowHunter ? '選擇你的陣營' : '雙人合租訓練')));
  $('training-subtitle').textContent = isDuo
    ? '開局直接位於 C1 雙人合租大宅床上，與進階 AI 室友聯手守房。'
    : (isDuoHunter
      ? '兩名獵夢者從不同禁區同時出擊！搭檔獵夢者固定為進階 AI，其餘宿友難度可自選。'
      : (isTraitor
        ? '全員偽裝成躺平者！選擇躺平者揪出 AI 內鬼，或選擇血月內鬼暗中飼鬼斷電並現形變身雙鬼！'
        : (isChaos
          ? '全員互坑大逃殺！沒有隊友，善用引鬼符與偷電賊撐到最後成為唯一贏家！'
          : (isBlitz
            ? '15 秒閃電開戰、3 倍經濟狂飆、上床即送免費神秘魔盒，獵夢者 Lv.3 起步！'
            : (isInfection ? '開局 1 名零號感染者對抗 5 名倖存者，陣亡即轉化為感染體獵夢者，撐過 180 秒黎明即勝！' : (isBoss ? '聯手討伐 Lv.6、4 倍血量宿管泰坦魔神！善用支援空投與集火號角衝擊傷害榜！' : (isSwap ? '每 35 秒所有在床宿友強制互換房間與防線！用靈魂錨定或強制換位玩出極限心理戰！' : '完整 6 名躺平者對抗 1 名獵夢者，其餘席位由 AI 接管。')))))));
  $('role-desc-sleeper').textContent = isDuo
    ? '開局直接就位於 C1 雙人合租大宅床上！與自動進階難度 AI 室友共用金幣、電力與防禦建築，各自床鋪獨立升級與產出。'
    : (isDuoHunter
      ? '挑戰在兩名異地出生的獵夢者圍攻下生存發育，構築防線擊殺雙鬼！'
      : (isTraitor
        ? '扮演忠誠宿友！一邊守房發育，一邊揪出暗中破壞的血月內鬼並發起公審投票！'
        : (isChaos
          ? '在 30 秒一次的混沌輪盤異變中求生，用引鬼符禍水東引、用偷電賊洗劫最富對手！'
          : (isBlitz
            ? '開局上床即免費送 1 座神秘魔盒，3 倍經濟產出、50 金狂抽魔盒打造神裝防線！'
            : '開局尋找宿舍上床關門，靠床鋪與礦機累積金幣與電力，建造炮台、維修台與高科技設施擊殺獵夢者。'))));
  const hunterTitleEl = document.querySelector('#role-pick-hunter .role-title');
  if (hunterTitleEl) hunterTitleEl.textContent = isTraitor ? '血月內鬼' : '獵夢者';
  $('role-desc-hunter').textContent = isDuoHunter
    ? '與自動進階 AI 獵夢者搭檔從不同禁區同時出擊，雙鬼夾擊摧毀所有宿舍防線！'
    : (isTraitor
      ? '開局偽裝成躺平者上床發育！暗中飼鬼、全場拉閘斷電，75 秒後血月現形化身為第二名獵夢者！'
      : (isBlitz
        ? '15 秒極速解封且開局即 Lv.3，雙倍經驗成長與 -35% 技能冷卻，火力全開橫掃宿舍！'
        : '30 秒解除禁錮後於邊緣出擊，攻擊房門與擊殺宿友累積經驗升級，施放狂暴與震懾摧毀所有防線。'));

  $('role-pick-hunter').classList.toggle('hidden', !allowHunter);
  $('training-role-grid').classList.toggle('single-role', !allowHunter);
  if (!allowHunter) {
    trainingRole = 'sleeper';
    document.querySelectorAll('.role-card').forEach(c => c.classList.toggle('selected', c.dataset.role === 'sleeper'));
  } else if (isDuoHunter) {
    trainingRole = 'hunter';
    document.querySelectorAll('.role-card').forEach(c => c.classList.toggle('selected', c.dataset.role === 'hunter'));
  }

  $('training-diff-note').textContent = isDuo
    ? '合租室友固定為進階 AI，此處調整其餘宿友與獵夢者難度'
    : '搭檔獵夢者固定為進階 AI，此處調整場上躺平者 AI 難度';
  $('training-diff-note').classList.toggle('hidden', !isDuo && !isDuoHunter);
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.disabled = false;
    btn.classList.toggle('active', btn.dataset.diff === trainingDiff);
  });

  showScreen('training');
}

$('btn-open-training').addEventListener('click', () => {
  sound.playUiClick();
  openModeSelect('training');
});

$('btn-training-back').addEventListener('click', () => {
  sound.playUiClick();
  openModeSelect('training');
});

document.querySelectorAll('.role-card').forEach((card) => {
  card.addEventListener('click', () => {
    sound.playUiClick();
    document.querySelectorAll('.role-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    trainingRole = card.dataset.role;
  });
});

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    sound.playUiClick();
    document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    trainingDiff = btn.dataset.diff;
  });
});

$('btn-training-start').addEventListener('click', () => {
  sound.playUiClick();
  const modeCfg = GAME_MODES[selectedGameMode];
  const effRole = modeCfg.allowHunterRole === false ? 'sleeper' : trainingRole;
  startTrainingMatch(effRole, trainingDiff, selectedGameMode);
});

// ---- Start Match (Training or Online) ----
function startTrainingMatch(role, diff, gameMode = selectedGameMode) {
  stopActiveGame();
  activeMode = 'training';
  selectedGameMode = normalizeGameMode(gameMode);
  myRole = (selectedGameMode === 'traitor' && role === 'hunter') ? 'sleeper' : role;
  lastEventSeq = 0;
  resultShown = false;

  renderer.setGameMode(selectedGameMode);
  localEngine = new GameEngine({
    mode: 'training',
    gameMode: selectedGameMode,
    aiDifficulty: diff,
    humanPlayers: [{ id: playerId, name: nickname, role }],
  });
  lastState = localEngine.getSnapshot(playerId);
  enterGameScreen();
}

// ---- Weak-Network Stack: Delta Merge, RTT/Weak-Net Monitor, Auto-Reconnect & Command Queue ----
let activeRoomId = null;
let roomReconnectTimer = null;
let roomReconnectAttempt = 0;
let roomPingTimer = null;
let lastRoomMsgTs = 0;
let netRttMs = 0;
let isWeakNet = false;
let lastReportedWeakNet = null;
let nextCmdSeq = 1;
const pendingCmdQueue = [];
let lastMoveSendTs = 0;

function mergeDeltaState(prev, incoming) {
  if (!incoming) return prev;
  if (!incoming.hunter && Array.isArray(incoming.hunters) && incoming.hunters.length > 0) {
    incoming.hunter = incoming.hunters[0];
  }
  if (incoming.delta && prev && Array.isArray(prev.rooms)) {
    const rooms = prev.rooms.slice();
    if (Array.isArray(incoming.roomsDelta)) {
      for (const rd of incoming.roomsDelta) {
        const idx = rooms.findIndex(r => r.id === rd.id);
        if (idx !== -1) rooms[idx] = rd;
        else rooms.push(rd);
      }
    }
    incoming.rooms = rooms;
  } else if (!Array.isArray(incoming.rooms) && prev && Array.isArray(prev.rooms)) {
    incoming.rooms = prev.rooms;
  }
  return incoming;
}

function updateNetPillUi(rtt, weak) {
  const pill = $('hud-net-pill');
  const txt = $('hud-net-text');
  if (!pill || !txt) return;
  if (activeMode !== 'online') {
    pill.classList.add('hidden');
    return;
  }
  pill.classList.remove('hidden');
  const ms = Math.max(1, Math.round(rtt));
  txt.textContent = weak ? `${ms}ms · 弱網省流` : `${ms}ms`;
  pill.classList.toggle('net-weak', weak);
  pill.classList.toggle('net-warn', !weak && ms > 140);
}

function setReconnectBanner(text) {
  const el = $('hud-reconnect-banner');
  if (!el) return;
  if (!text) {
    el.classList.add('hidden');
  } else {
    el.textContent = text;
    el.classList.remove('hidden');
  }
}

function clearRoomTimers() {
  if (roomReconnectTimer) { clearTimeout(roomReconnectTimer); roomReconnectTimer = null; }
  if (roomPingTimer) { clearInterval(roomPingTimer); roomPingTimer = null; }
}

function flushPendingCmds() {
  if (!roomWs || roomWs.readyState !== 1) return;
  while (pendingCmdQueue.length > 0) {
    const item = pendingCmdQueue.shift();
    try { roomWs.send(JSON.stringify(item)); } catch { break; }
  }
}

function connectRoomSocket(roomId, isReconnect = false) {
  clearRoomTimers();
  if (roomWs) {
    const old = roomWs;
    roomWs = null;
    try { old.close(); } catch {}
  }
  if (activeMode !== 'online' || !roomId) return;

  const url = `${wsOrigin()}/ws/room/${encodeURIComponent(roomId)}?pid=${encodeURIComponent(playerId)}`;
  const ws = new WebSocket(url);
  roomWs = ws;
  lastRoomMsgTs = performance.now();

  ws.addEventListener('open', () => {
    if (roomWs !== ws) return;
    roomReconnectAttempt = 0;
    lastRoomMsgTs = performance.now();
    setReconnectBanner('');
    if (isReconnect) showToast('已自動重連至房間！');
    // Check browser NetworkInformation API hint
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && ['slow-2g', '2g', '3g'].includes(conn.effectiveType)) {
      isWeakNet = true;
    }
    try { ws.send(JSON.stringify({ type: 'netMode', weak: isWeakNet })); } catch {}
    lastReportedWeakNet = isWeakNet;
    try { ws.send(JSON.stringify({ type: 'ping', t: Date.now() })); } catch {}
    flushPendingCmds();

    roomPingTimer = setInterval(() => {
      if (roomWs !== ws || ws.readyState !== 1) return;
      const now = performance.now();
      if (now - lastRoomMsgTs > 6500 && !resultShown) {
        setReconnectBanner('連線逾時，正在自動重連房間...');
        try { ws.close(); } catch {}
        return;
      }
      try { ws.send(JSON.stringify({ type: 'ping', t: Date.now() })); } catch {}
    }, 3000);
  });

  ws.addEventListener('message', (ev) => {
    if (roomWs !== ws) return;
    lastRoomMsgTs = performance.now();
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'pong') {
        const sample = Math.max(1, Date.now() - (Number(msg.t) || Date.now()));
        netRttMs = netRttMs ? (netRttMs * 0.65 + sample * 0.35) : sample;
        const nextWeak = netRttMs > 260;
        if (nextWeak !== isWeakNet) {
          isWeakNet = nextWeak;
          renderer.isWeakNet = isWeakNet;
          if (ws.readyState === 1 && lastReportedWeakNet !== isWeakNet) {
            lastReportedWeakNet = isWeakNet;
            ws.send(JSON.stringify({ type: 'netMode', weak: isWeakNet }));
          }
        }
        updateNetPillUi(netRttMs, isWeakNet);
      } else if (msg.type === 'init') {
        myRole = msg.role;
        if (msg.gameMode) {
          selectedGameMode = normalizeGameMode(msg.gameMode);
          renderer.setGameMode(selectedGameMode);
        }
        lastState = mergeDeltaState(null, msg.state);
        if (!isReconnect) {
          renderer.resetSmooth();
          centerCameraOnMe();
        }
        updateRoleBadge();
      } else if (msg.type === 'state') {
        lastState = mergeDeltaState(lastState, msg.state);
        if (lastState && lastState.events && lastState.events.length > 0) {
          processEvents(lastState.events);
        }
      } else if (msg.type === 'peerStatus') {
        if (msg.name) {
          pushFeed(msg.connected ? `${msg.name} 已重新連線` : `${msg.name} 暫時斷線（等待重連）`);
        }
      } else if (msg.type === 'toast') {
        showToast(msg.text);
      }
    } catch {}
  });

  const scheduleReconnect = () => {
    if (roomWs !== ws) return;
    clearRoomTimers();
    if (activeMode !== 'online' || resultShown || !activeRoomId) return;
    roomReconnectAttempt++;
    if (roomReconnectAttempt > 12) {
      setReconnectBanner('無法重連伺服器，請退出後重新匹配');
      showToast('連線中斷次數過多，請檢查網路');
      return;
    }
    const delay = Math.min(5000, 800 * Math.pow(1.6, roomReconnectAttempt - 1));
    setReconnectBanner(`網路波動，${(delay / 1000).toFixed(1)} 秒後自動重連（第 ${roomReconnectAttempt} 次）...`);
    roomReconnectTimer = setTimeout(() => {
      connectRoomSocket(activeRoomId, true);
    }, delay);
  };

  ws.addEventListener('close', scheduleReconnect);
  ws.addEventListener('error', () => {
    try { ws.close(); } catch {}
  });
}

function startOnlineRoom(roomId, role, gameMode = selectedGameMode) {
  stopActiveGame();
  activeMode = 'online';
  activeRoomId = roomId;
  selectedGameMode = normalizeGameMode(gameMode);
  myRole = role;
  lastEventSeq = 0;
  resultShown = false;
  netRttMs = 0;
  isWeakNet = false;
  lastReportedWeakNet = null;
  roomReconnectAttempt = 0;
  pendingCmdQueue.length = 0;
  sound.setAmbience(false);
  localEngine = null;
  lastState = null;

  renderer.setGameMode(selectedGameMode);
  enterGameScreen();
  showToast('正在同步線上房間...');
  connectRoomSocket(roomId, false);
}

function enterGameScreen() {
  showScreen('game');
  $('overlay-result').classList.remove('is-open');
  $('overlay-result').classList.add('hidden');
  $('combat-feed').innerHTML = '';
  closeTileModal();
  resetJoystick();
  renderer.resetSmooth();
  renderer.selectedTile = null;
  renderer.cam.lockedToPlayer = true;
  // Portrait phone gets wider FOV so rooms + surrounding corridor fit comfortably
  const isPortraitPhone = window.innerWidth <= 640 && window.innerHeight > window.innerWidth;
  renderer.cam.zoom = isPortraitPhone ? 0.74 : (window.innerWidth < 768 ? 0.84 : (window.innerWidth <= 1024 ? 0.92 : 1.0));
  renderer.resize();
  hudCache.clear();
  simAccum = 0;
  lastHudTs = 0;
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
  let ent = null;
  if (myRole === 'hunter') {
    const hList = (lastState.hunters && lastState.hunters.length > 0) ? lastState.hunters : (lastState.hunter ? [lastState.hunter] : []);
    ent = hList.find(h => h.id === playerId && h.alive) || hList.find(h => h.alive) || lastState.hunter;
  } else {
    const me = lastState.sleepers.find(s => s.id === playerId);
    if (me && !me.alive && lastState.minions) {
      ent = lastState.minions.find(m => m.sleeperId === playerId) || me;
    } else {
      ent = me;
    }
  }
  if (ent) {
    renderer.centerOn(ent.x, ent.y);
    renderer.cam.lockedToPlayer = true;
  }
}

function stopActiveGame() {
  clearRoomTimers();
  activeRoomId = null;
  pendingCmdQueue.length = 0;
  setReconnectBanner('');
  if ($('hud-net-pill')) $('hud-net-pill').classList.add('hidden');
  if ($('hud-mode-bar')) $('hud-mode-bar').classList.add('hidden');
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (roomWs) {
    const ws = roomWs;
    roomWs = null;
    try { ws.close(); } catch {}
  }
  localEngine = null;
  lastState = null;
  activeMode = null;
  keys.clear();
  resetJoystick();
  closeTileModal();
}

function sendCmd(cmd) {
  if (activeMode === 'training' && localEngine) {
    const res = localEngine.handleCommand(playerId, cmd);
    if (res && !res.ok && res.reason) showToast(res.reason);
  } else if (activeMode === 'online') {
    const isMove = cmd.type === 'move' || cmd.type === 'moveTo';
    const payload = isMove
      ? { type: 'cmd', cmd }
      : { type: 'cmd', cid: `c${nextCmdSeq++}_${Date.now() % 10000}`, cmd };
    if (roomWs && roomWs.readyState === 1) {
      roomWs.send(JSON.stringify(payload));
    } else if (!isMove) {
      if (pendingCmdQueue.length < 10) pendingCmdQueue.push(payload);
      showToast('重連中，指令已暫存並將於連線恢復後執行');
    }
  }
}

// ---- Main 120fps Render & Exact-Time Simulation Loop ----
const FIXED_SIM_DT = 1 / 60;

function gameLoop(ts) {
  const rawDt = Math.max(0.001, (ts - lastFrameTs) / 1000);
  const renderDt = Math.min(0.05, rawDt);
  lastFrameTs = ts;

  try {
    updateMovementInput();

    if (activeMode === 'training' && localEngine) {
      simAccum += Math.min(0.10, rawDt);
      let stepped = false;
      let steps = 0;
      while (simAccum >= FIXED_SIM_DT && steps < 2) {
        localEngine.step(FIXED_SIM_DT);
        simAccum -= FIXED_SIM_DT;
        stepped = true;
        steps++;
      }
      if (steps >= 2 && simAccum > FIXED_SIM_DT) simAccum = 0;
      if (stepped || !lastState) {
        lastState = localEngine.getSnapshot(playerId);
        processEvents(lastState.events);
      }
    }

    if (lastState) {
      renderer.render(lastState, playerId, myRole, renderDt);
      if (ts - lastHudTs >= 120) {
        lastHudTs = ts;
        updateHud(lastState);
      }

      if (lastState.phase === 'ended' && !resultShown) {
        resultShown = true;
        updateHud(lastState);
        showResultOverlay(lastState);
      }
    }
  } catch (err) {
    console.error('[gameLoop]', err);
  }

  if (activeMode) {
    rafId = requestAnimationFrame(gameLoop);
  } else {
    rafId = null;
  }
}

window.addEventListener('resize', () => {
  if (activeMode) renderer.resize();
});

function updateMovementInput() {
  let dx = 0, dy = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) dy -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) dy += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;

  if (dx === 0 && dy === 0 && (joyMove.dx !== 0 || joyMove.dy !== 0)) {
    dx = joyMove.dx;
    dy = joyMove.dy;
  }

  const stopping = (dx === 0 && dy === 0) && (lastSentMove.dx !== 0 || lastSentMove.dy !== 0);
  const movedEnough = Math.hypot(dx - lastSentMove.dx, dy - lastSentMove.dy) > 0.04;

  const nowTs = performance.now();
  const minMoveInterval = activeMode === 'online' ? (isWeakNet ? 90 : 48) : 0;
  if (stopping || (movedEnough && (nowTs - lastMoveSendTs >= minMoveInterval))) {
    lastMoveSendTs = nowTs;
    lastSentMove = { dx, dy };
    sendCmd({ type: 'move', dx, dy });
    if (dx !== 0 || dy !== 0) {
      renderer.cam.lockedToPlayer = true;
    }
  }
}

// ---- Floating-Fixed Virtual Joystick (隨動固定搖桿) ----
const joyZone = $('joystick-zone');
const joyBase = $('joystick-base');
const joyKnob = $('joystick-knob');
let joyPointerId = null;
let joyOrigin = { x: 0, y: 0 };
const JOY_MAX_RADIUS = 42;

function resetJoystick() {
  joyPointerId = null;
  joyMove.dx = 0;
  joyMove.dy = 0;
  joyBase.classList.remove('active');
  joyBase.style.left = '';
  joyBase.style.top = '';
  joyBase.style.bottom = '';
  joyKnob.style.transform = 'translate(0px, 0px)';
}

joyZone.addEventListener('pointerdown', (e) => {
  if (!activeMode || joyPointerId !== null) return;
  e.preventDefault();
  e.stopPropagation();
  joyPointerId = e.pointerId;
  joyZone.setPointerCapture(e.pointerId);

  const rect = joyZone.getBoundingClientRect();
  const baseW = joyBase.offsetWidth || 112;
  const half = baseW / 2;

  // Dynamically relocate joystick base to the touch-down point within the movement zone
  const localX = Math.max(half, Math.min(rect.width - half, e.clientX - rect.left));
  const localY = Math.max(half, Math.min(rect.height - half, e.clientY - rect.top));
  joyBase.style.left = `${localX - half}px`;
  joyBase.style.top = `${localY - half}px`;
  joyBase.style.bottom = 'auto';
  joyBase.classList.add('active');

  joyOrigin.x = rect.left + localX;
  joyOrigin.y = rect.top + localY;
  updateJoystickDrag(e.clientX, e.clientY);
});

joyZone.addEventListener('pointermove', (e) => {
  if (e.pointerId !== joyPointerId) return;
  e.preventDefault();
  e.stopPropagation();
  updateJoystickDrag(e.clientX, e.clientY);
});

function endJoystick(e) {
  if (e.pointerId !== joyPointerId) return;
  e.preventDefault();
  e.stopPropagation();
  try { joyZone.releasePointerCapture(e.pointerId); } catch {}
  resetJoystick();
}

joyZone.addEventListener('pointerup', endJoystick);
joyZone.addEventListener('pointercancel', endJoystick);

function updateJoystickDrag(cx, cy) {
  const rawDx = cx - joyOrigin.x;
  const rawDy = cy - joyOrigin.y;
  const dist = Math.hypot(rawDx, rawDy);
  const clamped = Math.min(JOY_MAX_RADIUS, dist);
  const nx = dist > 0.01 ? (rawDx / dist) : 0;
  const ny = dist > 0.01 ? (rawDy / dist) : 0;

  joyKnob.style.transform = `translate(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px)`;

  if (dist < 7) {
    joyMove.dx = 0;
    joyMove.dy = 0;
  } else {
    const strength = Math.min(1, dist / JOY_MAX_RADIUS);
    joyMove.dx = Math.round(nx * strength * 100) / 100;
    joyMove.dy = Math.round(ny * strength * 100) / 100;
  }
}

// ---- Events & Multi-Layered SFX ----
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
        resetJoystick();
      }
    } else if (ev.type === 'huntStart') {
      sound.playHuntStart();
      sound.setAmbience(true);
      pushFeed('30 秒倒數結束，獵夢者已解除禁錮！', true);
    } else if (ev.type === 'doorHit') {
      const px = (ev.tx + 0.5) * TILE_SIZE;
      const py = (ev.ty + 0.5) * TILE_SIZE;
      renderer.addAttackSlash(ev.ax, ev.ay, px, py, !!ev.isCrit, !!ev.isMinion);
      renderer.triggerDoorHit(ev.roomId, px, py, ev.dmg, !!ev.isCrit);
      if (ev.dmg > 0) {
        renderer.addFloater(px, py - 10, ev.isCrit ? `暴擊 -${ev.dmg}` : `-${ev.dmg}`, ev.isCrit ? '#ffb454' : '#e06c6c');
      } else {
        renderer.addFloater(px, py - 10, '免疫', '#d4af64');
      }
      if (Math.hypot(px - renderer.cam.x, py - renderer.cam.y) < 620) {
        const pan = Math.max(-0.75, Math.min(0.75, (px - renderer.cam.x) / 480));
        sound.playDoorHit(pan);
      }
    } else if (ev.type === 'infectionTurn') {
      sound.playHuntStart();
      pushFeed(`☣️ ${ev.name} 被感染轉化為獵夢者！（當前屍潮 ${ev.infectedCount} 隻 · 倖存者獲得絕境護盾與 120 金）`, true);
      showToast(`☣️ ${ev.name} 加入感染屍潮！`);
      if (ev.sleeperId === playerId) {
        myRole = 'hunter';
        updateRoleBadge();
        centerCameraOnMe();
      }
    } else if (ev.type === 'infectionFlare') {
      sound.playBedClaim();
      pushFeed(`✨ ${ev.casterName} 發射聖光淨化彈，淨化擊中 ${ev.hitCount} 名感染體！`);
    } else if (ev.type === 'infectionDawnWin') {
      pushFeed(`🌅 黎明降臨！${ev.count} 名倖存者成功撐過屍潮圍攻！`, true);
    } else if (ev.type === 'titanPhase') {
      sound.playHuntStart();
      pushFeed(ev.msg || '🔥 宿管泰坦進入狂化階段！', true);
      showToast(ev.msg || 'Boss 階段轉換！');
    } else if (ev.type === 'raidSupply') {
      sound.playBedClaim();
      pushFeed(`📦 ${ev.casterName} 向 ${ev.targetName}（${ev.roomName}）發射支援空投：+80 金與 28% 門血修復！`);
    } else if (ev.type === 'raidHorn') {
      sound.playHuntStart();
      pushFeed(`📯 ${ev.casterName} 吹響集火號角！全隊炮台攻速 +45%、傷害 +25%（7 秒）！`, true);
      showToast('📯 集火號角啟動！全隊火力狂飆！');
    } else if (ev.type === 'soulSwap') {
      sound.playHuntStart();
      pushFeed(`🔮 第 ${ev.swapNum} 次靈魂互換完成！${ev.count} 位宿友已隨機互換宿舍防線！`, true);
      showToast('🔮 靈魂互換！你已傳送到新宿舍！');
      closeTileModal();
      centerCameraOnMe();
    } else if (ev.type === 'swapAnchor') {
      pushFeed(`⚓ ${ev.name} 啟動靈魂錨定，免疫下一次換房！`);
    } else if (ev.type === 'swapForce') {
      sound.playHuntStart();
      pushFeed(`⚡ ${ev.casterName} 發動強制換位，與 ${ev.targetName} 瞬間交換宿舍！`, true);
      showToast(`⚡ ${ev.casterName} 與 ${ev.targetName} 強制換位！`);
      closeTileModal();
      centerCameraOnMe();
    } else if (ev.type === 'blitzFreeBox') {
      pushFeed(`🎲 ${ev.name} 上床獲贈免費神秘魔盒！`);
    } else if (ev.type === 'traitorSabotage') {
      sound.playHuntStart();
      pushFeed(ev.msg || '🩸 血月內鬼發動了暗殺技！', true);
      showToast(ev.msg || '血月異常發生！');
    } else if (ev.type === 'traitorAwaken') {
      sound.playHuntStart();
      pushFeed(`🩸 血月現形！「${ev.name}」露出真面目，化身第二名獵夢者（Lv.${ev.lv}）！`, true);
      showToast(`🩸 ${ev.name} 血月現形！`);
      if (ev.traitorId === playerId) {
        myRole = 'hunter';
        updateRoleBadge();
        centerCameraOnMe();
      }
    } else if (ev.type === 'traitorVote') {
      pushFeed(`🔍 ${ev.voterName} 舉報了「${ev.targetName}」（${ev.votes}/${ev.needed} 票）`);
    } else if (ev.type === 'traitorExposed') {
      sound.playBedClaim();
      pushFeed(ev.msg || `🔍 內鬼「${ev.name}」已被公審揪出！`, true);
      showToast(ev.msg || '內鬼暴露！');
    } else if (ev.type === 'traitorFalseVote') {
      pushFeed(ev.msg || '❌ 公審投票冤枉了好人！', true);
      showToast(ev.msg || '冤枉好人！');
    } else if (ev.type === 'chaosBounty') {
      pushFeed(`👑 懸賞更新：${ev.roomName}（${ev.ownerName}）成為最富懸賞房（金幣 +30%）！`);
    } else if (ev.type === 'chaosRoulette') {
      sound.playHuntStart();
      pushFeed(`🎰 混沌輪盤【${ev.name}】：${ev.desc}`, true);
      showToast(`🎰 混沌輪盤：${ev.name}！`);
    } else if (ev.type === 'chaosLure') {
      pushFeed(`🎯 ${ev.casterName} 施放引鬼符，將獵夢者引向 ${ev.roomName}！`, true);
    } else if (ev.type === 'chaosSiphon') {
      pushFeed(`⚡ ${ev.casterName} 施放偷電賊，從 ${ev.victimName} 竊取 ${ev.stolen} 金並癱瘓維修！`, true);
    } else if (ev.type === 'chaosWinner') {
      pushFeed(`🏆 宿管大亂鬥結束！${ev.name} 成為最後唯一的倖存者！`, true);
    } else if (ev.type === 'doorBreak') {
      sound.playDoorBreak();
      if (typeof ev.tx === 'number' && typeof ev.ty === 'number') {
        const px = (ev.tx + 0.5) * TILE_SIZE;
        const py = (ev.ty + 0.5) * TILE_SIZE;
        renderer.addBurstParticles(px, py, '#c88c54', 22);
        renderer.addShockwave(px, py, 56, 'rgba(216, 132, 72, 0.8)');
      }
      pushFeed(`${ev.roomName} 房門已被摧毀！`, true);
    } else if (ev.type === 'buildingDestroyed') {
      const pan = Math.max(-0.75, Math.min(0.75, (ev.x - renderer.cam.x) / 480));
      sound.playDoorHit(pan);
      renderer.addAttackSlash(ev.ax, ev.ay, ev.x, ev.y, false, false);
      renderer.addBurstParticles(ev.x, ev.y, '#d49a62', 16);
      renderer.addFloater(ev.x, ev.y - 16, `破壞 +${ev.xp || 26} XP`, '#e8b672');
    } else if (ev.type === 'hunterHeal') {
      renderer.addFloater(ev.x, ev.y - 28, `+${ev.amt} HP`, '#6ee7b7');
      renderer.addShockwave(ev.x, ev.y, 44, 'rgba(110, 231, 183, 0.65)');
    } else if (ev.type === 'sleeperKilled') {
      sound.playKill();
      const extra = ev.destroyedCount > 0 ? `（摧毀 ${ev.destroyedCount} 設施 +${ev.xpGained} XP）` : '';
      const cond = ev.condolence > 0 ? ` · 節哀順變 +${ev.condolence} 金` : '';
      pushFeed(`${ev.name} 已被獵夢者淘汰！${extra}${cond}`, true);
      renderer.addBurstParticles(ev.x, ev.y, '#d85b5b', 20);
      renderer.addFloater(ev.x, ev.y - 16, `淘汰 +${ev.xpGained || 150} XP`, '#d85b5b');
      if (ev.sleeperId === playerId) {
        closeTileModal();
        resetJoystick();
        renderer.cam.lockedToPlayer = false;
      }
    } else if (ev.type === 'minionSpawn') {
      sound.playMinionSpawn();
      pushFeed(`${ev.name} (Lv.${ev.lv || 1}) 現身走廊，協助獵夢者攻門！`, true);
      renderer.addFloater(ev.x, ev.y - 18, `倀鬼甦醒 Lv.${ev.lv || 1}`, '#d9a0b8');
      renderer.addShockwave(ev.x, ev.y, 70, 'rgba(156, 70, 104, 0.78)');
      if (ev.sleeperId === playerId) {
        renderer.cam.lockedToPlayer = true;
        showToast('你已化為倀鬼！可使用搖桿、WASD 或點擊地圖移動攻門');
      }
    } else if (ev.type === 'minionRevived') {
      sound.playUpgrade();
      pushFeed(`獵夢者復活了 ${ev.name}！獲得 10 秒無敵（傷害變為 ${ev.dmgPct}%）`, true);
      renderer.addFloater(ev.x, ev.y - 24, `復活！無敵 10s`, '#6ee7b7');
      renderer.addShockwave(ev.x, ev.y, 90, 'rgba(110, 231, 183, 0.85)');
      if (ev.sleeperId === playerId) {
        renderer.cam.lockedToPlayer = true;
        showToast(`你已被獵夢者復活！10 秒無敵（傷害 ${ev.dmgPct}%），快找空房上床！`);
      }
    } else if (ev.type === 'deadLootSold') {
      sound.playCoinTick(ev.refundPower > 0);
      const parts = [];
      if (ev.refundGold > 0) parts.push(`+${ev.refundGold} 金`);
      if (ev.refundPower > 0) parts.push(`+${ev.refundPower} 電`);
      const txt = parts.length ? parts.join(' ') : '已變賣';
      renderer.addFloater(ev.x, ev.y - 14, `變賣 ${txt}`, '#f2cc78');
      if (ev.sleeperId === playerId) {
        showToast(`成功出售亡者房間設施：${txt}`);
      }
    } else if (ev.type === 'cannonSplash') {
      renderer.addShockwave(ev.x, ev.y, ev.r || 90, 'rgba(235, 134, 62, 0.78)');
      renderer.addBurstParticles(ev.x, ev.y, '#f59e0b', 12);
    } else if (ev.type === 'minionLevelUp') {
      sound.playMinionSpawn();
      pushFeed(`${ev.name} 獨立升級至 Lv.${ev.lv}！`);
      renderer.addFloater(ev.x, ev.y - 20, `倀鬼 Lv.${ev.lv}`, '#e3b0c4');
    } else if (ev.type === 'minionBanished') {
      pushFeed(`${ev.name} 已被炮台擊退（22 秒後保留等級重生）`);
      renderer.addFloater(ev.x, ev.y - 16, '擊退倀鬼', '#d4af64');
    } else if (ev.type === 'relicSmash') {
      sound.playDoorHit();
      renderer.addAttackSlash(ev.ax, ev.ay, ev.x, ev.y, false, false);
      renderer.addBurstParticles(ev.x, ev.y, '#d4b272', 14);
      pushFeed(`獵夢者砸毀空房遺留設施，獲得 +${ev.xp} XP`);
      renderer.addFloater(ev.x, ev.y - 16, `+${ev.xp} XP`, '#e8c488');
    } else if (ev.type === 'mysteryResult') {
      sound.playMysteryRoll();
      pushFeed(`神秘魔盒：${ev.text}`);
      renderer.addFloater(ev.x, ev.y - 20, ev.text, '#ebd299');
      if (ev.sleeperId === playerId) showToast(`魔盒開啟：${ev.text}`);
    } else if (ev.type === 'hunterKilled') {
      sound.playKill();
      if (ev.remainingHunters > 0) {
        pushFeed(`${ev.hunterName || '獵夢者'} 已被防線擊殺！場上仍餘 ${ev.remainingHunters} 名獵夢者！`, true);
        if (typeof ev.x === 'number') {
          renderer.addBurstParticles(ev.x, ev.y, '#e6b85c', 20);
          renderer.addShockwave(ev.x, ev.y, 110, 'rgba(230, 184, 92, 0.85)');
        }
      }
    } else if (ev.type === 'hunterLevelUp') {
      sound.playHunterLevelUp();
      pushFeed(`${ev.name || '獵夢者'} 升級至 Lv.${ev.lv}！`, true);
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
      } else if (ev.skill === 'shadow_step') {
        pushFeed('獵夢者發動「暗影突襲」，高速突進且免疫控制！', true);
        renderer.addShockwave(ev.x, ev.y, 120, 'rgba(110, 130, 175, 0.8)');
      } else if (ev.skill === 'blood_siphon') {
        pushFeed(`獵夢者發動「嗜血汲取」，立即回復 ${ev.heal || 0} HP 並附帶吸血！`, true);
        renderer.addShockwave(ev.x, ev.y, 135, 'rgba(205, 52, 68, 0.85)');
      } else if (ev.skill === 'clone') {
        pushFeed('獵夢者發動「虛影分身」，召喚高機動虛影分身（持續 20 秒）！', true);
        renderer.addShockwave(ev.x, ev.y, 105, 'rgba(148, 163, 184, 0.80)');
      }
    } else if (ev.type === 'cloneDefeated') {
      sound.playCoinTick(true);
      renderer.addShockwave(ev.x, ev.y, 85, 'rgba(148, 163, 184, 0.75)');
      renderer.addFloater(ev.x, ev.y - 18, '擊破虛影分身', '#e2e8f0');
      const myReward = (ev.rewards || []).find(r => r.ownerId === playerId);
      if (myReward) {
        const parts = [];
        if (myReward.gold > 0) parts.push(`+${myReward.gold} 金`);
        if (myReward.power > 0) parts.push(`+${myReward.power} 電`);
        const txt = parts.join(' ') || '+0 金';
        showToast(`擊敗虛影分身！參與砲台 ${myReward.turretCount} 座 / 發射 ${myReward.shots} 發，獲得 ${txt}`);
        pushFeed(`${myReward.name} 擊破虛影分身，獲得分身賞金 ${txt}`);
      } else {
        pushFeed('獵夢者的虛影分身已被防線擊破！');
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
    } else if (ev.type === 'incomeTick') {
      renderer.triggerIncomePop(ev.bedTx, ev.bedTy, 'gold', ev.bedGold);
      if (ev.mines) {
        for (const [tx, ty, amt] of ev.mines) {
          renderer.triggerIncomePop(tx, ty, 'gold', amt);
        }
      }
      if (ev.consoles) {
        for (const [tx, ty, amt] of ev.consoles) {
          renderer.triggerIncomePop(tx, ty, 'power', amt);
        }
      }
      if (ev.sleeperId === playerId) {
        sound.playCoinTick(!!(ev.consoles && ev.consoles.length));
      }
    }
  }
}

// ---- HUD Updates ----
function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}


function openTraitorAccuseModal(state) {
  const modal = $('tile-modal');
  const title = $('tile-modal-title');
  const body = $('tile-modal-body');
  const tabs = $('tile-modal-tabs');
  if (!modal || !title || !body) return;
  title.textContent = '🔍 公審舉報血月內鬼';
  if (tabs) tabs.classList.add('hidden');
  const suspects = state.sleepers.filter(s => s.alive && s.id !== playerId);
  const vc = state.modeState?.voteCounts || {};
  body.innerHTML = `<p style="font-size:12px;color:#cbd5e1;margin:0 0 10px;">選擇你懷疑的宿友投票（達半數立即揭露；冤枉好人將扣除 35% 金幣）</p>` +
    suspects.map(s => `
      <button type="button" class="build-item-btn" data-accuse-id="${escapeHtml(s.id)}" style="width:100%;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;padding:8px 12px;">
        <strong>${escapeHtml(s.name)}</strong>
        <span style="font-size:12px;color:#fca5a5;">${vc[s.id] ? `已獲 ${vc[s.id]} 票` : '點擊舉報'}</span>
      </button>
    `).join('');
  body.querySelectorAll('[data-accuse-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      sound.playUiClick();
      sendCmd({ type: 'traitorAccuse', targetId: btn.dataset.accuseId });
      closeTileModal();
    });
  });
  modal.classList.remove('hidden');
}

let lastModeBarSig = '';
function updateModeHud(state) {
  const bar = $('hud-mode-bar');
  if (!bar) return;
  const ms = state.modeState;
  if (!ms || state.phase === 'ended') {
    if (!bar.classList.contains('hidden')) bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');

  // Auto-switch Traitor to Hunter role UI upon awakening
  if (ms.kind === 'traitor' && ms.isMeTraitor && ms.awakened && myRole !== 'hunter') {
    myRole = 'hunter';
    updateRoleBadge();
  }

  if (ms.kind === 'traitor') {
    const isT = !!ms.isMeTraitor;
    const sig = `T:${isT}:${ms.exposed}:${ms.awakened}:${Math.ceil(ms.blackoutTimer)}:${Math.ceil(ms.feedCd)}:${Math.ceil(ms.blackoutCd)}:${ms.awakenRemain}:${Math.ceil(ms.myAccuseCd || 0)}:${state.phase}`;
    if (sig === lastModeBarSig) return;
    lastModeBarSig = sig;
    if (isT && !ms.awakened) {
      const canAwaken = ms.exposed || ms.awakenRemain <= 0;
      bar.innerHTML = `
        <span class="mode-pill-tag is-crimson">🩸 秘密身分：血月內鬼${ms.exposed ? ' (已暴露)' : ''}</span>
        <button type="button" class="mode-act-btn btn-blood" id="mbtn-t-feed" ${state.phase !== 'hunt' || ms.feedCd > 0 ? 'disabled' : ''}>飼鬼導向 40金${ms.feedCd > 0 ? ` (${Math.ceil(ms.feedCd)}s)` : ''}</button>
        <button type="button" class="mode-act-btn btn-blood" id="mbtn-t-blackout" ${state.phase !== 'hunt' || ms.blackoutCd > 0 ? 'disabled' : ''}>拉閘斷電 25電${ms.blackoutCd > 0 ? ` (${Math.ceil(ms.blackoutCd)}s)` : ''}</button>
        <button type="button" class="mode-act-btn btn-gold" id="mbtn-t-awaken" ${!canAwaken ? 'disabled' : ''}>血月現形${!canAwaken ? ` (${ms.awakenRemain}s)` : ''}</button>
      `;
      $('mbtn-t-feed')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'traitorFeed' }); });
      $('mbtn-t-blackout')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'traitorBlackout' }); });
      $('mbtn-t-awaken')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'traitorAwaken' }); });
    } else if (isT && ms.awakened) {
      bar.innerHTML = `<span class="mode-pill-tag is-crimson">🩸 已血月現形 · 獵殺所有忠誠宿友！</span>`;
    } else {
      const bTag = ms.blackoutTimer > 0 ? ` · ⚡斷電 ${Math.ceil(ms.blackoutTimer)}s` : '';
      const accuseDisabled = ms.exposed || ms.awakened || (ms.myAccuseCd || 0) > 0;
      bar.innerHTML = `
        <span class="mode-pill-tag">🛡️ 忠誠宿友${bTag}</span>
        <button type="button" class="mode-act-btn btn-gold" id="mbtn-t-accuse" ${accuseDisabled ? 'disabled' : ''}>${ms.exposed ? '內鬼已暴露' : ((ms.myAccuseCd || 0) > 0 ? `公審冷卻 ${Math.ceil(ms.myAccuseCd)}s` : '🔍 公審舉報內鬼')}</button>
      `;
      $('mbtn-t-accuse')?.addEventListener('click', () => { sound.playUiClick(); openTraitorAccuseModal(state); });
    }
  } else if (ms.kind === 'chaos_royale') {
    const evTxt = ms.activeEvent ? `🎰 ${ms.activeEvent.name} (${ms.activeEvent.ttl}s)` : `🎰 輪盤倒數 ${ms.rouletteRemain}s`;
    const sig = `C:${evTxt}:${Math.ceil(ms.myLureCd || 0)}:${Math.ceil(ms.mySiphonCd || 0)}:${state.phase}`;
    if (sig === lastModeBarSig) return;
    lastModeBarSig = sig;
    bar.innerHTML = `
      <span class="mode-pill-tag is-chaos">${escapeHtml(evTxt)}</span>
      <button type="button" class="mode-act-btn btn-chaos" id="mbtn-c-lure" ${state.phase !== 'hunt' || (ms.myLureCd || 0) > 0 ? 'disabled' : ''}>🎯 引鬼符 60金${(ms.myLureCd || 0) > 0 ? ` (${Math.ceil(ms.myLureCd)}s)` : ''}</button>
      <button type="button" class="mode-act-btn btn-gold" id="mbtn-c-siphon" ${state.phase !== 'hunt' || (ms.mySiphonCd || 0) > 0 ? 'disabled' : ''}>⚡ 偷電賊 40電${(ms.mySiphonCd || 0) > 0 ? ` (${Math.ceil(ms.mySiphonCd)}s)` : ''}</button>
    `;
    $('mbtn-c-lure')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'chaosLure' }); });
    $('mbtn-c-siphon')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'chaosSiphon' }); });
  } else if (ms.kind === 'blitz_box') {
    const me = state.sleepers.find(s => s.id === playerId);
    const myRoom = me && me.roomId !== null ? state.rooms.find(r => r.id === me.roomId) : null;
    const hasBox = myRoom && myRoom.buildings.some(b => b.type === 'mystery_box');
    const boxCd = myRoom ? Math.ceil(myRoom.mysteryCd || 0) : 0;
    const sig = `B:${hasBox}:${boxCd}:${myRole}`;
    if (sig === lastModeBarSig) return;
    lastModeBarSig = sig;
    bar.innerHTML = `
      <span class="mode-pill-tag">⚡ 3×極速經濟 · 魔盒 ${ms.mysteryBoxCost || 50}金</span>
      ${hasBox && myRole !== 'hunter' ? `<button type="button" class="mode-act-btn btn-gold" id="mbtn-b-roll" data-hk="1" ${boxCd > 0 ? 'disabled' : ''}>[1] 🎲 快捷抽魔盒${boxCd > 0 ? ` (${boxCd}s)` : ''}</button>` : ''}
    `;
    $('mbtn-b-roll')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'rollMysteryBox' }); });
  } else if (ms.kind === 'infection') {
    const sig = `I:${ms.dawnRemain}:${ms.infectedCount}:${Math.ceil(ms.surgeTimer)}:${Math.ceil(ms.myFlareCd || 0)}:${myRole}:${state.phase}`;
    if (sig === lastModeBarSig) return;
    lastModeBarSig = sig;
    bar.innerHTML = `
      <span class="mode-pill-tag ${myRole === 'hunter' ? 'is-crimson' : ''}">🌅 黎明倒數 ${ms.dawnRemain}s · ☣️ 感染體 ${ms.infectedCount}</span>
      ${myRole !== 'hunter' ? `<button type="button" class="mode-act-btn btn-emerald" id="mbtn-i-flare" data-hk="1" ${state.phase !== 'hunt' || (ms.myFlareCd || 0) > 0 ? 'disabled' : ''}>[1] ✨ 聖光淨化 80金${(ms.myFlareCd || 0) > 0 ? ` (${Math.ceil(ms.myFlareCd)}s)` : ''}</button>` : '<span class="mode-pill-tag is-crimson">獵殺所有倖存者阻止黎明！</span>'}
    `;
    $('mbtn-i-flare')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'infectionFlare' }); });
  } else if (ms.kind === 'bounty_boss') {
    const dpsTxt = (ms.topDps || []).map((d, i) => `${i + 1}.${d.name} ${d.dmg}`).join(' | ');
    const sig = `R:${ms.bossPhase}:${Math.ceil(ms.hornTimer)}:${dpsTxt}:${Math.ceil(ms.mySupplyCd || 0)}:${Math.ceil(ms.myHornCd || 0)}:${state.phase}`;
    if (sig === lastModeBarSig) return;
    lastModeBarSig = sig;
    bar.innerHTML = `
      <span class="mode-pill-tag is-crimson">👹 泰坦 P${ms.bossPhase}${ms.hornTimer > 0 ? ` · 📯增傷 ${Math.ceil(ms.hornTimer)}s` : ''}</span>
      ${dpsTxt ? `<span class="dps-mini">🏆 ${escapeHtml(dpsTxt)}</span>` : ''}
      <button type="button" class="mode-act-btn btn-emerald" id="mbtn-r-supply" data-hk="1" ${(ms.mySupplyCd || 0) > 0 ? 'disabled' : ''}>[1] 📦 支援空投 60金${(ms.mySupplyCd || 0) > 0 ? ` (${Math.ceil(ms.mySupplyCd)}s)` : ''}</button>
      <button type="button" class="mode-act-btn btn-gold" id="mbtn-r-horn" data-hk="2" ${(ms.myHornCd || 0) > 0 ? 'disabled' : ''}>[2] 📯 集火號角 35電${(ms.myHornCd || 0) > 0 ? ` (${Math.ceil(ms.myHornCd)}s)` : ''}</button>
    `;
    $('mbtn-r-supply')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'raidSupply' }); });
    $('mbtn-r-horn')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'raidHorn' }); });
  } else if (ms.kind === 'swap_curse') {
    const sig = `S:${ms.swapRemain}:${ms.isMeAnchored}:${Math.ceil(ms.myAnchorCd || 0)}:${Math.ceil(ms.myForceCd || 0)}:${myRole}:${state.phase}`;
    if (sig === lastModeBarSig) return;
    lastModeBarSig = sig;
    bar.innerHTML = `
      <span class="mode-pill-tag is-chaos">🔮 下次換房 ${ms.swapRemain}s${ms.isMeAnchored ? ' · ⚓已錨定' : ''}</span>
      ${myRole !== 'hunter' ? `
        <button type="button" class="mode-act-btn btn-cyan" id="mbtn-s-anchor" data-hk="1" ${ms.isMeAnchored || (ms.myAnchorCd || 0) > 0 ? 'disabled' : ''}>[1] ⚓ 靈魂錨定 75金${(ms.myAnchorCd || 0) > 0 ? ` (${Math.ceil(ms.myAnchorCd)}s)` : ''}</button>
        <button type="button" class="mode-act-btn btn-chaos" id="mbtn-s-force" data-hk="2" ${(ms.myForceCd || 0) > 0 ? 'disabled' : ''}>[2] ⚡ 強制換位 50電${(ms.myForceCd || 0) > 0 ? ` (${Math.ceil(ms.myForceCd)}s)` : ''}</button>
      ` : '<span class="mode-pill-tag">獵夢者：趁換房混亂逐個擊破！</span>'}
    `;
    $('mbtn-s-anchor')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'swapAnchor' }); });
    $('mbtn-s-force')?.addEventListener('click', () => { sound.playUiClick(); sendCmd({ type: 'swapForce' }); });
  }
}

function updateHud(state) {
  updateModeHud(state);
  const aliveCount = state.sleepers.filter(s => s.alive).length;
  const minionCount = state.minions ? state.minions.length : 0;
  const minionSuffix = minionCount > 0 ? ` · 倀鬼 ${minionCount}` : '';
  setText('hud-alive-count', `存活 ${aliveCount}/${state.sleepers.length}${minionSuffix} · ${formatTime(state.elapsed)}`);

  const banner = $('hud-phase-banner');
  if (state.phase === 'prep') {
    setText('hud-phase-banner', `獵夢者蘇醒倒數 ${Math.ceil(state.prepTimer)}s`);
    banner.classList.remove('danger');
  } else if (state.phase === 'hunt') {
    const hList = (state.hunters && state.hunters.length > 0) ? state.hunters : [state.hunter];
    if (hList.length > 1) {
      const aliveH = hList.filter(x => x.alive).length;
      const maxLv = Math.max(...hList.map(x => x.lv));
      setText('hud-phase-banner', `雙獵夢者出沒 (${aliveH}/${hList.length}) · 最高 Lv.${maxLv}`);
    } else {
      setText('hud-phase-banner', `${getHunterTitle(state.hunter.lv)}出沒中 · Lv.${state.hunter.lv}`);
    }
    banner.classList.add('danger');
  } else {
    setText('hud-phase-banner', state.winner === 'hunter' ? '獵夢者勝利' : '躺平者勝利');
  }

  if (myRole === 'hunter') {
    const hList = (state.hunters && state.hunters.length > 0) ? state.hunters : [state.hunter];
    const h = hList.find(x => x.id === playerId) || state.hunter;
    const totalKills = hList.reduce((acc, x) => acc + (x.kills || 0), 0);
    setText('hud-room-tag', h.alive ? `${getHunterTitle(h.lv)}` : '已陣亡 · 觀戰搭檔');
    setText('hud-hlv', `Lv.${h.lv}`);
    setText('hud-hhp', `${Math.ceil(h.hp)} / ${h.maxHp}`);
    setText('hud-hxp', `${Math.floor(h.xp)} / ${h.xpNext}`);
    setText('hud-hkills', hList.length > 1 ? `${h.kills} (總${totalKills}/6)` : `${h.kills} / 6`);
    const st = !h.alive ? '已陣亡'
      : (h.locked ? '禁錮中'
      : (h.shadowTimer > 0 ? '暗影突襲'
      : (h.siphonTimer > 0 ? '嗜血汲取'
      : (h.frenzyTimer > 0 ? '狂暴中'
      : (h.healing ? '回血中' : '狩獵中')))));
    setText('hud-hstate', st);

    const unlockedPassives = HUNTER_PASSIVES.filter(p => h.lv >= p.lv).map(p => p.name);
    const gearStacks = Object.values(h.buffs || {}).reduce((acc, v) => acc + (v || 0), 0);
    const passiveTxt = unlockedPassives.length > 0
      ? `被動：${unlockedPassives.join(' / ')} · 裝備 ${gearStacks} 層`
      : `被動：Lv.3 解鎖厚皮耐打 · 裝備 ${gearStacks} 層`;
    setText('hud-hunter-passives', passiveTxt);

    const hpPctStr = Math.max(0, Math.min(100, (h.hp / Math.max(1, h.maxHp)) * 100)).toFixed(1) + '%';
    if (hudCache.get('__hhpW') !== hpPctStr) {
      hudCache.set('__hhpW', hpPctStr);
      $('hud-hhp-bar').style.width = hpPctStr;
    }

    $('hud-walk-hint').classList.add('hidden');
    $('fab-sleeper').classList.add('hidden');
    $('fab-hunter').classList.toggle('hidden', state.phase === 'ended');

    // Dynamic "復活 + 名字" buttons when Hunter is close to 1 or more Minions
    const revWrap = $('fab-hunter-revive');
    if (state.phase !== 'ended' && h.alive && !h.locked && state.minions && state.minions.length > 0) {
      const nearby = state.minions.filter(m => Math.hypot(m.x - h.x, m.y - h.y) <= 2.6 * TILE_SIZE);
      const sig = nearby.map(m => `${m.id}:${m.baseName}`).join('|');
      if (revWrap.dataset.sig !== sig) {
        revWrap.dataset.sig = sig;
        revWrap.innerHTML = '';
        for (const m of nearby) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fab-revive-btn';
          btn.innerHTML = `<span class="fab-revive-dot"></span><span>復活 ${m.baseName}</span>`;
          btn.addEventListener('click', () => {
            sound.playUiClick();
            sendCmd({ type: 'reviveMinion', minionId: m.id });
          });
          revWrap.appendChild(btn);
        }
      }
      revWrap.classList.toggle('hidden', nearby.length === 0);
    } else {
      if (revWrap.dataset.sig !== '') {
        revWrap.dataset.sig = '';
        revWrap.innerHTML = '';
      }
      revWrap.classList.add('hidden');
    }

    const showJoy = h.alive && state.phase !== 'ended';
    joyZone.classList.toggle('hidden', !showJoy);

    const btnF = $('act-skill-frenzy');
    const btnS = $('act-skill-shock');
    const btnSh = $('act-skill-shadow');
    const btnSi = $('act-skill-siphon');
    const btnCl = $('act-skill-clone');
    btnF.disabled = h.locked || h.frenzyCd > 0 || !h.alive;
    btnS.disabled = h.locked || h.shockCd > 0 || !h.alive;
    btnSh.disabled = h.locked || h.shadowCd > 0 || !h.alive;
    btnSi.disabled = h.locked || h.siphonCd > 0 || !h.alive;
    if (btnCl) btnCl.disabled = h.locked || (h.cloneCd || 0) > 0 || !h.alive;
    setText('lbl-frenzy-cd', h.locked ? '禁錮' : (h.frenzyCd > 0 ? `${Math.ceil(h.frenzyCd)}s` : '就緒'));
    setText('lbl-shock-cd', h.locked ? '禁錮' : (h.shockCd > 0 ? `${Math.ceil(h.shockCd)}s` : '就緒'));
    setText('lbl-shadow-cd', h.locked ? '禁錮' : (h.shadowCd > 0 ? `${Math.ceil(h.shadowCd)}s` : '就緒'));
    setText('lbl-siphon-cd', h.locked ? '禁錮' : (h.siphonCd > 0 ? `${Math.ceil(h.siphonCd)}s` : '就緒'));
    if ($('lbl-clone-cd')) setText('lbl-clone-cd', h.locked ? '禁錮' : ((h.cloneCd || 0) > 0 ? `${Math.ceil(h.cloneCd)}s` : '就緒'));
  } else {
    const me = state.sleepers.find(s => s.id === playerId);
    if (!me) return;
    setText('hud-gold', me.gold);
    setText('hud-power', me.power);

    const roomDefs = getRoomDefsForMode(state.gameMode);
    const myRoom = me.roomId !== null ? state.rooms.find(r => r.id === me.roomId) : null;
    let gps = 0, pps = 0;
    let myBedLv = myRoom ? myRoom.bedLv : 1;
    if (myRoom && me.alive && me.state === 'sleeping') {
      const mult = myRoom.hasGrave ? 1.2 : 1.0;
      if (myRoom.isDuo && Array.isArray(myRoom.beds)) {
        for (const bed of myRoom.beds) {
          if (bed.ownerId === playerId) myBedLv = bed.bedLv;
          const bOwner = bed.ownerId ? state.sleepers.find(s => s.id === bed.ownerId) : null;
          if (bOwner && bOwner.alive && bOwner.state === 'sleeping') {
            gps += Math.ceil(BED_LEVELS[bed.bedLv].gps * mult);
          }
        }
      } else {
        gps += Math.ceil(BED_LEVELS[myRoom.bedLv].gps * mult);
      }
      for (const b of myRoom.buildings) {
        if (b.type === 'console') pps += CONSOLE_LEVELS[b.lv].pps;
        if (b.type === 'mine') gps += Math.ceil(MINE_LEVELS[b.lv].gps * mult);
      }
    }
    setText('hud-gps', `+${gps}/s`);
    setText('hud-pps', `+${pps}/s`);

    // Top-left status panel room tag & Door HP bar
    const doorFill = $('hud-door-bar-fill');
    if (myRoom && me.alive && me.state === 'sleeping') {
      const def = roomDefs[myRoom.id] || ROOM_DEFS[myRoom.id];
      const duoTag = myRoom.isDuo ? ' · 雙人共用' : '';
      setText('hud-room-tag', `${def.name} · 床Lv.${myBedLv} · 門Lv.${myRoom.doorLv}${duoTag}`);
      if (myRoom.doorBroken) {
        const rcd = myRoom.doorRebuildCd || 0;
        setText('hud-door-hp', rcd > 0 ? `已破壞（${Math.ceil(rcd)}s後可重建）` : '已破壞（可點房門重建）');
        doorFill.style.width = '0%';
        doorFill.className = 'door-hp-fill danger';
      } else {
        const curHp = Math.ceil(myRoom.doorHp);
        const maxHp = myRoom.doorMaxHp;
        const pct = Math.max(0, Math.min(100, (curHp / Math.max(1, maxHp)) * 100));
        const shieldTxt = myRoom.shieldTimer > 0 ? ' [無敵]' : '';
        setText('hud-door-hp', `${curHp} / ${maxHp}${shieldTxt}`);
        doorFill.style.width = pct.toFixed(1) + '%';
        doorFill.className = 'door-hp-fill' + (myRoom.shieldTimer > 0 ? ' shield' : (pct < 35 ? ' danger' : (pct < 65 ? ' warn' : '')));
      }
    } else if (!me.alive) {
      setText('hud-room-tag', '已陣亡 · 倀鬼觀戰');
      setText('hud-door-hp', '--');
      doorFill.style.width = '0%';
      doorFill.className = 'door-hp-fill danger';
    } else {
      setText('hud-room-tag', '尋找空房中');
      setText('hud-door-hp', '未入房');
      doorFill.style.width = '0%';
      doorFill.className = 'door-hp-fill';
    }

    $('fab-hunter').classList.add('hidden');
    $('fab-hunter-revive').classList.add('hidden');
    const myMinion = (!me.alive && state.minions) ? state.minions.find(m => m.sleeperId === playerId) : null;
    const hintEl = $('hud-walk-hint');
    const showJoy = ((me.alive && me.state === 'walking') || !!myMinion) && state.phase !== 'ended';
    joyZone.classList.toggle('hidden', !showJoy);

    if (me.state === 'walking' && me.alive) {
      const invTxt = me.invulnTimer > 0 ? `無敵 ${Math.ceil(me.invulnTimer)}s · ` : '';
      const debuffTxt = me.reviveCount > 0 ? `（復活 ${me.reviveCount} 次，傷害 ${Math.round((me.dmgMult ?? 1) * 100)}%）` : '';
      setText('hud-walk-hint', `${invTxt}使用左下搖桿或 WASD 移動，進房靠近床鋪自動上床關門${debuffTxt}`);
      hintEl.classList.remove('hidden');
      $('fab-sleeper').classList.add('hidden');
    } else if (me.state === 'sleeping' && myRoom && me.alive) {
      if (me.reviveCount > 0) {
        setText('hud-walk-hint', `已復活 ${me.reviveCount} 次 · 目前傷害倍率 ${Math.round((me.dmgMult ?? 1) * 100)}%`);
        hintEl.classList.remove('hidden');
      } else {
        hintEl.classList.add('hidden');
      }
      $('fab-sleeper').classList.toggle('hidden', state.phase === 'ended');

      const btnRep = $('act-repair-door');
      btnRep.disabled = myRoom.doorBroken || me.repairCd > 0;
      setText('lbl-repair-cd', myRoom.doorBroken ? '已破' : (me.repairCd > 0 ? `${Math.ceil(me.repairCd)}s` : '就緒'));
    } else if (!me.alive) {
      if (myMinion) {
        setText('hud-walk-hint', `已化為可控倀鬼 Lv.${myMinion.lv}（HP ${myMinion.hp}/${myMinion.maxHp}）· 搖桿/WASD/點擊移動攻門，靠近獵夢者可被復活`);
      } else {
        setText('hud-walk-hint', '已化為倀鬼 · 正在獵夢者陣地復活中，請稍候...');
      }
      hintEl.classList.remove('hidden');
      $('fab-sleeper').classList.add('hidden');
    } else {
      hintEl.classList.add('hidden');
      $('fab-sleeper').classList.add('hidden');
    }

    refreshTileModal(state);
  }
}

// ---- Tile Build / Upgrade Popover ----
let lastTileModalSig = '';
let tileModalPointerDown = false;

function showTileModalAnimated() {
  const modal = $('tile-modal');
  clearTimeout(tileModalCloseTimer);
  if (modal.classList.contains('hidden')) {
    modal.classList.remove('hidden');
    requestAnimationFrame(() => modal.classList.add('is-open'));
  } else {
    modal.classList.add('is-open');
  }
}

function closeTileModal() {
  const modal = $('tile-modal');
  renderer.selectedTile = null;
  lastTileModalSig = '';
  if (modal.classList.contains('hidden')) return;
  modal.classList.remove('is-open');
  clearTimeout(tileModalCloseTimer);
  tileModalCloseTimer = setTimeout(() => {
    if (!modal.classList.contains('is-open')) {
      modal.classList.add('hidden');
    }
  }, 230);
}

let tileModalAllowClick = false;
$('tile-modal').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  tileModalAllowClick = true;
  tileModalPointerDown = true;
}, true);
window.addEventListener('pointerup', () => { tileModalPointerDown = false; }, true);
window.addEventListener('pointercancel', () => { tileModalPointerDown = false; }, true);
$('tile-modal').addEventListener('click', (e) => {
  if (!tileModalAllowClick && e.detail > 0) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);

$('tile-modal-close').addEventListener('click', () => {
  sound.playUiClick();
  closeTileModal();
});

function openBuildModal(tx, ty, isRefresh = false, stateObj = null) {
  const st = stateObj || lastState;
  if (!st || myRole !== 'sleeper') {
    if (isRefresh) closeTileModal();
    return false;
  }
  const me = st.sleepers.find(s => s.id === playerId);
  if (!me || !me.alive) {
    if (isRefresh) closeTileModal();
    return false;
  }

  const modal = $('tile-modal');
  const body = $('tile-modal-body');

  const roomDefs = getRoomDefsForMode(st.gameMode);
  // Check if clicked tile is a sellable building inside ANY dead owner's room
  for (const r of st.rooms) {
    const rOwner = r.ownerId ? st.sleepers.find(s => s.id === r.ownerId) : null;
    const isDeadRoom = r.ownerDead || (rOwner && !rOwner.alive);
    if (!isDeadRoom) continue;
    const rDef = roomDefs[r.id] || ROOM_DEFS[r.id];
    if (!rDef || !isTileInRoom(rDef, tx, ty)) continue;
    const deadBld = r.buildings.find(b => b.tx === tx && b.ty === ty && b.type !== 'grave');
    if (deadBld) {
      const sig = `dead:${tx},${ty}:${r.id}:${deadBld.type}:${deadBld.lv}`;
      if (isRefresh && sig === lastTileModalSig) return true;
      const prevScroll = isRefresh ? body.scrollTop : 0;
      if (!isRefresh) {
        sound.playUiClick();
        tileModalAllowClick = false;
      }
      renderer.selectedTile = { tx, ty };
      lastTileModalSig = sig;
      body.innerHTML = '';
      $('tile-modal-tabs').classList.add('hidden');
      $('tile-modal-title').textContent = `${rDef.name} · 亡者遺留設施`;
      renderDeadBuildingPanel(body, deadBld, r);
      showTileModalAnimated();
      if (isRefresh) body.scrollTop = prevScroll;
      return true;
    }
  }

  if (me.state !== 'sleeping' || me.roomId === null) {
    closeTileModal();
    return false;
  }
  const room = st.rooms.find(r => r.id === me.roomId);
  const def = room ? (roomDefs[room.id] || ROOM_DEFS[room.id]) : null;
  if (!room || !def) {
    if (isRefresh) closeTileModal();
    return false;
  }

  const isDoor = tx === def.door[0] && ty === def.door[1];
  const clickedBed = Array.isArray(room.beds)
    ? room.beds.find(b => b.tx === tx && b.ty === ty)
    : ((tx === def.bed[0] && ty === def.bed[1]) ? { idx: 0, tx: def.bed[0], ty: def.bed[1], ownerId: room.ownerId, bedLv: room.bedLv } : null);
  const isBed = !!clickedBed;
  const inRoom = isTileInRoom(def, tx, ty);

  if (!isDoor && !isBed && !inRoom) {
    closeTileModal();
    return false;
  }

  let sig = '';
  let existing = null;
  const gVal = Math.floor(me.gold);
  const pVal = Math.floor(me.power);
  if (isDoor) {
    sig = `door:${tx},${ty}:${gVal}:${pVal}:${room.doorLv}:${Math.ceil(room.doorHp)}:${room.doorMaxHp}:${room.doorBroken ? 1 : 0}:${Math.ceil(room.doorRebuildCd || 0)}:${Math.ceil(me.repairCd || 0)}`;
  } else if (isBed) {
    sig = `bed:${tx},${ty}:${gVal}:${pVal}:${clickedBed.bedLv}:${clickedBed.ownerId || ''}:${room.doorLv}:${Math.ceil(room.mysteryCd || 0)}`;
  } else {
    existing = room.buildings.find(b => b.tx === tx && b.ty === ty);
    if (existing) {
      sig = `bld:${tx},${ty}:${gVal}:${pVal}:${existing.type}:${existing.lv}:${existing.branch || ''}:${room.bedLv}`;
    } else {
      const bKey = room.buildings.map(b => b.type).sort().join(',');
      sig = `empty:${tx},${ty}:${activeBuildTab}:${gVal}:${pVal}:${room.bedLv}:${bKey}`;
    }
  }

  if (isRefresh && sig === lastTileModalSig) return true;
  const prevScroll = isRefresh ? body.scrollTop : 0;

  if (!isRefresh) {
    sound.playUiClick();
    tileModalAllowClick = false;
  }
  renderer.selectedTile = { tx, ty };
  lastTileModalSig = sig;
  body.innerHTML = '';

  const tabsEl = $('tile-modal-tabs');
  if (isDoor) {
    tabsEl.classList.add('hidden');
    $('tile-modal-title').textContent = '房門管理';
    renderDoorPanel(body, me, room);
  } else if (isBed) {
    tabsEl.classList.add('hidden');
    const isMyBed = !room.isDuo || clickedBed.ownerId === playerId;
    $('tile-modal-title').textContent = isMyBed ? '我的床鋪管理' : '雙人間另一張床鋪';
    renderBedPanel(body, me, room, clickedBed, st);
  } else if (existing) {
    tabsEl.classList.add('hidden');
    $('tile-modal-title').textContent = '設施管理';
    renderUpgradePanel(body, existing, me, room);
  } else {
    tabsEl.classList.remove('hidden');
    $('tile-modal-title').textContent = '建造設施';
    renderBuildList(body, tx, ty, me, room, tabsEl);
  }
  showTileModalAnimated();
  if (isRefresh) body.scrollTop = prevScroll;
  return true;
}

function refreshTileModal(state) {
  if (tileModalPointerDown) return;
  const modal = $('tile-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  if (!renderer.selectedTile) return;
  openBuildModal(renderer.selectedTile.tx, renderer.selectedTile.ty, true, state);
}

function renderBedPanel(container, me, room, bedObj = null, state = null) {
  const bedLv = bedObj ? bedObj.bedLv : room.bedLv;
  const isMyBed = !room.isDuo || !bedObj || bedObj.ownerId === playerId;
  const cur = BED_LEVELS[bedLv];
  const next = BED_LEVELS[bedLv + 1];
  const curSprite = getBedSpriteKey(bedLv);
  const nextSprite = (isMyBed && next) ? getBedSpriteKey(bedLv + 1) : null;
  const evolvePreview = (nextSprite && nextSprite !== curSprite)
    ? `<span class="evolve-arrow">→</span><img class="evolve-next" src="/assets/${nextSprite}.png?v=20261228-13" alt="" title="升級後新外觀" />`
    : '';

  if (!isMyBed) {
    const mate = (bedObj && bedObj.ownerId && state) ? state.sleepers.find(s => s.id === bedObj.ownerId) : null;
    const mateLabel = mate && mate.alive ? `室友「${escapeHtml(mate.name)}」的床鋪` : '目前空置的雙人房床鋪';
    const box = document.createElement('div');
    box.className = 'upgrade-box';
    box.innerHTML = `
      <div class="upgrade-head">
        <div class="upgrade-sprites"><img src="/assets/${curSprite}.png?v=20261228-13" alt="" /></div>
        <div class="upgrade-meta">
          <strong>${mateLabel} (Lv.${bedLv})</strong>
          <div>獨立產出：${mate && mate.alive ? `+${cur.gps} 金/秒（匯入共用金庫）` : '無人使用中'}</div>
          <div style="color:#93c5fd;margin-top:4px;">雙人房內資源與建築共用，請點擊自己的床鋪進行升級。</div>
        </div>
      </div>
    `;
    container.appendChild(box);
    return;
  }

  let nextInfo = '已達最高等級';
  let canUpgrade = false;
  if (next) {
    const reqOk = room.doorLv >= next.reqDoor;
    const costParts = [];
    if (next.costGold > 0) costParts.push(`${next.costGold} 金`);
    if (next.costPower > 0) costParts.push(`${next.costPower} 電`);
    canUpgrade = reqOk && me.gold >= next.costGold && me.power >= next.costPower;
    nextInfo = reqOk
      ? `升級至 ${next.name}（+${next.gps} 金/秒）：${costParts.join(' + ')}`
      : `需要房門先升級至 Lv.${next.reqDoor}`;
  }

  const box = document.createElement('div');
  box.className = 'upgrade-box';
  box.innerHTML = `
    <div class="upgrade-head">
      <div class="upgrade-sprites"><img src="/assets/${curSprite}.png?v=20261228-13" alt="" />${evolvePreview}</div>
      <div class="upgrade-meta">
        <strong>${cur.name} (Lv.${bedLv})</strong>
        <div>獨立產出：+${cur.gps} 金/秒${room.hasGrave ? '（聚財 +20%）' : ''}${room.isDuo ? ' · 匯入雙人共用金庫' : ''}</div>
        <div style="color:var(--brass);margin-top:4px;">${nextInfo}</div>
      </div>
    </div>
    <div class="upgrade-actions">
      ${next ? `<button id="btn-panel-up-bed" class="btn btn-primary" type="button" ${canUpgrade ? '' : 'disabled'}>升級我的床鋪</button>` : ''}
    </div>
  `;
  container.appendChild(box);

  const upBtn = box.querySelector('#btn-panel-up-bed');
  if (upBtn) {
    upBtn.addEventListener('click', () => {
      sendCmd({ type: 'upgradeBed' });
      closeTileModal();
    });
  }
}

function renderDoorPanel(container, me, room) {
  const cur = DOOR_LEVELS[room.doorLv];
  const next = room.doorBroken ? DOOR_LEVELS[1] : DOOR_LEVELS[room.doorLv + 1];
  const rebuildCd = room.doorRebuildCd || 0;
  const curSprite = room.doorBroken ? 'door_broken' : getDoorSpriteKey(room.doorLv);
  const nextSprite = next ? getDoorSpriteKey(room.doorBroken ? 1 : (room.doorLv + 1)) : null;
  const evolvePreview = (nextSprite && nextSprite !== curSprite)
    ? `<span class="evolve-arrow">→</span><img class="evolve-next" src="/assets/${nextSprite}.png?v=20261228-13" alt="" title="升級後新外觀" />`
    : '';

  const curHp = Math.ceil(room.doorHp);
  const maxHp = room.doorMaxHp;
  const pct = room.doorBroken ? 0 : Math.max(0, Math.min(100, (curHp / Math.max(1, maxHp)) * 100));

  let nextInfo = '已達最高等級';
  let canUpgrade = false;
  let upBtnLabel = '升級房門（滿血）';
  if (room.doorBroken) {
    if (rebuildCd > 0) {
      nextInfo = `房門已被摧毀，${Math.ceil(rebuildCd)} 秒後開放重建 1 級房門`;
      canUpgrade = false;
      upBtnLabel = `重建 1 級房門（${Math.ceil(rebuildCd)}s）`;
    } else {
      nextInfo = `可重建 ${DOOR_LEVELS[1].name}（Lv.1 · 血量 ${DOOR_LEVELS[1].hp}，免費）`;
      canUpgrade = true;
      upBtnLabel = '重建 1 級房門';
    }
  } else if (next) {
    const costParts = [];
    if (next.costGold > 0) costParts.push(`${next.costGold} 金`);
    if (next.costPower > 0) costParts.push(`${next.costPower} 電`);
    canUpgrade = me.gold >= next.costGold && me.power >= next.costPower;
    nextInfo = `升級至 ${next.name}（血量 ${next.hp}，瞬間滿血）：${costParts.join(' + ')}`;
  }

  const canRepair = !room.doorBroken && me.repairCd <= 0 && curHp < maxHp;
  const repTxt = me.repairCd > 0 ? `維修冷卻 ${Math.ceil(me.repairCd)}s` : '緊急維修（4秒回35%）';

  const box = document.createElement('div');
  box.className = 'upgrade-box';
  box.innerHTML = `
    <div class="upgrade-head">
      <div class="upgrade-sprites"><img src="/assets/${curSprite}.png?v=20261228-13" alt="" />${evolvePreview}</div>
      <div class="upgrade-meta">
        <strong>${room.doorBroken ? '破損門框' : `${cur.name} (Lv.${room.doorLv})`}</strong>
        <div>剩餘血量：${room.doorBroken ? '已摧毀' : `${curHp} / ${maxHp} (${Math.round(pct)}%)`}</div>
        <div class="door-hp-track" style="margin:5px 0 4px;">
          <div class="door-hp-fill ${pct < 35 ? 'danger' : (pct < 65 ? 'warn' : '')}" style="width:${pct.toFixed(1)}%;"></div>
        </div>
        <div style="color:var(--brass);">${nextInfo}</div>
      </div>
    </div>
    <div class="upgrade-actions">
      ${(room.doorBroken || next) ? `<button id="btn-panel-up-door" class="btn btn-primary" type="button" ${canUpgrade ? '' : 'disabled'}>${upBtnLabel}</button>` : ''}
      ${!room.doorBroken ? `<button id="btn-panel-repair-door" class="btn btn-secondary" type="button" ${canRepair ? '' : 'disabled'}>${repTxt}</button>` : ''}
    </div>
  `;
  container.appendChild(box);

  const upBtn = box.querySelector('#btn-panel-up-door');
  if (upBtn) {
    upBtn.addEventListener('click', () => {
      sendCmd({ type: 'upgradeDoor' });
      closeTileModal();
    });
  }
  const repBtn = box.querySelector('#btn-panel-repair-door');
  if (repBtn) {
    repBtn.addEventListener('click', () => {
      sound.playRepair();
      sendCmd({ type: 'repairDoor' });
      closeTileModal();
    });
  }
}

function formatGadgetCost(g) {
  const parts = [];
  if (g.costGold > 0) parts.push(`${g.costGold} 金`);
  if (g.costPower > 0) parts.push(`${g.costPower} 電`);
  return parts.join(' + ') || '免費';
}

function renderBuildList(container, tx, ty, me, room, tabsEl) {
  const repairCount = room.buildings.filter(b => b.type === 'repair').length;
  const categories = [
    {
      id: 'basic',
      label: '基礎設施',
      items: [
        {
          type: 'turret', name: '防禦炮台', img: '/assets/turret.png?v=20261228-13',
          cost: `${TURRET_LEVELS[1].costGold} 金`,
          desc: `自動鎖定射擊（傷害 ${TURRET_LEVELS[1].dmg}，Lv.4 解鎖分支）`,
          can: me.gold >= TURRET_LEVELS[1].costGold,
          btnLabel: me.gold >= TURRET_LEVELS[1].costGold ? '建造' : '不足',
        },
        {
          type: 'console', name: '遊戲機', img: '/assets/console.png?v=20261228-13',
          cost: `${CONSOLE_LEVELS[1].costGold} 金`,
          desc: room.bedLv < 4 ? '需床鋪 Lv.4 解鎖' : '持續產出電力（5 階進化）',
          can: room.bedLv >= 4 && me.gold >= CONSOLE_LEVELS[1].costGold,
          btnLabel: room.bedLv < 4 ? '未解鎖' : (me.gold >= CONSOLE_LEVELS[1].costGold ? '建造' : '不足'),
        },
        {
          type: 'repair', name: `維修台 (${repairCount}/4)`, img: '/assets/repair.png?v=20261228-13',
          cost: `${REPAIR_LEVELS[1].costPower} 電`,
          desc: '每秒自動修復房門 1.6%（最高 2.8%）',
          can: repairCount < 4 && me.power >= REPAIR_LEVELS[1].costPower,
          btnLabel: repairCount >= 4 ? '已滿' : (me.power >= REPAIR_LEVELS[1].costPower ? '建造' : '不足'),
        },
        {
          type: 'mine', name: '銅礦機', img: '/assets/mine.png?v=20261228-13',
          cost: `${MINE_LEVELS[1].costPower} 電`,
          desc: '每秒產 +12 金，可升鑽石礦機',
          can: me.power >= MINE_LEVELS[1].costPower,
          btnLabel: me.power >= MINE_LEVELS[1].costPower ? '建造' : '不足',
        },
      ],
    },
    {
      id: 'hightech',
      label: '高科技',
      items: Object.values(GADGET_DEFS).filter(g => g.category === 'hightech').map(g => {
        const built = room.buildings.some(b => b.type === g.id);
        const can = !built && me.gold >= (g.costGold || 0) && me.power >= (g.costPower || 0);
        return {
          type: g.id, name: g.name, img: `/assets/${g.sprite}.png?v=20261228-13`,
          cost: formatGadgetCost(g),
          desc: g.desc,
          can,
          btnLabel: built ? '已建' : (can ? '建造' : '不足'),
        };
      }),
    },
    {
      id: 'blacktech',
      label: '黑科技',
      items: Object.values(GADGET_DEFS).filter(g => g.category === 'blacktech').map(g => {
        const built = room.buildings.some(b => b.type === g.id);
        const can = !built && me.gold >= (g.costGold || 0) && me.power >= (g.costPower || 0);
        return {
          type: g.id, name: g.name, img: `/assets/${g.sprite}.png?v=20261228-13`,
          cost: formatGadgetCost(g),
          desc: g.desc,
          can,
          btnLabel: built ? '已建' : (can ? '建造' : '不足'),
        };
      }),
    },
    {
      id: 'workshop',
      label: '蜜獾工坊',
      items: Object.values(GADGET_DEFS).filter(g => g.category === 'workshop').map(g => {
        const built = room.buildings.some(b => b.type === g.id);
        const can = !built && me.gold >= (g.costGold || 0) && me.power >= (g.costPower || 0);
        return {
          type: g.id, name: g.name, img: `/assets/${g.sprite}.png?v=20261228-13`,
          cost: formatGadgetCost(g),
          desc: g.desc,
          can,
          btnLabel: built ? '已建' : (can ? '建造' : '不足'),
        };
      }),
    },
  ];

  if (!categories.some(c => c.id === activeBuildTab)) {
    activeBuildTab = 'basic';
  }

  // Render Top Horizontal Category Menu Bar
  if (tabsEl) {
    tabsEl.innerHTML = '';
    for (const cat of categories) {
      const canCount = cat.items.filter(it => it.can).length;
      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.role = 'tab';
      tabBtn.className = 'build-tab-btn' + (cat.id === activeBuildTab ? ' active' : '');
      tabBtn.innerHTML = `<span>${cat.label}</span>${canCount > 0 ? `<em class="tab-dot">${canCount}</em>` : ''}`;
      tabBtn.addEventListener('click', () => {
        if (activeBuildTab === cat.id) return;
        sound.playUiClick();
        activeBuildTab = cat.id;
        lastTileModalSig = '';
        openBuildModal(tx, ty, true, lastState);
      });
      tabsEl.appendChild(tabBtn);
    }
  }

  const activeCat = categories.find(c => c.id === activeBuildTab) || categories[0];
  const grid = document.createElement('div');
  grid.className = 'build-cards-grid';
  for (const it of activeCat.items) {
    const card = document.createElement('div');
    card.className = 'build-item build-card-tile' + (it.can ? ' can-build' : ' is-disabled');
    card.innerHTML = `
      <div class="build-card-top">
        <div class="build-thumb"><img src="${it.img}" alt="" /></div>
        <div class="build-card-meta">
          <div class="build-title">${it.name}</div>
          <div class="build-cost">${it.cost}</div>
        </div>
      </div>
      <div class="build-desc">${it.desc}</div>
      <button type="button" class="btn btn-build-act" ${it.can ? '' : 'disabled'}>${it.btnLabel}</button>
    `;
    const actBtn = card.querySelector('.btn-build-act');
    actBtn.addEventListener('click', () => {
      if (!it.can) return;
      sendCmd({ type: 'build', tx, ty, bType: it.type });
      closeTileModal();
    });
    grid.appendChild(card);
  }
  container.appendChild(grid);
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
    const st = getTurretEffectiveStats(b.lv, b.branch);
    const brTag = b.branch && TURRET_BRANCHES[b.branch] ? ` [${TURRET_BRANCHES[b.branch].short}]` : '';
    title = `${st.name} (Lv.${b.lv})${brTag}`;
    const extras = [];
    if (st.shots > 1) extras.push(`並發 ${st.shots} 彈`);
    if (st.splashRadius > 0) extras.push(`濺射 ${st.splashRadius} 格`);
    const rateTxt = `攻速 ${(1 / st.rate).toFixed(1)}/s`;
    statDesc = `傷害 ${st.dmg} · 射程 ${st.range} 格 · ${rateTxt}${extras.length ? ' · ' + extras.join(' · ') : ''}`;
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

  const curSprite = getBuildingSpriteKey(b.type, b.lv, b.branch);
  const nextSprite = next ? getBuildingSpriteKey(b.type, b.lv + 1, b.branch) : null;
  const evolvePreview = (nextSprite && nextSprite !== curSprite)
    ? `<span class="evolve-arrow">→</span><img class="evolve-next" src="/assets/${nextSprite}.png?v=20261228-13" alt="" title="升級後新外觀" />`
    : '';

  const canRollMystery = b.type === 'mystery_box' && room.mysteryCd <= 0 && me.gold >= MYSTERY_BOX_COST;
  const mysteryBtnHtml = b.type === 'mystery_box'
    ? `<button id="btn-tile-mystery" class="btn btn-primary" type="button" ${canRollMystery ? '' : 'disabled'}>${room.mysteryCd > 0 ? `冷卻 ${Math.ceil(room.mysteryCd)}s` : `開啟魔盒（${MYSTERY_BOX_COST} 金）`}</button>`
    : '';

  box.innerHTML = `
    <div class="upgrade-head">
      <div class="upgrade-sprites"><img src="/assets/${curSprite}.png?v=20261228-13" alt="" />${evolvePreview}</div>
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

  // Turret 4-branch specialization UI (unlocked at Lv.4+ when not yet branched)
  if (b.type === 'turret' && !b.branch) {
    const sec = document.createElement('div');
    sec.className = 'branch-section';
    if (b.lv < TURRET_BRANCH_UNLOCK_LV) {
      sec.innerHTML = `<div class="branch-title">專精分支（升至 Lv.${TURRET_BRANCH_UNLOCK_LV} 解鎖：全自動 / 千里狙擊 / 大口徑 / 並發）</div>`;
    } else {
      sec.innerHTML = `<div class="branch-title">選擇炮台專精分支（四選一，保留等級並可持續升級至 Lv.14）</div><div class="branch-grid"></div>`;
      const grid = sec.querySelector('.branch-grid');
      for (const br of Object.values(TURRET_BRANCHES)) {
        const canAfford = me.gold >= (br.costGold || 0) && me.power >= (br.costPower || 0);
        const card = document.createElement('div');
        card.className = 'branch-card';
        card.innerHTML = `
          <div class="branch-card-head">
            <img src="/assets/${br.sprite}.png?v=20261228-13" alt="" />
            <strong>${br.name}</strong>
          </div>
          <div class="branch-card-desc">${br.desc}</div>
          <button class="btn btn-primary" type="button" ${canAfford ? '' : 'disabled'}>專精（${br.costGold} 金）</button>
        `;
        card.querySelector('button').addEventListener('click', () => {
          sendCmd({ type: 'setTurretBranch', tx: b.tx, ty: b.ty, branch: br.id });
          closeTileModal();
        });
        grid.appendChild(card);
      }
    }
    box.appendChild(sec);
  }
}

function renderDeadBuildingPanel(container, b, room) {
  let name = b.type;
  let refundGold = 0;
  let refundPower = 0;
  if (b.type === 'turret') {
    const st = getTurretEffectiveStats(b.lv, b.branch);
    name = `${st.name} (Lv.${b.lv})`;
    refundGold = Math.floor(TURRET_LEVELS[b.lv].costGold * 0.5);
    refundPower = Math.floor(TURRET_LEVELS[b.lv].costPower * 0.5);
  } else if (b.type === 'console') {
    name = `${CONSOLE_LEVELS[b.lv].name} (Lv.${b.lv})`;
    refundGold = Math.floor(CONSOLE_LEVELS[b.lv].costGold * 0.5);
  } else if (b.type === 'mine') {
    name = `${MINE_LEVELS[b.lv].name} (Lv.${b.lv})`;
    refundPower = Math.floor(MINE_LEVELS[b.lv].costPower * 0.5);
  } else if (b.type === 'repair') {
    name = `${REPAIR_LEVELS[b.lv].name} (Lv.${b.lv})`;
    refundPower = Math.floor(REPAIR_LEVELS[b.lv].costPower * 0.5);
  } else if (GADGET_DEFS[b.type]) {
    name = GADGET_DEFS[b.type].name;
    refundGold = Math.floor(GADGET_DEFS[b.type].costGold * 0.5);
    refundPower = Math.floor(GADGET_DEFS[b.type].costPower * 0.5);
  }

  const parts = [];
  if (refundGold > 0) parts.push(`+${refundGold} 金`);
  if (refundPower > 0) parts.push(`+${refundPower} 電`);
  const gainTxt = parts.length ? parts.join(' ') : '+0 金';
  const curSprite = getBuildingSpriteKey(b.type, b.lv, b.branch);

  const box = document.createElement('div');
  box.className = 'upgrade-box';
  box.innerHTML = `
    <div class="upgrade-head">
      <div class="upgrade-sprites"><img src="/assets/${curSprite}.png?v=20261228-13" alt="" /></div>
      <div class="upgrade-meta">
        <strong>${name}</strong>
        <div>此房間原主人已陣亡，你可以手動變賣該設施回收資源。</div>
        <div style="color:var(--brass);margin-top:4px;">出售收益：${gainTxt}</div>
      </div>
    </div>
    <div class="upgrade-actions">
      <button id="btn-dead-sell" class="btn btn-primary" type="button">出售設施（${gainTxt}）</button>
    </div>
  `;
  container.appendChild(box);

  box.querySelector('#btn-dead-sell').addEventListener('click', () => {
    sendCmd({ type: 'sellDeadBuilding', roomId: room.id, tx: b.tx, ty: b.ty });
    closeTileModal();
  });
}

// ---- Result Overlay ----
function showResultOverlay(state) {
  resetJoystick();
  sound.setAmbience(false);
  const iWon = (myRole === 'hunter' && state.winner === 'hunter') ||
               (myRole === 'sleeper' && state.winner === 'sleepers');
  sound.playVictory(iWon);
  $('result-tag').textContent = state.winner === 'hunter' ? '獵夢者陣營勝出' : '躺平者陣營勝出';
  $('result-title').textContent = iWon ? '勝利' : '落敗';
  $('result-title').style.color = iWon ? '#d4af64' : '#d85b5b';
  $('result-reason').textContent = state.winReason;

  const alive = state.sleepers.filter(s => s.alive).length;
  const hList = (state.hunters && state.hunters.length > 0) ? state.hunters : [state.hunter];
  const lvLabel = hList.length > 1
    ? hList.map(x => `Lv.${x.lv}`).join(' / ')
    : `Lv.${state.hunter.lv}`;
  const totalKills = hList.reduce((acc, x) => acc + (x.kills || 0), 0);
  $('result-stats').innerHTML = `
    <div><span>對局時長</span><strong>${formatTime(state.elapsed)}</strong></div>
    <div><span>獵夢者等級</span><strong>${lvLabel}</strong></div>
    <div><span>存活躺平者</span><strong>${alive} / 6</strong></div>
    <div><span>獵夢者擊殺</span><strong>${totalKills} 人</strong></div>
  `;
  const ov = $('overlay-result');
  ov.classList.remove('hidden');
  requestAnimationFrame(() => ov.classList.add('is-open'));
}

$('btn-result-lobby').addEventListener('click', () => {
  sound.playUiClick();
  enterLobby();
});
$('btn-result-again').addEventListener('click', () => {
  sound.playUiClick();
  const modeCfg = GAME_MODES[selectedGameMode];
  if (activeMode === 'training') {
    const effRole = modeCfg.allowHunterRole === false ? 'sleeper' : trainingRole;
    startTrainingMatch(effRole, trainingDiff, selectedGameMode);
  } else {
    stopActiveGame();
    enterMatchPool(selectedGameMode);
  }
});

// ---- HUD Circular Action Buttons ----
$('act-repair-door').addEventListener('click', () => {
  sound.playRepair();
  sendCmd({ type: 'repairDoor' });
});
$('act-skill-frenzy').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'frenzy' }));
$('act-skill-shock').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'shock' }));
$('act-skill-shadow').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'shadow_step' }));
$('act-skill-siphon').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'blood_siphon' }));
$('act-skill-clone').addEventListener('click', () => sendCmd({ type: 'hunterSkill', skill: 'clone' }));

$('btn-zoom-in').addEventListener('click', () => {
  sound.playUiClick();
  renderer.cam.zoom = Math.min(1.65, renderer.cam.zoom * 1.15);
});
$('btn-zoom-out').addEventListener('click', () => {
  sound.playUiClick();
  renderer.cam.zoom = Math.max(0.55, renderer.cam.zoom * 0.87);
});
$('btn-mute').addEventListener('click', () => {
  const muted = sound.toggleMute();
  $('btn-mute').textContent = muted ? '音效: 關' : '音效: 開';
});
$('btn-center-cam').addEventListener('click', () => {
  sound.playUiClick();
  centerCameraOnMe();
});
$('btn-leave-game').addEventListener('click', () => {
  sound.playUiClick();
  enterLobby();
});

// ---- Keyboard & Canvas Pointer Events ----
window.addEventListener('keydown', (e) => {
  if (!activeMode) return;
  if (['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) {
    keys.add(e.code);
  } else if (e.code === 'Space') {
    if (myRole === 'sleeper') {
      e.preventDefault();
      sound.playRepair();
      sendCmd({ type: 'repairDoor' });
    }
  } else if (e.code === 'KeyQ' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'frenzy' });
  } else if (e.code === 'KeyE' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'shock' });
  } else if (e.code === 'KeyR' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'shadow_step' });
  } else if (e.code === 'KeyF' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'blood_siphon' });
  } else if (e.code === 'KeyG' && myRole === 'hunter') {
    sendCmd({ type: 'hunterSkill', skill: 'clone' });
  } else if (e.code === 'Escape') {
    closeTileModal();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

const canvas = $('game-canvas');
canvas.addEventListener('pointerdown', (e) => {
  if (!activeMode || e.pointerId === joyPointerId) return;
  if (dragPointerId !== null) return;
  const rect = canvas.getBoundingClientRect();
  const lx = e.clientX - rect.left;
  const ly = e.clientY - rect.top;

  // Interactive Minimap: click or drag to jump/pan camera immediately
  if (renderer.isPointInMinimap(lx, ly)) {
    e.preventDefault();
    isMinimapDragging = true;
    renderer.minimapDragging = true;
    dragPointerId = e.pointerId;
    renderer.cam.lockedToPlayer = false;
    const w = renderer.minimapToWorld(lx, ly);
    renderer.centerOn(w.x, w.y);
    return;
  }

  isDragging = true;
  dragPointerId = e.pointerId;
  dragMoved = false;
  dragStart = { x: e.clientX, y: e.clientY, camX: renderer.cam.x, camY: renderer.cam.y };
});

window.addEventListener('pointermove', (e) => {
  if (e.pointerId !== dragPointerId || !activeMode) return;
  if (isMinimapDragging) {
    const rect = canvas.getBoundingClientRect();
    const w = renderer.minimapToWorld(e.clientX - rect.left, e.clientY - rect.top);
    renderer.cam.lockedToPlayer = false;
    renderer.centerOn(w.x, w.y);
    return;
  }
  if (!isDragging) return;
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
  if (e.pointerId !== dragPointerId) return;
  if (isMinimapDragging) {
    isMinimapDragging = false;
    renderer.minimapDragging = false;
    dragPointerId = null;
    return;
  }
  if (!isDragging) return;
  isDragging = false;
  dragPointerId = null;
  if (!activeMode || dragMoved || !lastState) return;

  const rect = canvas.getBoundingClientRect();
  if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;

  const world = renderer.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
  const tx = Math.floor(world.x / TILE_SIZE);
  const ty = Math.floor(world.y / TILE_SIZE);

  if (myRole === 'sleeper') {
    const me = lastState.sleepers.find(s => s.id === playerId);
    if (me && me.alive) {
      const opened = openBuildModal(tx, ty);
      if (!opened && me.state === 'walking') {
        sendCmd({ type: 'moveTo', x: world.x, y: world.y });
        renderer.cam.lockedToPlayer = true;
      }
    } else if (me && !me.alive) {
      const myMinion = lastState.minions && lastState.minions.find(m => m.sleeperId === playerId);
      if (myMinion) {
        sendCmd({ type: 'moveTo', x: world.x, y: world.y });
        renderer.cam.lockedToPlayer = true;
      }
    }
  }
});

window.addEventListener('pointercancel', (e) => {
  if (e.pointerId === dragPointerId) {
    isDragging = false;
    isMinimapDragging = false;
    renderer.minimapDragging = false;
    dragPointerId = null;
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


// Global hotkeys 1/2/3 for Mode Action Bar buttons
window.addEventListener('keydown', (e) => {
  if (!activeMode || e.repeat) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === '1' || e.key === '2' || e.key === '3') {
    const bar = $('hud-mode-bar');
    if (!bar || bar.classList.contains('hidden')) return;
    const btns = Array.from(bar.querySelectorAll('button.mode-act-btn'));
    const idx = Number(e.key) - 1;
    if (btns[idx] && !btns[idx].disabled) {
      btns[idx].click();
    }
  }
});
