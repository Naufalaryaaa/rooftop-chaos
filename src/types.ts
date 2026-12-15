export type FloppinessKey = 'kenyal' | 'lemas' | 'karet';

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
  | 'PELUK'
  | 'ANGKAT!'
  | 'LEMPAR!'
  | 'OLENG!'
  | 'TERTANGKAP'
  | 'PUSING!'
  | 'KO';

export interface FighterHudSnapshot {
  id: number;
  name: string;
  badgeEmoji: string;
  cssColor: string;
  isPlayer: boolean;
  alive: boolean;
  wins: number;
  stunRatio: number;
  chargeRatio: number;
  koMeterRatio: number;
  grabMode: GrabMode;
  status: FighterStatusText;
}

export interface RoundHudSnapshot {
  timeRemaining: number;
  suddenDeath: boolean;
  roundNumber: number;
  phase: 'title' | 'playing' | 'roundOver';
  winnerName: string | null;
  winnerColor: string | null;
  winnerIsPlayer: boolean;
  playerGrabMode: GrabMode;
  playerStunned: boolean;
  playerNearEdge: boolean;
  eventFeed: string | null;
  fighters: FighterHudSnapshot[];
}
