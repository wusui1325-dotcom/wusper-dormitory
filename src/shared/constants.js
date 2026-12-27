// Shared constants, map definition, building tables, sprite tier resolvers, and hunter progression
// Zero external dependencies; runs identically in Browser and Cloudflare Durable Objects.

export const TILE_SIZE = 56;
export const MAP_COLS = 38;
export const MAP_ROWS = 28;
export const WORLD_W = MAP_COLS * TILE_SIZE;
export const WORLD_H = MAP_ROWS * TILE_SIZE;

export const PREP_SECONDS = 30;
export const SLEEPER_COUNT = 6;

// Tile types
export const T_VOID = 0;
export const T_HALL = 1;
export const T_WALL = 2;
export const T_ROOM = 3;
export const T_DOOR = 4;
export const T_BED = 5;
export const T_HEAL = 6;

// 10 hand-crafted asymmetric dormitory rooms across staggered modern wings
// Non-symmetric footprints, varied orientations, natural corridors & crossfire corners
export const ROOM_DEFS = [
  // Northwest L-wing
  { id: 0, name: 'A1 轉角套房', x: 2,  y: 2,  w: 6, h: 4, door: [8, 4],   bed: [3, 2],  facing: 'E' },
  // North staggered nook
  { id: 1, name: 'A2 單人雅房', x: 11, y: 3,  w: 4, h: 4, door: [12, 7],  bed: [14, 3], facing: 'S' },
  // Northeast long suite
  { id: 2, name: 'A3 景觀長房', x: 19, y: 2,  w: 7, h: 4, door: [21, 6],  bed: [25, 2], facing: 'S' },
  // Far-east upper vertical suite
  { id: 3, name: 'B1 東北角房', x: 30, y: 3,  w: 5, h: 5, door: [29, 6],  bed: [34, 4], facing: 'W' },
  // West-mid staggered room
  { id: 4, name: 'B2 西翼窄房', x: 2,  y: 9,  w: 4, h: 5, door: [6, 11],  bed: [2, 12], facing: 'E' },
  // Central-east offset island dorm
  { id: 5, name: 'C1 中庭島房', x: 23, y: 11, w: 5, h: 4, door: [22, 13], bed: [27, 11], facing: 'W' },
  // Far-east lower side dorm
  { id: 6, name: 'C2 東側邊間', x: 32, y: 12, w: 4, h: 5, door: [31, 14], bed: [35, 16], facing: 'W' },
  // Southwest corner large dorm
  { id: 7, name: 'D1 西南大寢', x: 3,  y: 18, w: 5, h: 5, door: [6, 17],  bed: [3, 22], facing: 'N' },
  // South-central staggered room
  { id: 8, name: 'D2 南翼中房', x: 12, y: 21, w: 6, h: 4, door: [14, 20], bed: [17, 24], facing: 'N' },
  // Southeast asymmetric suite
  { id: 9, name: 'D3 東南套房', x: 24, y: 20, w: 6, h: 5, door: [24, 19], bed: [29, 24], facing: 'N' },
];

// Hand-crafted architectural pillars & stairwell/elevator partitions in corridors
export const MAP_PILLARS = [
  // Elevator core partition north-center
  [17, 8], [18, 8], [17, 9],
  // West lounge divider column
  [9, 14], [9, 15],
  // South-east stairwell pillar
  [20, 16], [21, 16], [21, 17],
  // Far southeast utility alcove wall
  [33, 21], [34, 21], [34, 22],
  // North-west corridor column
  [9, 9],
];

// 4 asymmetric edge spawn & healing zones (stairwells / fire exits)
export const HUNTER_SPAWNS = [
  { id: 0, name: '北梯禁區',   tx: 16, ty: 1 },
  { id: 1, name: '東側消防口', tx: 35, ty: 9 },
  { id: 2, name: '西側逃生門', tx: 1,  ty: 15 },
  { id: 3, name: '南門大廳口', tx: 20, ty: 26 },
];

// 6 sleeper spawn points in the irregular Central-West Atrium Lobby
export const SLEEPER_SPAWNS = [
  { tx: 11, ty: 11 },
  { tx: 13, ty: 11 },
  { tx: 15, ty: 12 },
  { tx: 11, ty: 14 },
  { tx: 13, ty: 14 },
  { tx: 15, ty: 14 },
];

// Hand-placed hallway equipment drop locations across junctions & alcoves
export const DROP_SPAWN_TILES = [
  { tx: 10, ty: 8 },  { tx: 16, ty: 6 },  { tx: 27, ty: 8 },
  { tx: 8,  ty: 12 }, { tx: 19, ty: 13 }, { tx: 30, ty: 10 },
  { tx: 10, ty: 18 }, { tx: 19, ty: 19 }, { tx: 29, ty: 17 },
  { tx: 32, ty: 24 },
];

export const AI_NAMES = [
  '陳志明', '林雅婷', '張家豪', '吳佩珊', '黃俊傑', '周子涵',
  '李承翰', '王思穎', '劉宇軒', '鄭怡君'
];

// Bed upgrade levels (1-indexed: level 1..11) — 6 distinct visual models
export const BED_LEVELS = [
  null,
  { lv: 1,  name: '破舊鐵床',     gps: 1,    costGold: 0,     costPower: 0,   reqDoor: 1,  sprite: 'bed' },
  { lv: 2,  name: '木板床',       gps: 2,    costGold: 25,    costPower: 0,   reqDoor: 1,  sprite: 'bed' },
  { lv: 3,  name: '單人鐵架床',   gps: 4,    costGold: 50,    costPower: 0,   reqDoor: 2,  sprite: 'bed_2' },
  { lv: 4,  name: '雙層宿舍床',   gps: 9,    costGold: 100,   costPower: 0,   reqDoor: 3,  sprite: 'bed_2' },
  { lv: 5,  name: '加厚彈簧床',   gps: 18,   costGold: 200,   costPower: 0,   reqDoor: 4,  sprite: 'bed_3' },
  { lv: 6,  name: '胡桃木床',     gps: 36,   costGold: 400,   costPower: 0,   reqDoor: 5,  sprite: 'bed_3' },
  { lv: 7,  name: '記憶棉軟床',   gps: 72,   costGold: 800,   costPower: 16,  reqDoor: 6,  sprite: 'bed_4' },
  { lv: 8,  name: '紅木雕花床',   gps: 144,  costGold: 1600,  costPower: 32,  reqDoor: 7,  sprite: 'bed_4' },
  { lv: 9,  name: '黃銅帷帳床',   gps: 288,  costGold: 3200,  costPower: 64,  reqDoor: 8,  sprite: 'bed_5' },
  { lv: 10, name: '黑曜石安眠床', gps: 576,  costGold: 6400,  costPower: 128, reqDoor: 9,  sprite: 'bed_5' },
  { lv: 11, name: '秘銀聖眠床',   gps: 1152, costGold: 12800, costPower: 256, reqDoor: 10, sprite: 'bed_6' },
];

// Door upgrade levels (1-indexed: level 1..11) — 5 distinct visual models
export const DOOR_LEVELS = [
  null,
  { lv: 1,  name: '老舊木門',   hp: 200,    costGold: 0,    costPower: 0,   sprite: 'door_1' },
  { lv: 2,  name: '鐵皮門 I',   hp: 420,    costGold: 16,   costPower: 0,   sprite: 'door_2' },
  { lv: 3,  name: '鐵皮門 II',  hp: 840,    costGold: 36,   costPower: 0,   sprite: 'door_2' },
  { lv: 4,  name: '鐵門 III',   hp: 1680,   costGold: 72,   costPower: 0,   sprite: 'door_3' },
  { lv: 5,  name: '加固鐵門',   hp: 3300,   costGold: 144,  costPower: 0,   sprite: 'door_3' },
  { lv: 6,  name: '鋼門 I',     hp: 6200,   costGold: 288,  costPower: 8,   sprite: 'door_4' },
  { lv: 7,  name: '鋼門 II',    hp: 12000,  costGold: 576,  costPower: 16,  sprite: 'door_4' },
  { lv: 8,  name: '鋼門 III',   hp: 23500,  costGold: 1152, costPower: 32,  sprite: 'door_4' },
  { lv: 9,  name: '重裝鋼門',   hp: 46000,  costGold: 2304, costPower: 64,  sprite: 'door_4' },
  { lv: 10, name: '振金門 I',   hp: 90000,  costGold: 4608, costPower: 128, sprite: 'door_5' },
  { lv: 11, name: '振金門 II',  hp: 175000, costGold: 9216, costPower: 256, sprite: 'door_5' },
];

// Turret upgrade levels (1-indexed: level 1..14) + 4 specialized branches unlocked at Lv.4+
export const TURRET_LEVELS = [
  null,
  { lv: 1,  name: '簡易機槍台', dmg: 7,     range: 4.8, rate: 0.90, costGold: 8,     costPower: 0,    sprite: 'turret' },
  { lv: 2,  name: '雙管土炮',   dmg: 14,    range: 5.1, rate: 0.88, costGold: 16,    costPower: 0,    sprite: 'turret' },
  { lv: 3,  name: '鑄鐵火炮',   dmg: 28,    range: 5.4, rate: 0.85, costGold: 32,    costPower: 0,    sprite: 'turret_2' },
  { lv: 4,  name: '重型機炮',   dmg: 56,    range: 5.7, rate: 0.82, costGold: 64,    costPower: 0,    sprite: 'turret_2' },
  { lv: 5,  name: '黃銅連發炮', dmg: 112,   range: 6.0, rate: 0.80, costGold: 128,   costPower: 8,    sprite: 'turret_3' },
  { lv: 6,  name: '穿甲炮台',   dmg: 224,   range: 6.3, rate: 0.78, costGold: 256,   costPower: 16,   sprite: 'turret_3' },
  { lv: 7,  name: '高爆火砲',   dmg: 448,   range: 6.7, rate: 0.76, costGold: 512,   costPower: 32,   sprite: 'turret_4' },
  { lv: 8,  name: '重鋼攻城炮', dmg: 896,   range: 7.1, rate: 0.74, costGold: 1024,  costPower: 64,   sprite: 'turret_4' },
  { lv: 9,  name: '烈焰雙管炮', dmg: 1792,  range: 7.5, rate: 0.72, costGold: 2048,  costPower: 128,  sprite: 'turret_5' },
  { lv: 10, name: '鎮魂重砲',   dmg: 3584,  range: 8.0, rate: 0.70, costGold: 4096,  costPower: 256,  sprite: 'turret_5' },
  { lv: 11, name: '磁軌重砲',   dmg: 7168,  range: 8.4, rate: 0.68, costGold: 8192,  costPower: 512,  sprite: 'turret_5' },
  { lv: 12, name: '電漿巨砲',   dmg: 14336, range: 8.8, rate: 0.66, costGold: 16384, costPower: 1024, sprite: 'turret_5' },
  { lv: 13, name: '星隕火砲',   dmg: 28672, range: 9.2, rate: 0.64, costGold: 32768, costPower: 2048, sprite: 'turret_5' },
  { lv: 14, name: '末日裁決砲', dmg: 57344, range: 9.6, rate: 0.62, costGold: 65536, costPower: 4096, sprite: 'turret_5' },
];

export const TURRET_BRANCH_UNLOCK_LV = 4;

export const TURRET_BRANCHES = {
  auto: {
    id: 'auto',
    name: '全自動機砲',
    short: '全自動',
    desc: '極致射速（攻速 ×2.35），持續連發火力壓制',
    sprite: 'turret_auto',
    dmgMult: 0.52,
    rateMult: 0.42,
    rangeMult: 0.96,
    shots: 1,
    splashRadius: 0,
    projSpeed: 640,
    costGold: 64,
    costPower: 0,
  },
  sniper: {
    id: 'sniper',
    name: '千里狙擊砲',
    short: '千里狙擊',
    desc: '超遠射程（×1.85）與穿甲重擊（單發 ×2.35），極速彈道',
    sprite: 'turret_sniper',
    dmgMult: 2.35,
    rateMult: 1.85,
    rangeMult: 1.85,
    shots: 1,
    splashRadius: 0,
    projSpeed: 980,
    costGold: 64,
    costPower: 0,
  },
  cannon: {
    id: 'cannon',
    name: '大口徑重砲',
    short: '大口徑',
    desc: '重型高爆（傷害 ×2.15），命中附帶 1.9 格範圍濺射',
    sprite: 'turret_cannon',
    dmgMult: 2.15,
    rateMult: 1.65,
    rangeMult: 1.05,
    shots: 1,
    splashRadius: 1.9,
    projSpeed: 440,
    costGold: 64,
    costPower: 0,
  },
  multi: {
    id: 'multi',
    name: '並發多聯砲',
    short: '並發',
    desc: '一次齊射 3 發（Lv.10+ 齊射 4 發）追蹤彈，同時打擊多目標',
    sprite: 'turret_multi',
    dmgMult: 0.46,
    rateMult: 1.15,
    rangeMult: 1.08,
    shots: 3,
    splashRadius: 0,
    projSpeed: 560,
    costGold: 64,
    costPower: 0,
  },
};

export function getTurretEffectiveStats(lv, branch = null) {
  const base = TURRET_LEVELS[Math.max(1, Math.min(TURRET_LEVELS.length - 1, lv || 1))];
  const br = branch && TURRET_BRANCHES[branch] ? TURRET_BRANCHES[branch] : null;
  if (!br) {
    return {
      name: base.name,
      dmg: base.dmg,
      range: base.range,
      rate: base.rate,
      shots: 1,
      splashRadius: 0,
      projSpeed: 520,
      sprite: base.sprite,
    };
  }
  return {
    name: br.name,
    dmg: Math.max(1, Math.round(base.dmg * br.dmgMult)),
    range: Math.round(base.range * br.rangeMult * 10) / 10,
    rate: Math.max(0.18, Math.round(base.rate * br.rateMult * 100) / 100),
    shots: br.id === 'multi' && lv >= 10 ? 4 : br.shots,
    splashRadius: br.splashRadius,
    projSpeed: br.projSpeed,
    sprite: br.sprite,
  };
}

// Game Console levels (Lv.1..5) — every level has its own unique model
export const CONSOLE_LEVELS = [
  null,
  { lv: 1, name: '舊型電腦',   pps: 0.5, costGold: 200,  costPower: 0, reqBed: 4, sprite: 'console' },
  { lv: 2, name: 'CRT 遊戲機', pps: 2,   costGold: 400,  costPower: 0, reqBed: 5, sprite: 'console_2' },
  { lv: 3, name: '超頻主機',   pps: 4,   costGold: 800,  costPower: 0, reqBed: 6, sprite: 'console_3' },
  { lv: 4, name: '工業工作站', pps: 8,   costGold: 1600, costPower: 0, reqBed: 7, sprite: 'console_4' },
  { lv: 5, name: '高壓發電台', pps: 16,  costGold: 3200, costPower: 0, reqBed: 8, sprite: 'console_5' },
];

// Ore Mine levels (Lv.1..4) — every level has its own unique model
export const MINE_LEVELS = [
  null,
  { lv: 1, name: '銅礦機',   gps: 8,   costGold: 0, costPower: 128,  sprite: 'mine' },
  { lv: 2, name: '銀礦機',   gps: 32,  costGold: 0, costPower: 512,  sprite: 'mine_2' },
  { lv: 3, name: '金礦機',   gps: 128, costGold: 0, costPower: 2048, sprite: 'mine_3' },
  { lv: 4, name: '鑽石礦機', gps: 512, costGold: 0, costPower: 4096, sprite: 'mine_4' },
];

// Repair Bench levels (Lv.1..2) — every level has its own unique model
export const REPAIR_LEVELS = [
  null,
  { lv: 1, name: '維修台 I',  healPct: 0.02,  costGold: 0, costPower: 64,  sprite: 'repair' },
  { lv: 2, name: '維修台 II', healPct: 0.035, costGold: 0, costPower: 256, sprite: 'repair_2' },
];

// Special single-instance gadgets per room (High-Tech, Black-Tech, Honey Badger Workshop)
export const GADGET_DEFS = {
  // 高科技
  fridge: {
    id: 'fridge',
    category: 'hightech',
    name: '老舊冰箱',
    desc: '降低攻擊房門的獵夢者 20% 攻速',
    costGold: 0,
    costPower: 256,
    maxPerRoom: 1,
    sprite: 'fridge',
  },
  atm: {
    id: 'atm',
    category: 'hightech',
    name: '鐵製取款機',
    desc: '炮台每次攻擊額外竊取金幣',
    costGold: 0,
    costPower: 256,
    maxPerRoom: 1,
    sprite: 'atm',
  },
  talisman: {
    id: 'talisman',
    category: 'hightech',
    name: '符咒彈射器',
    desc: '獵夢者施放技能時有 30% 機率將其定身 3 秒',
    costGold: 0,
    costPower: 512,
    maxPerRoom: 1,
    sprite: 'talisman',
  },
  shield: {
    id: 'shield',
    category: 'hightech',
    name: '黃銅能量罩',
    desc: '房門血量低於 30% 時自動觸發 3 秒無敵（冷卻 25 秒）',
    costGold: 0,
    costPower: 512,
    maxPerRoom: 1,
    sprite: 'shield',
  },
  // 黑科技
  mystery_box: {
    id: 'mystery_box',
    category: 'blacktech',
    name: '神秘魔盒',
    desc: '點擊花費 20 金抽獎：16 種千奇百怪驚喜（免費建築、天降落雷、全場散財、冷凍洩漏、跳電補償等，冷卻 25 秒）',
    costGold: 32,
    costPower: 0,
    maxPerRoom: 1,
    sprite: 'mystery_box',
  },
  spikes: {
    id: 'spikes',
    category: 'blacktech',
    name: '門前倒刺',
    desc: '獵夢者攻擊房門時，每次反傷其 1% 最大生命值',
    costGold: 0,
    costPower: 128,
    maxPerRoom: 1,
    sprite: 'spikes',
  },
  trap: {
    id: 'trap',
    category: 'blacktech',
    name: '鐵網誘捕裝置',
    desc: '獵夢者血量低於 35% 時發射鐵網束縛 3.5 秒（冷卻 20 秒）',
    costGold: 0,
    costPower: 512,
    maxPerRoom: 1,
    sprite: 'trap',
  },
  guillotine: {
    id: 'guillotine',
    category: 'blacktech',
    name: '處決斷頭台',
    desc: '獵夢者血量低於 20% 靠近時斬殺 10% 最大生命值（冷卻 18 秒）',
    costGold: 0,
    costPower: 512,
    maxPerRoom: 1,
    sprite: 'guillotine',
  },
  // 蜜獾工坊
  watchtower: {
    id: 'watchtower',
    category: 'workshop',
    name: '瞭望台',
    desc: '提升房內所有炮台 +25% 攻擊射程，強化跨房協防',
    costGold: 0,
    costPower: 256,
    maxPerRoom: 1,
    sprite: 'watchtower',
  },
  accelerator: {
    id: 'accelerator',
    category: 'workshop',
    name: '機械加速器',
    desc: '原版工坊強化：提升房內所有炮台 +50% 射擊速度',
    costGold: 0,
    costPower: 384,
    maxPerRoom: 1,
    sprite: 'accelerator',
  },
  coil: {
    id: 'coil',
    category: 'workshop',
    name: '電磁線圈',
    desc: '獵夢者越靠近房門，全房炮台攻速越快（最高 +40%）且每秒脈衝電擊',
    costGold: 0,
    costPower: 512,
    maxPerRoom: 1,
    sprite: 'coil',
  },
};

// Hunter random hallway equipment drops (12 stackable tactical items)
export const HUNTER_DROP_DEFS = {
  axe: {
    id: 'axe',
    name: '破門戰斧',
    desc: '攻擊力 +10%',
    sprite: 'drop_axe',
  },
  amulet: {
    id: 'amulet',
    name: '嗜血吊墜',
    desc: '攻速 +10%',
    sprite: 'drop_amulet',
  },
  armor: {
    id: 'armor',
    name: '鑄鐵護甲',
    desc: '最大生命 +15% 並回血',
    sprite: 'drop_armor',
  },
  hourglass: {
    id: 'hourglass',
    name: '噬魂沙漏',
    desc: '經驗獲取 +12%（最高 +60%）',
    sprite: 'drop_hourglass',
  },
  book: {
    id: 'book',
    name: '經驗古書',
    desc: '立即獲得 +95 經驗',
    sprite: 'drop_book',
  },
  boots: {
    id: 'boots',
    name: '疾風鐵靴',
    desc: '永久移動速度 +8%',
    sprite: 'drop_boots',
  },
  vamp_fang: {
    id: 'vamp_fang',
    name: '吸血尖牙',
    desc: '攻門回復 1.5% 最大生命',
    sprite: 'drop_vamp',
  },
  iron_cloak: {
    id: 'iron_cloak',
    name: '暗影披風',
    desc: '受到傷害 -8%（最高 48%）',
    sprite: 'drop_cloak',
  },
  corrode_claw: {
    id: 'corrode_claw',
    name: '蝕鐵利爪',
    desc: '攻門附加房門 1.0% 最大血量破甲傷',
    sprite: 'drop_claw',
  },
  soul_lantern: {
    id: 'soul_lantern',
    name: '引魂提燈',
    desc: '倀鬼攻擊力與移速 +15%',
    sprite: 'drop_lantern',
  },
  blink_charm: {
    id: 'blink_charm',
    name: '疾影符印',
    desc: '主動技能冷卻 -10%（最高 40%）',
    sprite: 'drop_charm',
  },
  thunder_core: {
    id: 'thunder_core',
    name: '雷暴核心',
    desc: '每 4 下攻門觸發 1.8 倍重擊並抑制維修',
    sprite: 'drop_core',
  },
};

// Milestone passive skills auto-unlocked for Hunter & Minions at Lv.3 / 6 / 9 / 12
export const HUNTER_PASSIVES = [
  { lv: 3,  id: 'thick_hide',     name: '厚皮耐打', desc: '減傷 12%，脫戰 5 秒後每秒自動回血 1.5%' },
  { lv: 6,  id: 'armor_crush',    name: '破甲重擊', desc: '每第 3 下攻門造成 1.45 倍重擊' },
  { lv: 9,  id: 'dread_aura',     name: '恐懼威壓', desc: '壓制周圍炮台攻速 -20%，攻門附加 1.2% 門血破甲' },
  { lv: 12, id: 'nightmare_lord', name: '夢魘降臨', desc: '控制時間減半，全攻門附帶 2% 吸血與震盪' },
];

// Early game: thick HP, moderate-low ATK. Late game: powerful exponential scaling with NO level cap!
export const HUNTER_LEVELS = [
  null,
  { lv: 1,  maxHp: 750,     atk: 9,     xpNext: 90,   speed: 152 },
  { lv: 2,  maxHp: 1320,    atk: 16,    xpNext: 160,  speed: 156 },
  { lv: 3,  maxHp: 2300,    atk: 28,    xpNext: 260,  speed: 160 },
  { lv: 4,  maxHp: 4000,    atk: 54,    xpNext: 520,  speed: 164 },
  { lv: 5,  maxHp: 7100,    atk: 112,   xpNext: 740,  speed: 168 },
  { lv: 6,  maxHp: 12800,   atk: 225,   xpNext: 960,  speed: 172 },
  { lv: 7,  maxHp: 23400,   atk: 440,   xpNext: 1200, speed: 176 },
  { lv: 8,  maxHp: 42800,   atk: 860,   xpNext: 1450, speed: 180 },
  { lv: 9,  maxHp: 78500,   atk: 1660,  xpNext: 1720, speed: 184 },
  { lv: 10, maxHp: 145000,  atk: 3200,  xpNext: 2050, speed: 188 },
  { lv: 11, maxHp: 268000,  atk: 6200,  xpNext: 2450, speed: 192 },
  { lv: 12, maxHp: 495000,  atk: 12000, xpNext: 2900, speed: 196 },
  { lv: 13, maxHp: 915000,  atk: 23200, xpNext: 3450, speed: 200 },
];

export function getHunterLevelSpec(lv) {
  const n = Math.max(1, Math.floor(lv || 1));
  if (n < HUNTER_LEVELS.length) return HUNTER_LEVELS[n];
  const base = HUNTER_LEVELS[HUNTER_LEVELS.length - 1];
  const extra = n - (HUNTER_LEVELS.length - 1);
  return {
    lv: n,
    maxHp: Math.round(base.maxHp * Math.pow(1.78, extra)),
    atk: Math.round(base.atk * Math.pow(1.88, extra)),
    xpNext: Math.round(base.xpNext * Math.pow(1.24, extra)),
    speed: Math.min(226, base.speed + extra * 3),
  };
}

// Independent 倀鬼 Minion levels — thick early HP, moderate-low early ATK, NO level cap, slightly weaker than Hunter
export const MINION_LEVELS = [
  null,
  { lv: 1,  maxHp: 560,    atk: 6,     xpNext: 68,   speed: 143 },
  { lv: 2,  maxHp: 970,    atk: 11,    xpNext: 115,  speed: 147 },
  { lv: 3,  maxHp: 1700,   atk: 19,    xpNext: 175,  speed: 151 },
  { lv: 4,  maxHp: 2950,   atk: 36,    xpNext: 440,  speed: 155 },
  { lv: 5,  maxHp: 5300,   atk: 95,    xpNext: 600,  speed: 159 },
  { lv: 6,  maxHp: 9700,   atk: 205,   xpNext: 760,  speed: 163 },
  { lv: 7,  maxHp: 18000,  atk: 420,   xpNext: 920,  speed: 167 },
  { lv: 8,  maxHp: 33000,  atk: 850,   xpNext: 1060, speed: 171 },
  { lv: 9,  maxHp: 61000,  atk: 1720,  xpNext: 1220, speed: 175 },
  { lv: 10, maxHp: 114000, atk: 3400,  xpNext: 1420, speed: 179 },
  { lv: 11, maxHp: 212000, atk: 6700,  xpNext: 1680, speed: 183 },
  { lv: 12, maxHp: 395000, atk: 13300, xpNext: 2020, speed: 187 },
];

export function getMinionLevelSpec(lv) {
  const n = Math.max(1, Math.floor(lv || 1));
  if (n < MINION_LEVELS.length) return MINION_LEVELS[n];
  const base = MINION_LEVELS[MINION_LEVELS.length - 1];
  const extra = n - (MINION_LEVELS.length - 1);
  return {
    lv: n,
    maxHp: Math.round(base.maxHp * Math.pow(1.80, extra)),
    atk: Math.round(base.atk * Math.pow(1.90, extra)),
    xpNext: Math.round(base.xpNext * Math.pow(1.24, extra)),
    speed: Math.min(212, base.speed + extra * 2),
  };
}

export const MINION_XP_DOOR_HIT = 28;
export const MINION_XP_DOOR_BREAK = 90;

export const HUNTER_XP_DOOR_HIT = 15;
export const HUNTER_XP_KILL = 150;
export const HUNTER_XP_BUILDING_DESTROY = 18;
export const HUNTER_XP_RELIC_SMASH = 38;
export const HUNTER_DROP_INTERVAL = 18;
export const HUNTER_DROP_TTL = 28;
export const HUNTER_DROP_MAX = 6;

export const MYSTERY_BOX_COST = 20;
export const MYSTERY_BOX_CD = 25;

export const SKILL_REPAIR_CD = 18;
export const SKILL_FRENZY_CD = 19;
export const SKILL_FRENZY_DUR = 4.0;
export const SKILL_SHOCK_CD = 23;
export const SKILL_SHOCK_DUR = 3.0;
export const SKILL_SHADOW_CD = 24;
export const SKILL_SHADOW_DUR = 4.5;
export const SKILL_SIPHON_CD = 28;
export const SKILL_SIPHON_DUR = 5.0;
export const SKILL_CLONE_CD = 48;
export const SKILL_CLONE_DUR = 20.0;

export function getBedSpriteKey(lv) {
  return (BED_LEVELS[lv] && BED_LEVELS[lv].sprite) || 'bed';
}

export function getTurretCumulativeCost(lv, branch = null) {
  let gold = 0;
  let power = 0;
  const maxLv = Math.min(Math.max(1, Math.floor(lv || 1)), TURRET_LEVELS.length - 1);
  for (let i = 1; i <= maxLv; i++) {
    const spec = TURRET_LEVELS[i];
    if (!spec) continue;
    gold += spec.costGold || 0;
    power += spec.costPower || 0;
  }
  if (branch && TURRET_BRANCHES[branch]) {
    gold += TURRET_BRANCHES[branch].costGold || 0;
    power += TURRET_BRANCHES[branch].costPower || 0;
  }
  return { gold, power };
}

export function getDoorSpriteKey(lv) {
  return (DOOR_LEVELS[lv] && DOOR_LEVELS[lv].sprite) || 'door_1';
}

export function getBuildingSpriteKey(type, lv = 1, branch = null) {
  if (type === 'turret') {
    if (branch && TURRET_BRANCHES[branch]) return TURRET_BRANCHES[branch].sprite;
    return (TURRET_LEVELS[lv] && TURRET_LEVELS[lv].sprite) || 'turret';
  }
  if (type === 'console') return (CONSOLE_LEVELS[lv] && CONSOLE_LEVELS[lv].sprite) || 'console';
  if (type === 'mine') return (MINE_LEVELS[lv] && MINE_LEVELS[lv].sprite) || 'mine';
  if (type === 'repair') return (REPAIR_LEVELS[lv] && REPAIR_LEVELS[lv].sprite) || 'repair';
  if (type === 'grave') return 'grave';
  if (GADGET_DEFS[type]) return GADGET_DEFS[type].sprite;
  return type;
}

export function getHunterSpriteKey(lv) {
  if (lv >= 9) return 'hunter_3';
  if (lv >= 5) return 'hunter_2';
  return 'hunter';
}

export function getHunterTitle(lv) {
  if (lv >= 18) return '無盡夢魘';
  if (lv >= 13) return '深淵霸主';
  if (lv >= 9) return '夢魘領主';
  if (lv >= 5) return '宿舍厲鬼';
  return '陰影行者';
}

export function createMapGrid() {
  const grid = Array.from({ length: MAP_ROWS }, () => new Uint8Array(MAP_COLS));

  for (let y = 0; y < MAP_ROWS; y++) {
    for (let x = 0; x < MAP_COLS; x++) {
      if (y === 0 || y === MAP_ROWS - 1 || x === 0 || x === MAP_COLS - 1) {
        grid[y][x] = T_WALL;
      } else {
        grid[y][x] = T_HALL;
      }
    }
  }

  for (const r of ROOM_DEFS) {
    for (let y = r.y - 1; y <= r.y + r.h; y++) {
      for (let x = r.x - 1; x <= r.x + r.w; x++) {
        if (y === r.y - 1 || y === r.y + r.h || x === r.x - 1 || x === r.x + r.w) {
          grid[y][x] = T_WALL;
        } else {
          grid[y][x] = T_ROOM;
        }
      }
    }
    grid[r.door[1]][r.door[0]] = T_DOOR;
    grid[r.bed[1]][r.bed[0]] = T_BED;
  }

  for (const [px, py] of MAP_PILLARS) {
    if (px > 0 && px < MAP_COLS - 1 && py > 0 && py < MAP_ROWS - 1 && grid[py][px] === T_HALL) {
      grid[py][px] = T_WALL;
    }
  }

  for (const s of HUNTER_SPAWNS) {
    grid[s.ty][s.tx] = T_HEAL;
    if (s.tx + 1 < MAP_COLS - 1 && grid[s.ty][s.tx + 1] === T_HALL) {
      grid[s.ty][s.tx + 1] = T_HEAL;
    }
  }

  return grid;
}

export function getRoomAtTile(tx, ty) {
  for (const r of ROOM_DEFS) {
    if (tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h) return r;
    if (tx === r.door[0] && ty === r.door[1]) return r;
  }
  return null;
}

export function isDoorOutsideTile(room) {
  const [dx, dy] = room.door;
  if (room.facing === 'S') return { tx: dx, ty: dy + 1 };
  if (room.facing === 'N') return { tx: dx, ty: dy - 1 };
  if (room.facing === 'E') return { tx: dx + 1, ty: dy };
  return { tx: dx - 1, ty: dy };
}
