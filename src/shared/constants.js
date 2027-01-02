// Shared constants, map definition, building tables, sprite tier resolvers, and hunter progression
// Zero external dependencies; runs identically in Browser and Cloudflare Durable Objects.

export const TILE_SIZE = 56;
export const MAP_COLS = 56;
export const MAP_ROWS = 40;
export const WORLD_W = MAP_COLS * TILE_SIZE;
export const WORLD_H = MAP_ROWS * TILE_SIZE;

export const PREP_SECONDS = 30;
export const SLEEPER_COUNT = 6;

export const GAME_MODES = {
  classic: {
    id: 'classic',
    category: 'classic',
    name: '經典模式',
    enName: 'CLASSIC 6V1',
    badge: '6 躺平者對抗 1 獵夢者',
    maxPoolSlots: 7,
    minPoolPlayers: 2,
    sleeperCount: 6,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    allowHunterVote: true,
    hunterCount: 1,
    allowHunterRole: true,
    onlineAllSleepers: false,
    onlineAllHunters: false,
    art: '/assets/mode_classic.jpg',
    desc: '6 名躺平者各自進房發育防守，對抗 1 名獵夢者。線上匹配可投票指定或隨機抽出獵夢者。',
    tags: ['2–7 人匹配', '可投票選鬼', '12 間宿舍'],
  },
  duo: {
    id: 'duo',
    category: 'coop',
    name: '雙人合租',
    enName: 'DUO CO-OP',
    badge: '2 人同房 · 資源共用',
    maxPoolSlots: 2,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    roommateAiDiff: 'hard',
    allowHunterVote: false,
    allowHunterRole: false,
    onlineAllSleepers: true,
    onlineAllHunters: false,
    art: '/assets/mode_duo.jpg',
    desc: '開局直接進入 C1 雙人房，兩人共用金幣、電力與防線，床鋪各自升級產錢。單人訓練室友為進階 AI。',
    tags: ['2 人專場', '開局直接上床', '金幣建築共用'],
  },
  duo_hunter: {
    id: 'duo_hunter',
    category: 'classic',
    name: '雙人獵夢者',
    enName: 'DUO HUNTERS',
    badge: '2 名獵夢者聯手攻房',
    maxPoolSlots: 2,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 2,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    partnerHunterAiDiff: 'hard',
    allowHunterVote: false,
    allowHunterRole: true,
    onlineAllSleepers: false,
    onlineAllHunters: true,
    art: '/assets/mode_duo_hunter.jpg',
    desc: '2 名獵夢者從不同禁區同時進攻。線上匹配 2 位玩家聯手當鬼；單人訓練搭檔自動為進階 AI。',
    tags: ['2 人專場', '雙鬼異地夾擊', '2v6 對抗'],
  },
  traitor: {
    id: 'traitor',
    category: 'arena',
    name: '血月內鬼',
    enName: 'BLOOD MOON TRAITOR',
    badge: '隱藏內鬼 · 投票公審',
    maxPoolSlots: 7,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    allowHunterVote: false,
    allowHunterRole: true,
    onlineAllSleepers: true,
    onlineAllHunters: false,
    isTraitorMode: true,
    art: '/assets/mode_traitor.jpg',
    desc: '宿友中藏有 1 名內鬼，可暗中強化獵夢者、全場斷電並在 75 秒後變鬼；其餘宿友可投票揪出叛徒。',
    tags: ['2–7 人博弈', '飼鬼與斷電', '投票公審'],
  },
  chaos_royale: {
    id: 'chaos_royale',
    category: 'arena',
    name: '宿管大亂鬥',
    enName: 'CHAOS ROYALE',
    badge: '無隊友 · 最後存活勝出',
    maxPoolSlots: 7,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'hard',
    forceAiDiff: null,
    allowHunterVote: false,
    allowHunterRole: false,
    onlineAllSleepers: true,
    onlineAllHunters: false,
    isChaosRoyale: true,
    art: '/assets/mode_chaos.jpg',
    desc: '活到最後 1 人即獲勝。每 30 秒觸發全局隨機效果，可用「引鬼符」導向攻擊或「偷電賊」搶奪對手金幣。',
    tags: ['2–7 人混戰', '引鬼與偷金', '30 秒隨機異變'],
  },
  blitz_box: {
    id: 'blitz_box',
    category: 'party',
    name: '魔盒極速局',
    enName: 'MEGA BOX BLITZ',
    badge: '3 倍經濟 · 15 秒開戰',
    maxPoolSlots: 6,
    minPoolPlayers: 2,
    sleeperCount: 5,
    hunterCount: 1,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    allowHunterVote: true,
    allowHunterRole: true,
    onlineAllSleepers: false,
    onlineAllHunters: false,
    isBlitzBox: true,
    prepSeconds: 15,
    econMult: 3.0,
    mysteryBoxCost: 20,
    mysteryBoxCdMult: 0.5,
    art: '/assets/mode_blitz.jpg',
    desc: '15 秒開戰、3 倍經濟產出。上床免費送 1 座神秘魔盒且冷卻減半；獵夢者 Lv.3 起步並享雙倍經驗。',
    tags: ['15 秒開戰', '3 倍產出', '開局送魔盒'],
  },
  infection: {
    id: 'infection',
    category: 'arena',
    name: '屍潮感染',
    enName: 'ZOMBIE INFECTION',
    badge: '陣亡變鬼 · 撐滿 180 秒',
    maxPoolSlots: 6,
    minPoolPlayers: 2,
    sleeperCount: 5,
    hunterCount: 1,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    allowHunterVote: true,
    allowHunterRole: true,
    onlineAllSleepers: false,
    onlineAllHunters: false,
    isInfection: true,
    prepSeconds: 22,
    art: '/assets/mode_infection.jpg',
    desc: '1 名感染者對抗 5 名倖存者，被淘汰的宿友立刻變為感染者繼續圍攻。倖存者守滿 180 秒即獲勝。',
    tags: ['陣亡轉陣營', '聖光淨化技', '180 秒生存'],
  },
  bounty_boss: {
    id: 'bounty_boss',
    category: 'coop',
    name: '巨獸討伐戰',
    enName: 'TITAN RAID CO-OP',
    badge: '全員共鬥 · 4 倍血量首領',
    maxPoolSlots: 6,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'hard',
    forceAiDiff: null,
    allowHunterVote: false,
    allowHunterRole: false,
    onlineAllSleepers: true,
    onlineAllHunters: false,
    isTitanRaid: true,
    prepSeconds: 25,
    econMult: 1.5,
    art: '/assets/mode_boss.jpg',
    desc: '全員聯手擊殺 4 倍血量、三階段狂化的首領。可用「支援空投」補門血與「集火號角」提升全場炮台傷害。',
    tags: ['2–6 人共鬥', '三階段首領', '即時傷害榜'],
  },
  swap_curse: {
    id: 'swap_curse',
    category: 'party',
    name: '靈魂互換',
    enName: 'SOUL SWAP CHAOS',
    badge: '每 35 秒隨機換房',
    maxPoolSlots: 7,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    allowHunterVote: true,
    allowHunterRole: true,
    onlineAllSleepers: false,
    onlineAllHunters: false,
    isSwapCurse: true,
    prepSeconds: 25,
    art: '/assets/mode_swap.jpg',
    desc: '每 35 秒所有在床宿友隨機互換房間與防線，保留個人資金。可用「靈魂錨定」防換房或「強制換位」轉移危房。',
    tags: ['35 秒全員換房', '錨定保房', '強制換位'],
  },
  blood_eclipse: {
    id: 'blood_eclipse',
    category: 'coop',
    name: '永夜守衛戰',
    enName: 'BLOOD ECLIPSE WAVES',
    badge: '全員共鬥 · 5 波次攻防',
    maxPoolSlots: 6,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'hard',
    forceAiDiff: null,
    allowHunterVote: false,
    allowHunterRole: false,
    onlineAllSleepers: true,
    onlineAllHunters: false,
    isEclipseWaves: true,
    prepSeconds: 24,
    econMult: 1.4,
    art: '/assets/mode_eclipse.jpg',
    desc: '全員合作抵禦 5 波越來越強的獵夢者與倀鬼攻勢。每清完一波可獲得補給並短暫喘息，守完第 5 波獲勝。',
    tags: ['2–6 人共鬥', '5 波遞增攻勢', '空投與超載'],
  },
  gold_rush: {
    id: 'gold_rush',
    category: 'party',
    name: '黃金爭奪戰',
    enName: 'DORM GOLD RUSH',
    badge: '經濟競速 · 先達 15,000 勝出',
    maxPoolSlots: 7,
    minPoolPlayers: 2,
    sleeperCount: 6,
    hunterCount: 1,
    defaultAiDiff: 'normal',
    forceAiDiff: null,
    allowHunterVote: false,
    allowHunterRole: false,
    onlineAllSleepers: true,
    onlineAllHunters: false,
    isGoldRush: true,
    prepSeconds: 20,
    econMult: 1.8,
    art: '/assets/mode_gold_rush.jpg',
    desc: '累積財富達 15,000 分或成為最後倖存者即獲勝。獵夢者優先攻擊首富房，可用「急行增產」或「稅務凍結」干擾對手。',
    tags: ['經濟競速', '首富招鬼', '凍結與雙倍產出'],
  },
  iron_fortress: {
    id: 'iron_fortress',
    category: 'classic',
    name: '鐵壁攻防戰',
    enName: 'IRON FORTRESS',
    badge: '強化雙人堡壘對抗雙鬼',
    maxPoolSlots: 4,
    minPoolPlayers: 2,
    sleeperCount: 2,
    hunterCount: 2,
    defaultAiDiff: 'hard',
    forceAiDiff: null,
    roommateAiDiff: 'hard',
    partnerHunterAiDiff: 'hard',
    allowHunterVote: false,
    allowHunterRole: true,
    onlineAllSleepers: false,
    onlineAllHunters: false,
    isIronFortress: true,
    prepSeconds: 18,
    econMult: 1.8,
    art: '/assets/mode_fortress.jpg',
    desc: '2 名宿友駐守 C1 強化雙人堡壘（Lv.3 床與門起步、Lv.2 解鎖炮台分支），正面迎戰 2 名高機動獵夢者。',
    tags: ['2v2 精銳攻防', 'Lv.3 堡壘起步', '雙鬼強化冷卻'],
  },
};

export const CHAOS_ROULETTE_INTERVAL = 30;
export const CHAOS_BOUNTY_INTERVAL = 24;
export const CHAOS_LURE_COST_GOLD = 60;
export const CHAOS_LURE_CD = 20;
export const CHAOS_SIPHON_COST_POWER = 40;
export const CHAOS_SIPHON_CD = 25;

export const TRAITOR_FEED_CD = 18;
export const TRAITOR_BLACKOUT_CD = 28;
export const TRAITOR_AWAKEN_TIME = 75;
export const TRAITOR_ACCUSE_CD = 25;
export const INFECTION_DAWN_SECONDS = 180;
export const INFECTION_FLARE_COST_GOLD = 80;
export const INFECTION_FLARE_CD = 28;

export const RAID_SUPPLY_COST_GOLD = 60;
export const RAID_SUPPLY_CD = 16;
export const RAID_HORN_COST_POWER = 35;
export const RAID_HORN_CD = 25;

export const SWAP_INTERVAL = 35;
export const SWAP_ANCHOR_COST_GOLD = 75;
export const SWAP_ANCHOR_CD = 40;
export const SWAP_FORCE_COST_POWER = 50;
export const SWAP_FORCE_CD = 35;

export const ECLIPSE_MAX_WAVES = 5;
export const ECLIPSE_REST_SECONDS = 12;
export const ECLIPSE_DROP_COST_GOLD = 50;
export const ECLIPSE_DROP_CD = 20;
export const ECLIPSE_OVERLOAD_COST_POWER = 45;
export const ECLIPSE_OVERLOAD_CD = 28;

export const GOLD_RUSH_TARGET = 15000;
export const GOLD_RUSH_BOOST_COST_GOLD = 80;
export const GOLD_RUSH_BOOST_CD = 24;
export const GOLD_RUSH_FREEZE_COST_POWER = 40;
export const GOLD_RUSH_FREEZE_CD = 22;

export const FORTRESS_FORTIFY_COST_GOLD = 70;
export const FORTRESS_FORTIFY_CD = 22;
export const FORTRESS_ASSAULT_CD = 24;

export function normalizeGameMode(mode) {
  if (mode && GAME_MODES[mode]) return mode;
  return 'classic';
}

export const DUO_ROOM_ID = 5;

export const DUO_SUITE_DEF = {
  id: 5,
  name: 'C1 雙人合租大宅',
  isDuo: true,
  x: 31, y: 12, w: 10, h: 10,
  rects: [[31, 12, 10, 10]],
  innerWalls: [[36, 16], [37, 16], [38, 16], [39, 16], [40, 16]],
  door: [30, 16],
  bed: [38, 13],
  beds: [[38, 13], [38, 20]],
  facing: 'W',
  labelPos: [31, 12],
};

export function getRoomDefsForMode(gameMode = 'classic') {
  const norm = normalizeGameMode(gameMode);
  if (norm === 'duo') {
    return ROOM_DEFS.map(r => (r.id === DUO_ROOM_ID ? DUO_SUITE_DEF : r));
  }
  if (norm === 'iron_fortress') {
    return ROOM_DEFS.map(r => (r.id === DUO_ROOM_ID ? { ...DUO_SUITE_DEF, name: 'C1 鐵壁雙人堡壘' } : r));
  }
  return ROOM_DEFS;
}

export function getRoomBedCoords(room) {
  if (!room) return [];
  if (Array.isArray(room.beds) && room.beds.length > 0) {
    return room.beds.map(b => (Array.isArray(b) ? b : [b.tx, b.ty]));
  }
  return room.bed ? [room.bed] : [];
}


// Tile types
export const T_VOID = 0;
export const T_HALL = 1;
export const T_WALL = 2;
export const T_ROOM = 3;
export const T_DOOR = 4;
export const T_BED = 5;
export const T_HEAL = 6;

// 12 hand-crafted, large, architecturally distinct non-rectangular dormitory rooms (39–46 tiles each)
// Each room is composed of explicit hand-placed `rects: [[x, y, w, h], ...]` plus bounding box (x, y, w, h)
export const ROOM_DEFS = [
  // 0. Northwest Wide L-Penthouse (40 tiles)
  {
    id: 0, name: 'A1 轉角複式套房',
    x: 2, y: 2, w: 8, h: 7,
    rects: [[2, 2, 8, 3], [2, 5, 4, 4]],
    door: [6, 7], bed: [3, 2], facing: 'E', labelPos: [2, 2],
  },
  // 1. North-Center Wide T-Hall (42 tiles)
  {
    id: 1, name: 'A2 穹頂凸字廳',
    x: 14, y: 2, w: 10, h: 6,
    rects: [[14, 2, 10, 3], [17, 5, 4, 3]],
    door: [18, 8], bed: [22, 2], facing: 'S', labelPos: [14, 2],
  },
  // 2. North-East Z-Stepped Terrace (39 tiles)
  {
    id: 2, name: 'A3 階梯景觀閣',
    x: 31, y: 2, w: 10, h: 6,
    rects: [[31, 2, 6, 3], [34, 5, 7, 3]],
    door: [36, 8], bed: [32, 2], facing: 'S', labelPos: [31, 2],
  },
  // 3. Far-East U-Courtyard Suite with recessed ambush pocket (44 tiles)
  {
    id: 3, name: 'B1 東北雙翼殿',
    x: 46, y: 2, w: 8, h: 8,
    rects: [[46, 2, 8, 2], [51, 4, 3, 4], [46, 8, 8, 2]],
    door: [50, 5], bed: [52, 2], facing: 'W', labelPos: [46, 2],
  },
  // 4. West-Mid Cross / Plus Hall (40 tiles)
  {
    id: 4, name: 'B2 西翼十字廳',
    x: 2, y: 13, w: 8, h: 7,
    rects: [[4, 13, 4, 7], [2, 15, 2, 3], [8, 15, 2, 3]],
    door: [10, 16], bed: [2, 16], facing: 'E', labelPos: [4, 13],
  },
  // 5. Central-East Octagonal Pavilion Island (40 tiles)
  {
    id: 5, name: 'C1 中庭八角閣',
    x: 32, y: 13, w: 8, h: 7,
    rects: [[34, 13, 4, 2], [32, 15, 8, 3], [34, 18, 4, 2]],
    door: [31, 16], bed: [38, 16], facing: 'W', labelPos: [34, 13],
  },
  // 6. Far-East H-Shape Twin Towers (40 tiles)
  {
    id: 6, name: 'C2 東翼雙塔房',
    x: 46, y: 17, w: 8, h: 6,
    rects: [[46, 17, 3, 6], [49, 19, 2, 2], [51, 17, 3, 6]],
    door: [45, 20], bed: [52, 21], facing: 'W', labelPos: [46, 17],
  },
  // 7. Southwest Wide Boot / J-Dorm (44 tiles)
  {
    id: 7, name: 'D1 西南倒靴大寢',
    x: 2, y: 30, w: 8, h: 8,
    rects: [[2, 30, 4, 5], [2, 35, 8, 3]],
    door: [6, 32], bed: [8, 36], facing: 'E', labelPos: [2, 30],
  },
  // 8. South-Center 3-Tier Stepped Pyramid Hall (44 tiles)
  {
    id: 8, name: 'D2 南翼金字塔館',
    x: 14, y: 32, w: 10, h: 6,
    rects: [[17, 32, 4, 2], [15, 34, 8, 2], [14, 36, 10, 2]],
    door: [18, 31], bed: [22, 36], facing: 'N', labelPos: [17, 32],
  },
  // 9. South-East C-Gallery Horseshoe Suite (44 tiles)
  {
    id: 9, name: 'D3 東南環廊大院',
    x: 33, y: 32, w: 10, h: 6,
    rects: [[33, 32, 3, 4], [33, 36, 10, 2], [40, 32, 3, 4]],
    door: [37, 35], bed: [41, 32], facing: 'N', labelPos: [33, 32],
  },
  // 10. West-Center Serpentine S-Notch Suite (40 tiles)
  {
    id: 10, name: 'C3 西中蛇形廳',
    x: 14, y: 21, w: 8, h: 7,
    rects: [[14, 21, 6, 3], [16, 24, 6, 2], [14, 26, 5, 2]],
    door: [20, 22], bed: [15, 26], facing: 'E', labelPos: [14, 21],
  },
  // 11. Far-Southeast Asymmetric Hammerhead Bastion (46 tiles)
  {
    id: 11, name: 'D4 東南瞭望堡',
    x: 47, y: 28, w: 7, h: 10,
    rects: [[51, 28, 3, 3], [47, 31, 7, 3], [50, 34, 4, 4]],
    door: [46, 32], bed: [52, 36], facing: 'W', labelPos: [51, 28],
  },
];

// Hand-crafted architectural pillars, elevator cores & stairwell dividers in corridors
export const MAP_PILLARS = [
  // North-center elevator core
  [26, 9], [27, 9], [28, 9], [27, 10],
  // West atrium column divider
  [12, 11], [12, 12],
  // Central-south stairwell partition
  [26, 23], [27, 23], [27, 24],
  // East wing lounge divider
  [42, 11], [42, 12],
  // South-east corridor column
  [43, 25], [44, 25],
  // South-west corridor column
  [11, 25], [11, 26],
];

// 4 cardinal edge spawn & healing zones (stairwells / fire exits)
export const HUNTER_SPAWNS = [
  { id: 0, name: '北梯禁區',   tx: 27, ty: 1 },
  { id: 1, name: '東側消防口', tx: 53, ty: 13 },
  { id: 2, name: '西側逃生門', tx: 1,  ty: 24 },
  { id: 3, name: '南門大廳口', tx: 27, ty: 38 },
];

// 6 sleeper spawn points in the grand Central Atrium Lobby
export const SLEEPER_SPAWNS = [
  { tx: 24, ty: 15 },
  { tx: 26, ty: 15 },
  { tx: 28, ty: 15 },
  { tx: 24, ty: 18 },
  { tx: 26, ty: 18 },
  { tx: 28, ty: 18 },
];

// 14 hand-placed hallway equipment drop locations across junctions & wings
export const DROP_SPAWN_TILES = [
  { tx: 12, ty: 8 },  { tx: 26, ty: 6 },  { tx: 43, ty: 6 },
  { tx: 14, ty: 15 }, { tx: 26, ty: 12 }, { tx: 42, ty: 15 },
  { tx: 12, ty: 19 }, { tx: 26, ty: 20 }, { tx: 36, ty: 24 },
  { tx: 42, ty: 27 }, { tx: 11, ty: 29 }, { tx: 27, ty: 29 },
  { tx: 37, ty: 29 }, { tx: 45, ty: 35 },
];

export const AI_NAMES = [
  '陳志明', '林雅婷', '張家豪', '吳佩珊', '黃俊傑', '周子涵',
  '李承翰', '王思穎', '劉宇軒', '鄭怡君'
];

// Bed upgrade levels (1-indexed: level 1..15) — 6 distinct visual models
export const BED_LEVELS = [
  null,
  { lv: 1,  name: '破舊鐵床',     gps: 1,    costGold: 0,     costPower: 0,   reqDoor: 1,  sprite: 'bed' },
  { lv: 2,  name: '木板床',       gps: 2,    costGold: 22,    costPower: 0,   reqDoor: 1,  sprite: 'bed' },
  { lv: 3,  name: '單人鐵架床',   gps: 4,    costGold: 48,    costPower: 0,   reqDoor: 2,  sprite: 'bed_2' },
  { lv: 4,  name: '雙層宿舍床',   gps: 9,    costGold: 100,   costPower: 0,   reqDoor: 3,  sprite: 'bed_2' },
  { lv: 5,  name: '加厚彈簧床',   gps: 18,   costGold: 200,   costPower: 0,   reqDoor: 4,  sprite: 'bed_3' },
  { lv: 6,  name: '胡桃木床',     gps: 36,   costGold: 400,   costPower: 0,   reqDoor: 5,  sprite: 'bed_3' },
  { lv: 7,  name: '記憶棉軟床',   gps: 72,   costGold: 800,   costPower: 16,  reqDoor: 6,  sprite: 'bed_4' },
  { lv: 8,  name: '紅木雕花床',   gps: 144,  costGold: 1600,  costPower: 32,  reqDoor: 7,  sprite: 'bed_4' },
  { lv: 9,  name: '黃銅帷帳床',   gps: 288,  costGold: 3200,  costPower: 64,  reqDoor: 8,  sprite: 'bed_5' },
  { lv: 10, name: '黑曜石安眠床', gps: 576,  costGold: 6400,  costPower: 128, reqDoor: 9,  sprite: 'bed_5' },
  { lv: 11, name: '秘銀聖眠床',   gps: 1152,  costGold: 12800,  costPower: 256,  reqDoor: 10, sprite: 'bed_6' },
  { lv: 12, name: '星輝天幕床',   gps: 2304,  costGold: 25600,  costPower: 512,  reqDoor: 11, sprite: 'bed_6' },
  { lv: 13, name: '虛空晶核床',   gps: 4608,  costGold: 51200,  costPower: 1024, reqDoor: 12, sprite: 'bed_6' },
  { lv: 14, name: '永夜王座床',   gps: 9216,  costGold: 102400, costPower: 2048, reqDoor: 13, sprite: 'bed_6' },
  { lv: 15, name: '神域夢境床',   gps: 18432, costGold: 204800, costPower: 4096, reqDoor: 14, sprite: 'bed_6' },
];

// Door upgrade levels (1-indexed: level 1..15) — 5 distinct visual models
export const DOOR_LEVELS = [
  null,
  { lv: 1,  name: '老舊木門',   hp: 260,    costGold: 0,    costPower: 0,   sprite: 'door_1' },
  { lv: 2,  name: '鐵皮門 I',   hp: 520,    costGold: 16,   costPower: 0,   sprite: 'door_2' },
  { lv: 3,  name: '鐵皮門 II',  hp: 1020,   costGold: 32,   costPower: 0,   sprite: 'door_2' },
  { lv: 4,  name: '鐵門 III',   hp: 1980,   costGold: 64,   costPower: 0,   sprite: 'door_3' },
  { lv: 5,  name: '加固鐵門',   hp: 3800,   costGold: 128,  costPower: 0,   sprite: 'door_3' },
  { lv: 6,  name: '鋼門 I',     hp: 7200,   costGold: 256,  costPower: 8,   sprite: 'door_4' },
  { lv: 7,  name: '鋼門 II',    hp: 13600,  costGold: 512,  costPower: 16,  sprite: 'door_4' },
  { lv: 8,  name: '鋼門 III',   hp: 25500,  costGold: 1024, costPower: 32,  sprite: 'door_4' },
  { lv: 9,  name: '重裝鋼門',   hp: 48000,  costGold: 2048, costPower: 64,  sprite: 'door_4' },
  { lv: 10, name: '振金門 I',   hp: 90000,  costGold: 4096, costPower: 128, sprite: 'door_5' },
  { lv: 11, name: '振金門 II',  hp: 168000,  costGold: 8192,   costPower: 256,  sprite: 'door_5' },
  { lv: 12, name: '振金門 III', hp: 315000,  costGold: 16384,  costPower: 512,  sprite: 'door_5' },
  { lv: 13, name: '秘銀重門 I', hp: 590000,  costGold: 32768,  costPower: 1024, sprite: 'door_5' },
  { lv: 14, name: '秘銀重門 II', hp: 1100000, costGold: 65536,  costPower: 2048, sprite: 'door_5' },
  { lv: 15, name: '不朽精鋼門', hp: 2050000, costGold: 131072, costPower: 4096, sprite: 'door_5' },
];

// Turret upgrade levels (1-indexed: level 1..14) + 5 specialized branches unlocked at Lv.4+ (Lv.2+ in Iron Fortress)
export const TURRET_LEVELS = [
  null,
  { lv: 1,  name: '簡易機槍台', dmg: 6,     range: 4.8, rate: 0.92, costGold: 8,     costPower: 0,    sprite: 'turret' },
  { lv: 2,  name: '雙管土炮',   dmg: 12,    range: 5.1, rate: 0.90, costGold: 16,    costPower: 0,    sprite: 'turret' },
  { lv: 3,  name: '鑄鐵火炮',   dmg: 24,    range: 5.4, rate: 0.88, costGold: 32,    costPower: 0,    sprite: 'turret_2' },
  { lv: 4,  name: '重型機炮',   dmg: 47,    range: 5.7, rate: 0.86, costGold: 64,    costPower: 0,    sprite: 'turret_2' },
  { lv: 5,  name: '黃銅連發炮', dmg: 92,    range: 6.0, rate: 0.84, costGold: 128,   costPower: 8,    sprite: 'turret_3' },
  { lv: 6,  name: '穿甲炮台',   dmg: 178,   range: 6.3, rate: 0.82, costGold: 256,   costPower: 16,   sprite: 'turret_3' },
  { lv: 7,  name: '高爆火砲',   dmg: 342,   range: 6.6, rate: 0.80, costGold: 512,   costPower: 32,   sprite: 'turret_4' },
  { lv: 8,  name: '重鋼攻城炮', dmg: 655,   range: 6.9, rate: 0.78, costGold: 1024,  costPower: 64,   sprite: 'turret_4' },
  { lv: 9,  name: '烈焰雙管炮', dmg: 1260,  range: 7.2, rate: 0.77, costGold: 2048,  costPower: 128,  sprite: 'turret_5' },
  { lv: 10, name: '鎮魂重砲',   dmg: 2420,  range: 7.6, rate: 0.75, costGold: 4096,  costPower: 256,  sprite: 'turret_5' },
  { lv: 11, name: '攻城重臼砲', dmg: 4650,  range: 8.0, rate: 0.74, costGold: 8192,  costPower: 512,  sprite: 'turret_5' },
  { lv: 12, name: '高壓熔火砲', dmg: 8900,  range: 8.4, rate: 0.73, costGold: 16384, costPower: 1024, sprite: 'turret_5' },
  { lv: 13, name: '破城巨砲',   dmg: 17100, range: 8.8, rate: 0.72, costGold: 32768, costPower: 2048, sprite: 'turret_5' },
  { lv: 14, name: '末日裁決砲', dmg: 32800, range: 9.2, rate: 0.71, costGold: 65536, costPower: 4096, sprite: 'turret_5' },
];

export const TURRET_BRANCH_UNLOCK_LV = 4;

export const TURRET_BRANCHES = {
  auto: {
    id: 'auto',
    name: '全自動機砲',
    short: '全自動',
    desc: '射速提升至 2.27 倍，適合持續單體壓制',
    sprite: 'turret_auto',
    dmgMult: 0.52,
    rateMult: 0.44,
    rangeMult: 0.95,
    shots: 1,
    splashRadius: 0,
    slowDur: 0,
    projSpeed: 640,
    costGold: 80,
    costPower: 0,
  },
  sniper: {
    id: 'sniper',
    name: '千里狙擊砲',
    short: '狙擊',
    desc: '射程 ×1.75、單發傷害 ×2，能跨房遠程支援',
    sprite: 'turret_sniper',
    dmgMult: 2.00,
    rateMult: 1.85,
    rangeMult: 1.75,
    shots: 1,
    splashRadius: 0,
    slowDur: 0,
    projSpeed: 980,
    costGold: 80,
    costPower: 0,
  },
  cannon: {
    id: 'cannon',
    name: '大口徑重砲',
    short: '重砲',
    desc: '傷害 ×1.85，命中造成 1.9 格 60% 範圍濺射',
    sprite: 'turret_cannon',
    dmgMult: 1.85,
    rateMult: 1.65,
    rangeMult: 1.05,
    shots: 1,
    splashRadius: 1.9,
    slowDur: 0,
    projSpeed: 440,
    costGold: 80,
    costPower: 0,
  },
  multi: {
    id: 'multi',
    name: '並發多聯砲',
    short: '多聯',
    desc: '單次齊射 3 發（Lv.10 起 4 發），同時打擊多目標',
    sprite: 'turret_multi',
    dmgMult: 0.42,
    rateMult: 1.12,
    rangeMult: 1.06,
    shots: 3,
    splashRadius: 0,
    slowDur: 0,
    projSpeed: 560,
    costGold: 80,
    costPower: 0,
  },
  frost: {
    id: 'frost',
    name: '寒霜急凍砲',
    short: '寒霜',
    desc: '命中使目標減速 35% 並降攻速 20%，持續 2.2 秒',
    sprite: 'turret_frost',
    dmgMult: 0.92,
    rateMult: 1.08,
    rangeMult: 1.08,
    shots: 1,
    splashRadius: 0,
    slowDur: 2.2,
    projSpeed: 540,
    costGold: 80,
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
      slowDur: 0,
      projSpeed: 520,
      sprite: base.sprite,
    };
  }
  return {
    name: br.name,
    dmg: Math.max(1, Math.round(base.dmg * (br.id === 'multi' && lv >= 10 ? 0.36 : br.dmgMult))),
    range: Math.round(base.range * br.rangeMult * 10) / 10,
    rate: Math.max(0.18, Math.round(base.rate * br.rateMult * 100) / 100),
    shots: br.id === 'multi' && lv >= 10 ? 4 : br.shots,
    splashRadius: br.splashRadius,
    slowDur: br.slowDur || 0,
    projSpeed: br.projSpeed,
    sprite: br.sprite,
  };
}

// Game Console levels (Lv.1..5) — every level has its own unique model
export const CONSOLE_LEVELS = [
  null,
  { lv: 1, name: '舊型電腦',   pps: 1.2, costGold: 160,  costPower: 0, reqBed: 4, sprite: 'console' },
  { lv: 2, name: 'CRT 遊戲機', pps: 3,   costGold: 320,  costPower: 0, reqBed: 5, sprite: 'console_2' },
  { lv: 3, name: '超頻主機',   pps: 6,   costGold: 640,  costPower: 0, reqBed: 6, sprite: 'console_3' },
  { lv: 4, name: '工業工作站', pps: 12,  costGold: 1280, costPower: 0, reqBed: 7, sprite: 'console_4' },
  { lv: 5, name: '高壓發電台', pps: 24,  costGold: 2560, costPower: 0, reqBed: 8, sprite: 'console_5' },
];

// Ore Mine levels (Lv.1..4) — every level has its own unique model
export const MINE_LEVELS = [
  null,
  { lv: 1, name: '銅礦機',   gps: 12,  costGold: 0, costPower: 48,  sprite: 'mine' },
  { lv: 2, name: '銀礦機',   gps: 36,  costGold: 0, costPower: 144, sprite: 'mine_2' },
  { lv: 3, name: '金礦機',   gps: 112, costGold: 0, costPower: 384, sprite: 'mine_3' },
  { lv: 4, name: '鑽石礦機', gps: 360, costGold: 0, costPower: 960, sprite: 'mine_4' },
];

// Repair Bench levels (Lv.1..2) — every level has its own unique model
export const REPAIR_LEVELS = [
  null,
  { lv: 1, name: '維修台 I',  healPct: 0.016, costGold: 0, costPower: 48,  sprite: 'repair' },
  { lv: 2, name: '維修台 II', healPct: 0.028, costGold: 0, costPower: 128, sprite: 'repair_2' },
];

// Special single-instance gadgets per room (High-Tech, Black-Tech, Honey Badger Workshop)
export const GADGET_DEFS = {
  // 高科技
  fridge: {
    id: 'fridge',
    category: 'hightech',
    name: '老舊冰箱',
    desc: '使攻門的獵夢者攻速降低 20%',
    costGold: 0,
    costPower: 128,
    maxPerRoom: 1,
    sprite: 'fridge',
  },
  atm: {
    id: 'atm',
    category: 'hightech',
    name: '鐵製取款機',
    desc: '炮台命中獵夢者時額外產金，隨炮台等級提高',
    costGold: 0,
    costPower: 128,
    maxPerRoom: 1,
    sprite: 'atm',
  },
  talisman: {
    id: 'talisman',
    category: 'hightech',
    name: '符咒彈射器',
    desc: '獵夢者施放技能時有 30% 機率定身 2.2 秒',
    costGold: 0,
    costPower: 192,
    maxPerRoom: 1,
    sprite: 'talisman',
  },
  shield: {
    id: 'shield',
    category: 'hightech',
    name: '黃銅能量罩',
    desc: '門血低於 30% 自動無敵 3 秒（冷卻 28 秒）',
    costGold: 0,
    costPower: 192,
    maxPerRoom: 1,
    sprite: 'shield',
  },
  battery: {
    id: 'battery',
    category: 'hightech',
    name: '蓄能電容組',
    desc: '全房遊戲機產電 +35%，緊急維修冷卻縮短 25%',
    costGold: 0,
    costPower: 160,
    maxPerRoom: 1,
    sprite: 'battery',
  },
  // 黑科技
  mystery_box: {
    id: 'mystery_box',
    category: 'blacktech',
    name: '神秘魔盒',
    desc: '花費 20 金抽隨機獎勵或建築，冷卻 25 秒（連空保底）',
    costGold: 32,
    costPower: 0,
    maxPerRoom: 1,
    sprite: 'mystery_box',
  },
  spikes: {
    id: 'spikes',
    category: 'blacktech',
    name: '門前倒刺',
    desc: '獵夢者每次攻門反傷其 1% 最大血量',
    costGold: 0,
    costPower: 80,
    maxPerRoom: 1,
    sprite: 'spikes',
  },
  trap: {
    id: 'trap',
    category: 'blacktech',
    name: '鐵網誘捕裝置',
    desc: '獵夢者血量低於 35% 靠近時束縛 2.5 秒（冷卻 24 秒）',
    costGold: 0,
    costPower: 192,
    maxPerRoom: 1,
    sprite: 'trap',
  },
  guillotine: {
    id: 'guillotine',
    category: 'blacktech',
    name: '處決斷頭台',
    desc: '獵夢者血量低於 20% 靠近時斬殺 10% 最大血量（冷卻 20 秒）',
    costGold: 0,
    costPower: 224,
    maxPerRoom: 1,
    sprite: 'guillotine',
  },
  cursed_bell: {
    id: 'cursed_bell',
    category: 'blacktech',
    name: '鎮魂銅鐘',
    desc: '每 14 秒震擊門外敵人，扣除 3% 血量並擊暈倀鬼 1.8 秒',
    costGold: 0,
    costPower: 160,
    maxPerRoom: 1,
    sprite: 'cursed_bell',
  },
  // 蜜獾工坊
  watchtower: {
    id: 'watchtower',
    category: 'workshop',
    name: '瞭望台',
    desc: '全房炮台射程 +22%，方便跨房協防',
    costGold: 0,
    costPower: 128,
    maxPerRoom: 1,
    sprite: 'watchtower',
  },
  accelerator: {
    id: 'accelerator',
    category: 'workshop',
    name: '機械加速器',
    desc: '全房炮台射擊速度 +40%',
    costGold: 0,
    costPower: 192,
    maxPerRoom: 1,
    sprite: 'accelerator',
  },
  coil: {
    id: 'coil',
    category: 'workshop',
    name: '電磁線圈',
    desc: '敵人越靠近房門，全房炮台攻速最高 +30% 並每秒電擊',
    costGold: 0,
    costPower: 224,
    maxPerRoom: 1,
    sprite: 'coil',
  },
  turret_smith: {
    id: 'turret_smith',
    category: 'workshop',
    name: '軍械鍛造台',
    desc: '全房炮台傷害 +12%，每 18 秒免費升級 1 座最低等炮台（最高 Lv.8）',
    costGold: 0,
    costPower: 200,
    maxPerRoom: 1,
    sprite: 'turret_smith',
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
    desc: '最大血量 +15% 並回血',
    sprite: 'drop_armor',
  },
  hourglass: {
    id: 'hourglass',
    name: '噬魂沙漏',
    desc: '經驗獲取 +12%（上限 +60%）',
    sprite: 'drop_hourglass',
  },
  book: {
    id: 'book',
    name: '經驗古書',
    desc: '立即獲得當前等級 35% 經驗',
    sprite: 'drop_book',
  },
  boots: {
    id: 'boots',
    name: '疾風鐵靴',
    desc: '移動速度 +8%',
    sprite: 'drop_boots',
  },
  vamp_fang: {
    id: 'vamp_fang',
    name: '吸血尖牙',
    desc: '攻門回血 1% 最大生命（上限 4 層）',
    sprite: 'drop_vamp',
  },
  iron_cloak: {
    id: 'iron_cloak',
    name: '暗影披風',
    desc: '減傷 +5%（上限 30%）',
    sprite: 'drop_cloak',
  },
  corrode_claw: {
    id: 'corrode_claw',
    name: '蝕鐵利爪',
    desc: '攻門附加 0.8% 門血破甲（上限 4 層）',
    sprite: 'drop_claw',
  },
  soul_lantern: {
    id: 'soul_lantern',
    name: '引魂提燈',
    desc: '倀鬼攻擊與移速 +12%',
    sprite: 'drop_lantern',
  },
  blink_charm: {
    id: 'blink_charm',
    name: '疾影符印',
    desc: '技能冷卻 -10%（上限 40%）',
    sprite: 'drop_charm',
  },
  thunder_core: {
    id: 'thunder_core',
    name: '雷暴核心',
    desc: '每 4 下攻門 1.8 倍重擊並抑制維修',
    sprite: 'drop_core',
  },
};

// Milestone passive skills auto-unlocked for Hunter & Minions at Lv.3 / 6 / 9 / 12
export const HUNTER_PASSIVES = [
  { lv: 3,  id: 'thick_hide',     name: '厚皮耐打', desc: '減傷 12%，脫戰 5 秒後每秒回血 1.5%' },
  { lv: 6,  id: 'armor_crush',    name: '破甲重擊', desc: '每第 3 下攻門造成 1.45 倍重擊' },
  { lv: 9,  id: 'dread_aura',     name: '恐懼威壓', desc: '附近炮台攻速 -20%，攻門附加 1.2% 破甲' },
  { lv: 12, id: 'nightmare_lord', name: '夢魘降臨', desc: '受控時間減半，攻門附帶 2% 吸血' },
];

// Early game: thick HP, moderate-low ATK. Late game: powerful exponential scaling with NO level cap!
export const HUNTER_LEVELS = [
  null,
  { lv: 1,  maxHp: 1100,    atk: 8,     xpNext: 125,  speed: 177 },
  { lv: 2,  maxHp: 1980,    atk: 15,    xpNext: 210,  speed: 181 },
  { lv: 3,  maxHp: 3500,    atk: 28,    xpNext: 325,  speed: 185 },
  { lv: 4,  maxHp: 6200,    atk: 55,    xpNext: 455,  speed: 189 },
  { lv: 5,  maxHp: 11000,   atk: 108,   xpNext: 600,  speed: 193 },
  { lv: 6,  maxHp: 19600,   atk: 215,   xpNext: 770,  speed: 197 },
  { lv: 7,  maxHp: 35200,   atk: 425,   xpNext: 960,  speed: 201 },
  { lv: 8,  maxHp: 63500,   atk: 830,   xpNext: 1170, speed: 205 },
  { lv: 9,  maxHp: 115000,  atk: 1620,  xpNext: 1400, speed: 209 },
  { lv: 10, maxHp: 210000,  atk: 3150,  xpNext: 1660, speed: 213 },
  { lv: 11, maxHp: 382000,  atk: 6100,  xpNext: 1960, speed: 217 },
  { lv: 12, maxHp: 695000,  atk: 11800, xpNext: 2300, speed: 221 },
  { lv: 13, maxHp: 1270000, atk: 22800, xpNext: 2700, speed: 225 },
];

export function getHunterLevelSpec(lv) {
  const n = Math.max(1, Math.floor(lv || 1));
  if (n < HUNTER_LEVELS.length) return HUNTER_LEVELS[n];
  const base = HUNTER_LEVELS[HUNTER_LEVELS.length - 1];
  const extra = n - (HUNTER_LEVELS.length - 1);
  return {
    lv: n,
    maxHp: Math.round(base.maxHp * Math.pow(1.83, extra)),
    atk: Math.round(base.atk * Math.pow(1.92, extra)),
    xpNext: Math.round(base.xpNext * Math.pow(1.20, extra)),
    speed: Math.min(252, base.speed + extra * 3),
  };
}

// Independent 倀鬼 Minion levels — thick early HP, moderate-low early ATK, NO level cap, slightly weaker than Hunter
export const MINION_LEVELS = [
  null,
  { lv: 1,  maxHp: 680,    atk: 5,     xpNext: 105,  speed: 164 },
  { lv: 2,  maxHp: 1240,   atk: 9,     xpNext: 175,  speed: 168 },
  { lv: 3,  maxHp: 2250,   atk: 16,    xpNext: 270,  speed: 172 },
  { lv: 4,  maxHp: 4000,   atk: 32,    xpNext: 380,  speed: 176 },
  { lv: 5,  maxHp: 7150,   atk: 63,    xpNext: 500,  speed: 180 },
  { lv: 6,  maxHp: 12800,  atk: 125,   xpNext: 640,  speed: 184 },
  { lv: 7,  maxHp: 23000,  atk: 245,   xpNext: 800,  speed: 188 },
  { lv: 8,  maxHp: 41500,  atk: 480,   xpNext: 980,  speed: 192 },
  { lv: 9,  maxHp: 75000,  atk: 940,   xpNext: 1180, speed: 196 },
  { lv: 10, maxHp: 136000, atk: 1830,  xpNext: 1400, speed: 200 },
  { lv: 11, maxHp: 248000, atk: 3550,  xpNext: 1650, speed: 204 },
  { lv: 12, maxHp: 452000, atk: 6850,  xpNext: 1940, speed: 208 },
];

export function getMinionLevelSpec(lv) {
  const n = Math.max(1, Math.floor(lv || 1));
  if (n < MINION_LEVELS.length) return MINION_LEVELS[n];
  const base = MINION_LEVELS[MINION_LEVELS.length - 1];
  const extra = n - (MINION_LEVELS.length - 1);
  return {
    lv: n,
    maxHp: Math.round(base.maxHp * Math.pow(1.83, extra)),
    atk: Math.round(base.atk * Math.pow(1.91, extra)),
    xpNext: Math.round(base.xpNext * Math.pow(1.20, extra)),
    speed: Math.min(234, base.speed + extra * 2),
  };
}

export const MINION_XP_DOOR_HIT = 17;
export const MINION_XP_DOOR_BREAK = 60;

export const HUNTER_XP_DOOR_HIT = 15;
export const HUNTER_XP_KILL = 160;
export const HUNTER_XP_BUILDING_DESTROY = 18;
export const HUNTER_XP_RELIC_SMASH = 38;
export const HUNTER_DROP_INTERVAL = 17;
export const HUNTER_DROP_TTL = 28;
export const HUNTER_DROP_MAX = 7;

export const MYSTERY_BOX_COST = 20;
export const MYSTERY_BOX_CD = 25;

export const SKILL_REPAIR_CD = 20;
export const SKILL_FRENZY_CD = 18;
export const SKILL_FRENZY_DUR = 4.0;
export const SKILL_SHOCK_CD = 22;
export const SKILL_SHOCK_DUR = 3.2;
export const SKILL_SHADOW_CD = 22;
export const SKILL_SHADOW_DUR = 4.5;
export const SKILL_SIPHON_CD = 26;
export const SKILL_SIPHON_DUR = 5.0;
export const SKILL_CLONE_CD = 44;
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

export function isInnerWallInRoom(room, tx, ty) {
  if (!room || !room.innerWalls) return false;
  for (const [wx, wy] of room.innerWalls) {
    if (wx === tx && wy === ty) return true;
  }
  return false;
}

export function isTileInRoom(room, tx, ty) {
  if (!room) return false;
  if (isInnerWallInRoom(room, tx, ty)) return false;
  if (room.rects) {
    for (const [rx, ry, rw, rh] of room.rects) {
      if (tx >= rx && tx < rx + rw && ty >= ry && ty < ry + rh) return true;
    }
    return false;
  }
  return tx >= room.x && tx < room.x + room.w && ty >= room.y && ty < room.y + room.h;
}

export function getRoomInteriorTiles(room) {
  const tiles = [];
  if (!room) return tiles;
  if (room.rects) {
    const seen = new Set();
    for (const [rx, ry, rw, rh] of room.rects) {
      for (let y = ry; y < ry + rh; y++) {
        for (let x = rx; x < rx + rw; x++) {
          if (isInnerWallInRoom(room, x, y)) continue;
          const k = y * MAP_COLS + x;
          if (!seen.has(k)) {
            seen.add(k);
            tiles.push({ tx: x, ty: y });
          }
        }
      }
    }
    return tiles;
  }
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (isInnerWallInRoom(room, x, y)) continue;
      tiles.push({ tx: x, ty: y });
    }
  }
  return tiles;
}

export function createMapGrid(gameMode = 'classic') {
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

  const defs = getRoomDefsForMode(gameMode);

  // Stamp non-rectangular room interiors and wrap every interior tile with a 1-tile 8-neighbor perimeter wall
  for (const r of defs) {
    const interior = getRoomInteriorTiles(r);
    for (const { tx, ty } of interior) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx >= 0 && nx < MAP_COLS && ny >= 0 && ny < MAP_ROWS && !isTileInRoom(r, nx, ny)) {
            grid[ny][nx] = T_WALL;
          }
        }
      }
    }
    for (const { tx, ty } of interior) {
      grid[ty][tx] = T_ROOM;
    }
    if (r.innerWalls) {
      for (const [wx, wy] of r.innerWalls) {
        if (wx > 0 && wx < MAP_COLS - 1 && wy > 0 && wy < MAP_ROWS - 1) {
          grid[wy][wx] = T_WALL;
        }
      }
    }
    grid[r.door[1]][r.door[0]] = T_DOOR;
    const bedCoords = getRoomBedCoords(r);
    for (const [bx, by] of bedCoords) {
      grid[by][bx] = T_BED;
    }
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

export function getRoomAtTile(tx, ty, gameMode = 'classic') {
  const defs = getRoomDefsForMode(gameMode);
  for (const r of defs) {
    if (isTileInRoom(r, tx, ty)) return r;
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
