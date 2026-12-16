export type FloppinessKey = 'kenyal' | 'lemas' | 'karet';
export type GameMode = 'tournament' | 'survival' | 'duel';
export type DifficultyKey = 'santai' | 'seru' | 'ganas';
export type PowerUpType = 'giant' | 'spicy' | 'rage' | 'iron';
export type PlayerColorKey = 'red' | 'blue' | 'gold' | 'purple' | 'emerald';

export interface PlayerColorOption {
  key: PlayerColorKey;
  label: string;
  color: number;
  mawashiColor: number;
  cssColor: string;
  badgeEmoji: string;
}

export const PLAYER_COLOR_OPTIONS: PlayerColorOption[] = [
  {
    key: 'red',
    label: 'Merah',
    color: 0xd9383a,
    mawashiColor: 0xa81f28,
    cssColor: '#dc2626',
    badgeEmoji: '🔴',
  },
  {
    key: 'blue',
    label: 'Biru',
    color: 0x2563eb,
    mawashiColor: 0x1b4d96,
    cssColor: '#2563eb',
    badgeEmoji: '🔵',
  },
  {
    key: 'gold',
    label: 'Emas',
    color: 0xd97706,
    mawashiColor: 0xc97b12,
    cssColor: '#d97706',
    badgeEmoji: '🟡',
  },
  {
    key: 'purple',
    label: 'Ungu',
    color: 0x9333ea,
    mawashiColor: 0x6b21a8,
    cssColor: '#9333ea',
    badgeEmoji: '🟣',
  },
  {
    key: 'emerald',
    label: 'Hijau',
    color: 0x16a34a,
    mawashiColor: 0x166534,
    cssColor: '#16a34a',
    badgeEmoji: '🟢',
  },
];

export interface FloppinessConfig {
  label: string;
  // Semi-implicit angular spring natural frequencies (rad/s) & damping ratios (zeta)
  pelvisKp: number;
  pelvisKd: number;
  torsoKp: number;
  torsoKd: number;
  headKp: number;
  headKd: number;
  armKp: number;
  armKd: number;
  waddleAmp: number;
  knockbackMult: number;
  stunDuration: number;
}

export const FLOPPINESS_PRESETS: Record<FloppinessKey, FloppinessConfig> = {
  kenyal: {
    label: 'Kenyal',
    pelvisKp: 38,
    pelvisKd: 0.9,
    torsoKp: 28,
    torsoKd: 0.82,
    headKp: 22,
    headKd: 0.78,
    armKp: 23,
    armKd: 0.82,
    waddleAmp: 0.1,
    knockbackMult: 0.92,
    stunDuration: 1.9,
  },
  lemas: {
    label: 'Lemas',
    pelvisKp: 34,
    pelvisKd: 0.86,
    torsoKp: 24,
    torsoKd: 0.72,
    headKp: 19,
    headKd: 0.66,
    armKp: 20,
    armKd: 0.74,
    waddleAmp: 0.14,
    knockbackMult: 1.02,
    stunDuration: 2.3,
  },
  karet: {
    label: 'Karet Gila!',
    pelvisKp: 32,
    pelvisKd: 0.85,
    torsoKp: 22,
    torsoKd: 0.66,
    headKp: 17,
    headKd: 0.58,
    armKp: 18,
    armKd: 0.7,
    waddleAmp: 0.18,
    knockbackMult: 1.1,
    stunDuration: 2.6,
  },
};

export type AIStyle = 'aggressive' | 'opportunist' | 'brawler';
export type GrabMode = 'none' | 'hug' | 'carry';

export interface FighterConfig {
  id: number;
  name: string;
  roleLabel: string;
  badgeEmoji: string;
  color: number;
  mawashiColor: number;
  skinTint: number;
  cssColor: string;
  isPlayer: boolean;
  spawnX: number;
  spawnZ: number;
  visualScale?: number;
  aiStyle?: AIStyle;
}

export interface InputState {
  moveX: number;
  moveZ: number;
  punchHeld: boolean;
  punchJustPressed: boolean;
  grabHeld: boolean;
  throwPressed: boolean;
  dashHeld: boolean;
  jumpJustPressed: boolean;
  guardHeld: boolean;
  guardJustPressed: boolean;
  ultimatePressed: boolean;
  wiggleTap: boolean;
}

export type TileState = 'intact' | 'warning' | 'falling' | 'gone';

export type FighterStatusText =
  | 'SIAP'
  | 'MUKUL!'
  | 'CHARGE'
  | 'DASH!'
  | 'LOMPAT!'
  | 'TERJANG!'
  | 'TANGKIS'
  | 'PARRY!'
  | 'GEMPA!'
  | 'PELUK'
  | 'ANGKAT!'
  | 'LEMPAR!'
  | 'OLENG!'
  | 'TERTANGKAP'
  | 'PUSING!'
  | 'KO';

export interface HitPopupEvent {
  text: string;
  subtext?: string;
  screenX: number;
  screenY: number;
  color: string;
  scale?: number;
  isCrit?: boolean;
}

export interface FighterHudSnapshot {
  id: number;
  name: string;
  roleLabel: string;
  badgeEmoji: string;
  cssColor: string;
  isPlayer: boolean;
  alive: boolean;
  wins: number;
  kos: number;
  stunRatio: number;
  chargeRatio: number;
  koMeterRatio: number;
  rageRatio: number;
  activeBuff: PowerUpType | null;
  buffRatio: number;
  hitFlashing: boolean;
  grabMode: GrabMode;
  status: FighterStatusText;
}

export interface RoundSummaryStats {
  playerKos: number;
  maxCombo: number;
  parries: number;
  isMatchOver: boolean;
}

export interface RoundHudSnapshot {
  timeRemaining: number;
  suddenDeath: boolean;
  roundNumber: number;
  phase: 'title' | 'countdown' | 'playing' | 'paused' | 'roundOver' | 'matchOver';
  countdownText: string | null;
  gameMode: GameMode;
  difficulty: DifficultyKey;
  targetWins: number;
  winnerName: string | null;
  winnerColor: string | null;
  winnerIsPlayer: boolean;
  playerGrabMode: GrabMode;
  playerStunned: boolean;
  playerNearEdge: boolean;
  playerGuarding: boolean;
  playerChargeRatio: number;
  playerRageRatio: number;
  playerRageReady: boolean;
  playerCombo: number;
  playerKoStreak: number;
  bestKoStreak: number;
  playerActiveBuff: PowerUpType | null;
  playerBuffRatio: number;
  playerHitVignette: number;
  eventFeed: string | null;
  chaosEventText: string | null;
  roundStats: RoundSummaryStats;
  fighters: FighterHudSnapshot[];
}
