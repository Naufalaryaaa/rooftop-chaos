import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { SoundEngine } from '../audio/SoundEngine';
import {
  FLOPPINESS_PRESETS,
  PLAYER_COLOR_OPTIONS,
  type DifficultyKey,
  type FighterConfig,
  type FloppinessKey,
  type GameMode,
  type HitPopupEvent,
  type InputState,
  type PlayerColorKey,
  type PowerUpType,
  type RoundHudSnapshot,
} from '../types';
import { Arena, createEnvironment, type EnvironmentHandle } from './Arena';
import type { LoadedGameAssets } from './AssetLoader';
import { BotAI } from './BotAI';
import { Particles } from './Particles';
import { RagdollFighter } from './RagdollFighter';
import { applyOrientationSpring } from '../physics/pdController';

const ROUND_DURATION = 60;
const TOURNAMENT_TARGET_WINS = 3;
const FIXED_DT = 1 / 60;
const WORLD_GRAVITY = -32.0;
const HUD_EMIT_INTERVAL = 0.075;
const BEST_STREAK_STORAGE_KEY = 'rooftop_sumo_best_ko_streak_v1';

interface ActiveGrab {
  grabber: RagdollFighter;
  target: RagdollFighter;
  mode: 'hug' | 'carry';
  joint: RAPIER.ImpulseJoint | null;
  timer: number;
  carryBlend: number;
  struggleEscape: number;
}

const POWERUP_META: Record<PowerUpType, { label: string; popup: string; color: string; hex: number }> = {
  giant: {
    label: '🍙 ONIGIRI RAKSASA',
    popup: '🍙 RAKSASA!!',
    color: '#fde047',
    hex: 0xfacc15,
  },
  spicy: {
    label: '🌶️ CABAI PEDAS TURBO',
    popup: '🌶️ PEDAS TURBO!',
    color: '#fb923c',
    hex: 0xf97316,
  },
  rage: {
    label: '⚡ SEMANGAT TAIKO',
    popup: '⚡ RAGE PENUH!',
    color: '#fef08a',
    hex: 0xfde047,
  },
  iron: {
    label: '🛡️ PERISAI BAJA',
    popup: '🛡️ TUBUH BAJA!',
    color: '#7dd3fc',
    hex: 0x38bdf8,
  },
};

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sound = new SoundEngine();
  private readonly particles: Particles;
  private readonly env: EnvironmentHandle;
  private readonly assets: LoadedGameAssets;
  private readonly botAI = new BotAI();

  private world: RAPIER.World;
  private arena!: Arena;
  private fighters: RagdollFighter[] = [];
  private activeRoster: FighterConfig[] = [];
  private readonly wins = new Map<number, number>();
  private readonly activeGrabs = new Map<number, ActiveGrab>();

  private floppinessKey: FloppinessKey = 'karet';
  private gameMode: GameMode = 'tournament';
  private difficulty: DifficultyKey = 'seru';
  private playerColorKey: PlayerColorKey = 'red';

  private phase: 'title' | 'countdown' | 'playing' | 'paused' | 'roundOver' | 'matchOver' = 'title';
  private countdownTimer = 0;
  private countdownStage = 3;
  private countdownText: string | null = null;

  private roundNumber = 1;
  private elapsedRoundTime = 0;
  private accumulator = 0;
  private hitstopTimer = 0;
  private slowMoTimer = 0;
  private shakeIntensity = 0;
  private fovKick = 0;
  private bellyBounceCooldown = 0;
  private hudEmitTimer = 0;
  private lastTime = performance.now();
  private rafId = 0;
  private winnerName: string | null = null;
  private winnerColor: string | null = null;
  private winnerIsPlayer = false;
  private eventFeed: string | null = null;
  private eventFeedTimer = 0;
  private readonly knownAlive = new Set<number>();

  // Player excitement stats & feedback
  private playerCombo = 0;
  private playerComboTimer = 0;
  private playerKoStreak = 0;
  private bestKoStreak = 0;
  private roundPlayerKos = 0;
  private roundMaxCombo = 0;
  private roundParries = 0;
  private playerHitVignette = 0;
  private suddenDeathAnnounced = false;
  private confettiTimer = 0;

  // Dynamic Power-ups & Rooftop Chaos Events
  private nextPowerUpTimer = 9.5;
  private nextChaosTimer = 17.5;
  private activeWindTimer = 0;
  private windWarnTimer = 0;
  private windDirX = 0;
  private windDirZ = 0;
  private chaosEventText: string | null = null;

  private readonly keys = new Set<string>();
  private mousePunchHeld = false;
  private mouseGrabHeld = false;
  private queuedPunchPress = false;
  private queuedThrowPress = false;
  private queuedJumpPress = false;
  private queuedGuardPress = false;
  private queuedUltimatePress = false;
  private queuedWiggleTap = false;

  private readonly camTarget = new THREE.Vector3(0, 0.9, 0.5);
  private readonly camPos = new THREE.Vector3(0, 11.4, 16.2);
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpPunchPos = new THREE.Vector3();
  private readonly tmpCarryEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpCarryQuat = new THREE.Quaternion();

  private readonly onHudUpdate: (snapshot: RoundHudSnapshot) => void;
  private readonly onHitPopup: (popup: HitPopupEvent) => void;

  constructor(
    canvas: HTMLCanvasElement,
    assets: LoadedGameAssets,
    onHudUpdate: (snapshot: RoundHudSnapshot) => void,
    onHitPopup: (popup: HitPopupEvent) => void,
  ) {
    this.canvas = canvas;
    this.assets = assets;
    this.onHudUpdate = onHudUpdate;
    this.onHitPopup = onHitPopup;

    try {
      const saved = Number(window.localStorage.getItem(BEST_STREAK_STORAGE_KEY) || '0');
      if (Number.isFinite(saved) && saved > 0) this.bestKoStreak = saved;
    } catch {
      // Ignore storage errors in restricted contexts
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      39,
      window.innerWidth / window.innerHeight,
      0.5,
      180,
    );
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    this.env = createEnvironment(this.scene, this.renderer);
    this.particles = new Particles(this.scene);

    this.activeRoster = this.buildRoster();
    for (const cfg of this.activeRoster) {
      this.wins.set(cfg.id, 0);
    }

    this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
    this.buildRoundEntities();
    this.bindEvents();
    this.emitHud();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private buildRoster(): FighterConfig[] {
    const pCol =
      PLAYER_COLOR_OPTIONS.find((c) => c.key === this.playerColorKey) ?? PLAYER_COLOR_OPTIONS[0];
    const botPool = PLAYER_COLOR_OPTIONS.filter((c) => c.key !== pCol.key);

    if (this.gameMode === 'duel') {
      const bossCol = botPool[0] ?? PLAYER_COLOR_OPTIONS[1];
      return [
        {
          id: 0,
          name: 'YOU',
          roleLabel: `SUMO ${pCol.label.toUpperCase()} • KAMU`,
          badgeEmoji: pCol.badgeEmoji,
          color: pCol.color,
          mawashiColor: pCol.mawashiColor,
          skinTint: 0xffffff,
          cssColor: pCol.cssColor,
          isPlayer: true,
          spawnX: -2.4,
          spawnZ: 1.0,
          visualScale: 1.05,
        },
        {
          id: 1,
          name: 'YOKOZUNA',
          roleLabel: 'JUARA BOT • DUEL 1v1',
          badgeEmoji: bossCol.badgeEmoji,
          color: bossCol.color,
          mawashiColor: bossCol.mawashiColor,
          skinTint: 0xf4dfd2,
          cssColor: bossCol.cssColor,
          isPlayer: false,
          spawnX: 2.4,
          spawnZ: 1.0,
          visualScale: 1.1,
          aiStyle: 'brawler',
        },
      ];
    }

    const b1 = botPool[0] ?? PLAYER_COLOR_OPTIONS[1];
    const b2 = botPool[1] ?? PLAYER_COLOR_OPTIONS[4];
    const b3 = botPool[2] ?? PLAYER_COLOR_OPTIONS[2];

    return [
      {
        id: 0,
        name: 'YOU',
        roleLabel: `SUMO ${pCol.label.toUpperCase()} • KAMU`,
        badgeEmoji: pCol.badgeEmoji,
        color: pCol.color,
        mawashiColor: pCol.mawashiColor,
        skinTint: 0xffffff,
        cssColor: pCol.cssColor,
        isPlayer: true,
        spawnX: -2.65,
        spawnZ: 1.75,
        visualScale: 1.04,
      },
      {
        id: 1,
        name: 'TAKOYAKI',
        roleLabel: `SUMO ${b1.label.toUpperCase()} • BOT`,
        badgeEmoji: b1.badgeEmoji,
        color: b1.color,
        mawashiColor: b1.mawashiColor,
        skinTint: 0xf4dfd2,
        cssColor: b1.cssColor,
        isPlayer: false,
        spawnX: 2.65,
        spawnZ: -0.65,
        visualScale: 1.07,
        aiStyle: 'brawler',
      },
      {
        id: 2,
        name: 'WASABI',
        roleLabel: `SUMO ${b2.label.toUpperCase()} • BOT`,
        badgeEmoji: b2.badgeEmoji,
        color: b2.color,
        mawashiColor: b2.mawashiColor,
        skinTint: 0xfbeee4,
        cssColor: b2.cssColor,
        isPlayer: false,
        spawnX: -2.65,
        spawnZ: -0.65,
        visualScale: 1.01,
        aiStyle: 'opportunist',
      },
      {
        id: 3,
        name: 'MOCHI',
        roleLabel: `SUMO ${b3.label.toUpperCase()} • BOT`,
        badgeEmoji: b3.badgeEmoji,
        color: b3.color,
        mawashiColor: b3.mawashiColor,
        skinTint: 0xf8e5d6,
        cssColor: b3.cssColor,
        isPlayer: false,
        spawnX: 2.65,
        spawnZ: 1.75,
        visualScale: 1.05,
        aiStyle: 'aggressive',
      },
    ];
  }

  public startGame(): void {
    this.sound.unlock();
    this.roundNumber = 1;
    this.playerKoStreak = 0;
    this.wins.clear();
    this.activeRoster = this.buildRoster();
    for (const cfg of this.activeRoster) {
      this.wins.set(cfg.id, 0);
    }
    this.resetRound(true);
  }

  public restartMatch(): void {
    this.startGame();
  }

  public returnToTitle(): void {
    this.sound.unlock();
    this.sound.stopCharge();
    this.clearRoundEntities();
    this.activeRoster = this.buildRoster();
    this.wins.clear();
    for (const cfg of this.activeRoster) {
      this.wins.set(cfg.id, 0);
    }
    this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
    this.env.setSuddenDeath(false);
    this.env.setWind(0, 0);
    this.phase = 'title';
    this.countdownText = null;
    this.eventFeed = null;
    this.chaosEventText = null;
    this.playerHitVignette = 0;
    this.buildRoundEntities();
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.sound.stopCharge();
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.lastTime = performance.now();
      this.emitHud();
    }
  }

  public nextRound(): void {
    this.sound.unlock();
    if (this.phase === 'matchOver') {
      this.restartMatch();
      return;
    }
    this.roundNumber += 1;
    this.resetRound(true);
  }

  public resetRound(withCountdown = true): void {
    this.sound.unlock();
    this.sound.stopCharge();
    this.clearRoundEntities();

    this.activeRoster = this.buildRoster();
    this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
    this.botAI.reset();
    this.env.setSuddenDeath(false);
    this.env.setWind(0, 0);

    this.elapsedRoundTime = 0;
    this.accumulator = 0;
    this.hudEmitTimer = 0;
    this.hitstopTimer = 0;
    this.slowMoTimer = 0;
    this.shakeIntensity = 0;
    this.fovKick = 0;
    this.winnerName = null;
    this.winnerColor = null;
    this.winnerIsPlayer = false;
    this.eventFeed = null;
    this.eventFeedTimer = 0;
    this.chaosEventText = null;
    this.playerCombo = 0;
    this.playerComboTimer = 0;
    this.roundPlayerKos = 0;
    this.roundMaxCombo = 0;
    this.roundParries = 0;
    this.playerHitVignette = 0;
    this.suddenDeathAnnounced = false;
    this.confettiTimer = 0;

    this.nextPowerUpTimer = 8.5 + Math.random() * 3.0;
    this.nextChaosTimer = 17.0 + Math.random() * 4.0;
    this.activeWindTimer = 0;
    this.windWarnTimer = 0;
    this.windDirX = 0;
    this.windDirZ = 0;

    this.queuedPunchPress = false;
    this.queuedThrowPress = false;
    this.queuedJumpPress = false;
    this.queuedGuardPress = false;
    this.queuedUltimatePress = false;
    this.queuedWiggleTap = false;

    this.buildRoundEntities();

    if (withCountdown) {
      this.phase = 'countdown';
      this.countdownTimer = 1.85;
      this.countdownStage = 3;
      this.countdownText = '3';
      this.sound.playCountdownTick(false);
    } else {
      this.phase = 'playing';
      this.countdownText = null;
      this.sound.playTaikoStart();
      this.showEventFeed(`🥁 RONDE ${this.roundNumber} — HAKKEYOI!`, 2.0);
    }
    this.emitHud();
  }

  private clearRoundEntities(): void {
    for (const grabberId of [...this.activeGrabs.keys()]) {
      this.releaseGrab(grabberId);
    }
    for (const f of this.fighters) f.dispose();
    this.fighters = [];
    if (this.arena) this.arena.dispose();
    if (this.world) this.world.free();
  }

  private showEventFeed(text: string, duration = 2.6): void {
    this.eventFeed = text;
    this.eventFeedTimer = duration;
    this.emitHud();
  }

  public setFloppiness(key: FloppinessKey): void {
    this.floppinessKey = key;
  }

  public syncHud(): void {
    this.emitHud();
  }

  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;
    if (this.phase === 'title') {
      this.rebuildTitlePreview();
    }
    this.emitHud();
  }

  public setDifficulty(diff: DifficultyKey): void {
    this.difficulty = diff;
    this.emitHud();
  }

  public setPlayerColor(key: PlayerColorKey): void {
    this.playerColorKey = key;
    if (this.phase === 'title') {
      this.rebuildTitlePreview();
    }
    this.emitHud();
  }

  private rebuildTitlePreview(): void {
    this.clearRoundEntities();
    this.activeRoster = this.buildRoster();
    this.wins.clear();
    for (const cfg of this.activeRoster) {
      this.wins.set(cfg.id, 0);
    }
    this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
    this.buildRoundEntities();
  }

  public toggleMute(): boolean {
    this.sound.unlock();
    const next = !this.sound.isMuted();
    this.sound.setMuted(next);
    return next;
  }

  private buildRoundEntities(): void {
    this.arena = new Arena(this.scene, this.world, this.assets.rooftopGltf.scene);
    this.fighters = this.activeRoster.map(
      (cfg) => new RagdollFighter(this.scene, this.world, cfg, this.assets.sumoGltf.scene),
    );
    this.knownAlive.clear();
    for (const f of this.fighters) {
      this.knownAlive.add(f.config.id);
    }
  }

  private emitWorldPopup(
    wx: number,
    wy: number,
    wz: number,
    text: string,
    color: string,
    opts?: { subtext?: string; scale?: number; isCrit?: boolean },
  ): void {
    this.tmpProj.set(wx, wy, wz).project(this.camera);
    if (this.tmpProj.z > 1) return;
    const screenX = (this.tmpProj.x * 0.5 + 0.5) * window.innerWidth;
    const screenY = (-this.tmpProj.y * 0.5 + 0.5) * window.innerHeight;
    this.onHitPopup({
      text,
      subtext: opts?.subtext,
      screenX,
      screenY,
      color,
      scale: opts?.scale ?? 1,
      isCrit: opts?.isCrit ?? false,
    });
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.canvas.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
  }

  private readonly handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'Escape' && (this.phase === 'playing' || this.phase === 'paused')) {
        this.togglePause();
        return;
      }

      const player = this.fighters[0];
      if (code === 'KeyR' && this.phase !== 'title' && this.phase !== 'paused') {
        this.resetRound(true);
        return;
      }
      if (
        (code === 'Space' || code === 'Enter') &&
        (this.phase === 'roundOver' || this.phase === 'matchOver')
      ) {
        this.nextRound();
        return;
      }

      if (player && this.phase === 'playing') {
        // Wiggle escape when stunned or caught
        if (
          (player.stunTimer > 0 || player.isBeingGrabbed || player.isBeingCarried) &&
          (code === 'Space' ||
            code === 'KeyW' ||
            code === 'KeyA' ||
            code === 'KeyS' ||
            code === 'KeyD' ||
            code === 'KeyJ' ||
            code === 'KeyF' ||
            code.startsWith('Arrow'))
        ) {
          this.queuedWiggleTap = true;
        }

        // Punch / Throw
        if (code === 'KeyJ') {
          this.sound.unlock();
          if (player.isGrabbing) {
            this.queuedThrowPress = true;
          } else {
            this.queuedPunchPress = true;
          }
        } else if (code === 'KeyF') {
          // Guard & Perfect Parry!
          this.sound.unlock();
          this.queuedGuardPress = true;
        } else if (code === 'KeyQ' || code === 'KeyX') {
          this.sound.unlock();
          if (player.isGrabbing) {
            this.queuedThrowPress = true;
          } else {
            this.queuedUltimatePress = true;
          }
        } else if (code === 'Space' && player.isGrabbing) {
          this.sound.unlock();
          this.queuedThrowPress = true;
        } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyC') {
          this.sound.unlock();
          this.queuedJumpPress = true;
        }
      }
    }

    this.keys.add(code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    if (this.phase !== 'playing') return;
    this.sound.unlock();
    const player = this.fighters[0];

    if (e.button === 0) {
      this.mousePunchHeld = true;
      if (player && (player.stunTimer > 0 || player.isBeingGrabbed || player.isBeingCarried)) {
        this.queuedWiggleTap = true;
      }
      if (player?.isGrabbing) {
        this.queuedThrowPress = true;
      } else {
        this.queuedPunchPress = true;
      }
    } else if (e.button === 2) {
      this.mouseGrabHeld = true;
    } else if (e.button === 1) {
      e.preventDefault();
      this.queuedUltimatePress = true;
    }
  };

  private readonly handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mousePunchHeld = false;
    else if (e.button === 2) this.mouseGrabHeld = false;
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readPlayerInput(): InputState {
    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ += 1;

    const punchJustPressed = this.queuedPunchPress;
    const throwPressed = this.queuedThrowPress;
    const jumpJustPressed = this.queuedJumpPress;
    const guardJustPressed = this.queuedGuardPress;
    const ultimatePressed = this.queuedUltimatePress;
    const wiggleTap = this.queuedWiggleTap;

    this.queuedPunchPress = false;
    this.queuedThrowPress = false;
    this.queuedJumpPress = false;
    this.queuedGuardPress = false;
    this.queuedUltimatePress = false;
    this.queuedWiggleTap = false;

    const player = this.fighters[0];
    const isGrabbing = player?.isGrabbing ?? false;

    return {
      moveX,
      moveZ,
      punchHeld: !isGrabbing && (this.mousePunchHeld || this.keys.has('KeyJ')),
      punchJustPressed,
      grabHeld: this.mouseGrabHeld || this.keys.has('KeyE') || this.keys.has('KeyK'),
      throwPressed,
      dashHeld: !isGrabbing && this.keys.has('Space'),
      jumpJustPressed,
      guardHeld: !isGrabbing && this.keys.has('KeyF'),
      guardJustPressed,
      ultimatePressed,
      wiggleTap,
    };
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.phase === 'paused') {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.env.update(rawDt);

    if (this.playerHitVignette > 0) {
      this.playerHitVignette = Math.max(0, this.playerHitVignette - rawDt * 2.4);
    }

    if (this.phase === 'title') {
      for (const f of this.fighters) {
        f.syncVisuals(rawDt, 1.0);
      }
      this.updateCamera(rawDt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // Crisp 3-2-1 HAKKEYOI! countdown before live brawl
    if (this.phase === 'countdown') {
      this.countdownTimer -= rawDt;
      const nextStage = this.countdownTimer > 1.2 ? 3 : this.countdownTimer > 0.6 ? 2 : this.countdownTimer > 0.15 ? 1 : 0;
      if (nextStage !== this.countdownStage) {
        this.countdownStage = nextStage;
        if (nextStage === 2) {
          this.countdownText = '2';
          this.sound.playCountdownTick(false);
        } else if (nextStage === 1) {
          this.countdownText = '1';
          this.sound.playCountdownTick(false);
        } else if (nextStage === 0) {
          this.countdownText = 'HAKKEYOI!!';
          this.sound.playCountdownTick(true);
          this.shakeIntensity = 0.16;
        }
        this.emitHud();
      }
      if (this.countdownTimer <= -0.25) {
        this.phase = 'playing';
        this.countdownText = null;
        this.showEventFeed(`🥁 RONDE ${this.roundNumber} — DORONG LAWAN KELUAR ATAP!`, 2.2);
        this.emitHud();
      }
      for (const f of this.fighters) {
        f.syncVisuals(rawDt, 1.0);
      }
      this.updateCamera(rawDt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      this.particles.update(rawDt * 0.25);
      this.updateCamera(rawDt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    let timeScale = 1;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - rawDt);
      timeScale = 0.35;
    }

    const simDt = rawDt * timeScale;
    this.accumulator = Math.min(0.1, this.accumulator + simDt);

    while (this.accumulator >= FIXED_DT) {
      this.stepSimulation(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }

    const alpha = this.accumulator / FIXED_DT;
    for (const f of this.fighters) {
      f.syncVisuals(simDt, alpha);
    }
    this.particles.update(simDt);
    this.updateCamera(rawDt);
    this.renderer.render(this.scene, this.camera);

    this.hudEmitTimer += rawDt;
    if (this.hudEmitTimer >= HUD_EMIT_INTERVAL) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }
  };

  private stepSimulation(dt: number): void {
    const baseFlop = FLOPPINESS_PRESETS[this.floppinessKey];
    const isSuddenDeath = this.elapsedRoundTime >= ROUND_DURATION;
    const floppiness = isSuddenDeath
      ? { ...baseFlop, knockbackMult: baseFlop.knockbackMult * 1.52 }
      : baseFlop;

    if (this.phase === 'playing') {
      this.elapsedRoundTime += dt;
      if (isSuddenDeath && !this.suddenDeathAnnounced) {
        this.suddenDeathAnnounced = true;
        this.env.setSuddenDeath(true);
        this.sound.playTaikoStart();
        this.showEventFeed('🔥 SUDDEN DEATH! KNOCKBACK 1.5× & CHAOS MAKSIMAL!', 3.2);
      }

      if (this.playerComboTimer > 0) {
        this.playerComboTimer = Math.max(0, this.playerComboTimer - dt);
        if (this.playerComboTimer <= 0) {
          this.playerCombo = 0;
        }
      }

      const explosions = this.arena.update(dt, this.elapsedRoundTime);
      for (const exp of explosions) {
        this.handleBarrelExplosion(exp.x, exp.y, exp.z, floppiness);
      }

      this.stepPowerUpsAndChaos(dt, isSuddenDeath);
    } else if (this.phase === 'roundOver' || this.phase === 'matchOver') {
      this.arena.update(dt, this.elapsedRoundTime);
      // Celebratory confetti pops around winner!
      if (this.confettiTimer > 0) {
        this.confettiTimer -= dt;
      } else {
        const winner = this.fighters.find((f) => f.alive && f.isCelebrating);
        if (winner) {
          const wp = winner.pelvis.translation();
          this.particles.spawnConfetti(wp.x, wp.y + 0.6, wp.z);
          this.confettiTimer = this.phase === 'matchOver' ? 0.55 : 1.1;
        }
      }
    }

    if (this.eventFeedTimer > 0) {
      this.eventFeedTimer = Math.max(0, this.eventFeedTimer - dt);
      if (this.eventFeedTimer <= 0) {
        this.eventFeed = null;
      }
    }

    // Natural opponent head look-at tracking + apply active rooftop wind force!
    for (const fighter of this.fighters) {
      if (!fighter.alive) continue;
      fighter.externalWindX = this.activeWindTimer > 0 ? this.windDirX : 0;
      fighter.externalWindZ = this.activeWindTimer > 0 ? this.windDirZ : 0;

      const fp = fighter.pelvis.translation();
      let bestDistSq = Infinity;
      let targetYaw = fighter.facingYaw;
      for (const other of this.fighters) {
        if (other === fighter || !other.alive) continue;
        const op = other.pelvis.translation();
        const dx = op.x - fp.x;
        const dz = op.z - fp.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq && dSq > 0.04) {
          bestDistSq = dSq;
          targetYaw = Math.atan2(dx, dz);
        }
      }
      if (bestDistSq < Infinity) {
        let diff = ((targetYaw - fighter.facingYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        fighter.lookYawOffset = THREE.MathUtils.clamp(diff * 0.55, -0.42, 0.42);
      } else {
        fighter.lookYawOffset = 0;
      }
    }

    const frameInputs = new Map<number, InputState>();
    for (const fighter of this.fighters) {
      if (!fighter.alive) continue;
      let input: InputState;
      if (this.phase === 'roundOver' || this.phase === 'matchOver') {
        input = {
          moveX: 0,
          moveZ: 0,
          punchHeld: false,
          punchJustPressed: false,
          grabHeld: false,
          throwPressed: false,
          dashHeld: false,
          jumpJustPressed: false,
          guardHeld: false,
          guardJustPressed: false,
          ultimatePressed: false,
          wiggleTap: false,
        };
      } else if (fighter.config.isPlayer) {
        input = this.readPlayerInput();
      } else {
        input = this.botAI.think(fighter, this.fighters, this.arena, dt, this.difficulty);
      }

      frameInputs.set(fighter.config.id, input);
      fighter.stepPhysics(dt, input, floppiness, this.arena, this.sound, this.particles);

      // Check if fighter just slammed down their Yokozuna SHIKO STOMP Ultimate!
      if (this.phase === 'playing' && fighter.consumeShikoImpact()) {
        this.executeShikoShockwave(fighter, floppiness);
      }
    }

    if (this.phase === 'playing') {
      if (this.bellyBounceCooldown > 0) {
        this.bellyBounceCooldown = Math.max(0, this.bellyBounceCooldown - dt);
      }
      for (const fighter of this.fighters) {
        if (!fighter.alive) continue;
        const input = frameInputs.get(fighter.config.id);
        if (!input) continue;
        this.updateGrabAndThrow(fighter, input, frameInputs, floppiness, dt);
      }

      this.stepActiveCarryPhysics(dt);
      this.handlePunchCollisions(floppiness);
      this.handleDashCollisions(floppiness);
      this.handleBellyBounces();
      this.handleThrownBowling(floppiness);
      this.handlePowerUpPickups();
      this.checkRoundOutcome();
    }

    for (const f of this.fighters) {
      f.capturePrevTransforms();
    }
    this.world.step();
    for (const f of this.fighters) {
      f.captureCurrTransforms();
    }
  }

  private stepPowerUpsAndChaos(dt: number, isSuddenDeath: boolean): void {
    // 1. Periodic Power-Up sky drops!
    this.nextPowerUpTimer -= dt;
    if (this.nextPowerUpTimer <= 0) {
      this.nextPowerUpTimer = isSuddenDeath ? 7.5 + Math.random() * 3.0 : 12.5 + Math.random() * 4.5;
      if (this.arena.getActivePowerUps().length < 2) {
        const types: PowerUpType[] = ['giant', 'spicy', 'rage', 'iron'];
        const chosen = types[Math.floor(Math.random() * types.length)];
        const px = (Math.random() - 0.5) * 9.5;
        const pz = -1.2 + Math.random() * 6.4;
        this.arena.spawnPowerUp(chosen, px, pz);
        this.showEventFeed(`✨ ${POWERUP_META[chosen].label} JATUH DI ATAP!`, 2.6);
      }
    }

    // 2. Wind Gust Warning -> Active Gust
    if (this.windWarnTimer > 0) {
      this.windWarnTimer -= dt;
      if (this.windWarnTimer <= 0) {
        this.activeWindTimer = 6.5;
        this.env.setWind(this.windDirX, this.windDirZ);
        this.sound.playWindGust();
        const dirLabel =
          this.windDirX > 10 ? 'KE KANAN ➡️' : this.windDirX < -10 ? 'KE KIRI ⬅️' : 'KE DEPAN ⬇️';
        this.chaosEventText = `🌪️ ANGIN TOPAN ${dirLabel}! TEKAN F UNTUK BERTAHAN!`;
      }
    } else if (this.activeWindTimer > 0) {
      this.activeWindTimer -= dt;
      if (this.activeWindTimer <= 0) {
        this.windDirX = 0;
        this.windDirZ = 0;
        this.env.setWind(0, 0);
        this.chaosEventText = null;
      }
    }

    // 3. Trigger periodic Rooftop Chaos Events (Wind Gust OR Exploding Chaos Barrels!)
    this.nextChaosTimer -= dt;
    if (this.nextChaosTimer <= 0 && this.activeWindTimer <= 0 && this.windWarnTimer <= 0) {
      this.nextChaosTimer = isSuddenDeath ? 12.0 + Math.random() * 4.0 : 18.0 + Math.random() * 5.0;
      if (Math.random() < 0.5) {
        // ANGIN TOPAN ATAP!
        const roll = Math.random();
        if (roll < 0.36) {
          this.windDirX = 0;
          this.windDirZ = 22.0; // blows toward massive open front drop-off!
        } else if (roll < 0.68) {
          this.windDirX = 22.0;
          this.windDirZ = 6.0;
        } else {
          this.windDirX = -22.0;
          this.windDirZ = 6.0;
        }
        this.windWarnTimer = 2.0;
        this.chaosEventText = '⚠️ AWAS! ANGIN TOPAN ATAP AKAN MENERJANG!';
        this.sound.playTileWarn();
        this.emitHud();
      } else {
        // TONG MELEDAK!
        const count = isSuddenDeath ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const bx = (Math.random() - 0.5) * 8.5;
          const bz = -0.6 + Math.random() * 5.2;
          this.arena.spawnChaosBarrel(bx, bz);
        }
        this.showEventFeed('💣 TONG MELEDAK JATUH! PUKUL KE ARAH LAWAN!', 3.0);
        this.sound.playTileWarn();
      }
    }
  }

  private handlePowerUpPickups(): void {
    const active = this.arena.getActivePowerUps();
    if (active.length === 0) return;

    for (const pu of [...active]) {
      if (pu.age < 0.4) continue;
      for (const f of this.fighters) {
        if (!f.alive || f.isBeingCarried) continue;
        const fp = f.pelvis.translation();
        if (Math.hypot(fp.x - pu.x, fp.z - pu.z) < 1.32 && Math.abs(fp.y - 0.75) < 1.5) {
          const taken = this.arena.consumePowerUp(pu.id);
          if (!taken) break;
          f.applyPowerUp(taken.type);
          const meta = POWERUP_META[taken.type];
          this.sound.playPowerUp();
          this.particles.spawnPowerUpPickup(fp.x, fp.y + 0.4, fp.z, meta.hex);
          this.emitWorldPopup(fp.x, fp.y + 1.5, fp.z, meta.popup, meta.color, {
            scale: 1.25,
            isCrit: true,
          });
          this.showEventFeed(`${f.config.badgeEmoji} ${f.config.name} DAPAT ${meta.label}!`, 2.4);
          if (f.config.isPlayer) {
            this.fovKick = Math.max(this.fovKick, 1.8);
          }
          this.emitHud();
          break;
        }
      }
    }
  }

  private executeShikoShockwave(
    caster: RagdollFighter,
    floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey],
  ): void {
    const cp = caster.pelvis.translation();
    this.sound.playShikoStomp();
    this.particles.spawnShikoWave(cp.x, Math.max(0.05, cp.y - 0.65), cp.z, caster.config.color);
    this.emitWorldPopup(cp.x, cp.y + 1.65, cp.z, 'GEMPA SHIKO!! 🌊', '#fde047', {
      scale: 1.45,
      isCrit: true,
    });
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.46);
    this.fovKick = Math.max(this.fovKick, 3.2);
    if (caster.config.isPlayer) {
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.065);
    }

    // Knock nearby barrels away too!
    this.arena.knockNearbyBarrels(cp.x, cp.y, cp.z, Math.sin(caster.facingYaw), Math.cos(caster.facingYaw), 12);

    const radius = 5.6;
    for (const target of this.fighters) {
      if (target === caster || !target.alive) continue;
      const tp = target.pelvis.translation();
      const dx = tp.x - cp.x;
      const dz = tp.z - cp.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      if (dist > radius) continue;

      const falloff = 1 - (dist / radius) * 0.45;
      const nx = dx / dist;
      const nz = dz / dist;
      this.releaseGrabsInvolving(target.config.id);
      target.recordAttacker(caster.config.id);
      const outcome = target.receiveExplosionOrShiko(
        nx,
        nz,
        1.18 * falloff,
        4.4 * falloff,
        floppiness,
      );

      if (outcome === 'parry') {
        this.sound.playParry();
        this.particles.spawnGuardSpark(tp.x, tp.y + 0.5, tp.z, true);
        this.emitWorldPopup(tp.x, tp.y + 1.5, tp.z, 'PARRY!! ⚡', '#fde047', { scale: 1.3, isCrit: true });
        if (target.config.isPlayer) this.roundParries++;
      } else {
        this.particles.spawnPunchHit(tp.x, tp.y + 0.6, tp.z, 0xfacc15, true, nx, nz);
        if (target.config.isPlayer) {
          this.playerHitVignette = Math.max(this.playerHitVignette, 0.85);
        }
        if (caster.config.isPlayer) {
          this.registerPlayerComboHit();
        }
      }
    }
    this.emitHud();
  }

  private handleBarrelExplosion(
    ex: number,
    ey: number,
    ez: number,
    floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey],
  ): void {
    this.sound.playExplosion();
    this.particles.spawnExplosion(ex, ey, ez);
    this.emitWorldPopup(ex, ey + 1.4, ez, 'BOOM!! 💣', '#fb923c', { scale: 1.45, isCrit: true });
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.44);
    this.fovKick = Math.max(this.fovKick, 2.6);

    const blastRadius = 5.4;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const fp = f.pelvis.translation();
      const dx = fp.x - ex;
      const dz = fp.z - ez;
      const dist = Math.hypot(dx, dz) || 0.001;
      if (dist > blastRadius) continue;

      const falloff = 1 - (dist / blastRadius) * 0.42;
      const nx = dx / dist;
      const nz = dz / dist;
      this.releaseGrabsInvolving(f.config.id);
      const outcome = f.receiveExplosionOrShiko(nx, nz, 1.25 * falloff, 4.8 * falloff, floppiness);
      if (outcome !== 'parry' && f.config.isPlayer) {
        this.playerHitVignette = Math.max(this.playerHitVignette, 0.92);
      }
      if (outcome === 'parry') {
        this.sound.playParry();
        this.emitWorldPopup(fp.x, fp.y + 1.4, fp.z, 'PARRY BOM!! ⚡', '#fde047', {
          scale: 1.35,
          isCrit: true,
        });
        if (f.config.isPlayer) this.roundParries++;
      }
    }
  }

  private registerPlayerComboHit(): void {
    this.playerCombo += 1;
    this.playerComboTimer = 2.65;
    if (this.playerCombo > this.roundMaxCombo) {
      this.roundMaxCombo = this.playerCombo;
    }
  }

  /**
   * Heavy Sumo chest-to-chest jostle shove (strictly grounded horizontal push, ZERO balloon pop!).
   */
  private handleBellyBounces(): void {
    if (this.bellyBounceCooldown > 0) return;

    for (let i = 0; i < this.fighters.length; i++) {
      const a = this.fighters[i];
      if (!a.alive || !a.grounded || a.isGrabbing || a.isBeingGrabbed || a.stunTimer > 0) continue;
      const ap = a.torso.translation();
      const av = a.pelvis.linvel();

      for (let j = i + 1; j < this.fighters.length; j++) {
        const b = this.fighters[j];
        if (!b.alive || !b.grounded || b.isGrabbing || b.isBeingGrabbed || b.stunTimer > 0) continue;
        const bp = b.torso.translation();
        const dx = bp.x - ap.x;
        const dz = bp.z - ap.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.05 || dist > 0.86) continue;

        const bv = b.pelvis.linvel();
        const nx = dx / dist;
        const nz = dz / dist;
        const approachSpeed = (av.x - bv.x) * nx + (av.z - bv.z) * nz;
        if (approachSpeed < 2.6) continue;

        const shove = Math.min(3.6, approachSpeed * 0.82);
        a.pelvis.applyImpulse({ x: -nx * shove, y: 0, z: -nz * shove }, true);
        b.pelvis.applyImpulse({ x: nx * shove, y: 0, z: nz * shove }, true);
        a.torso.applyImpulse({ x: -nx * shove * 0.45, y: 0, z: -nz * shove * 0.45 }, true);
        b.torso.applyImpulse({ x: nx * shove * 0.45, y: 0, z: nz * shove * 0.45 }, true);
        a.triggerSquash(0.08);
        b.triggerSquash(0.08);
        this.sound.playBodyThud(0.32);
        this.particles.spawnDust((ap.x + bp.x) * 0.5, (ap.y + bp.y) * 0.5, (ap.z + bp.z) * 0.5, 2);
        this.bellyBounceCooldown = 0.28;
        return;
      }
    }
  }

  /**
   * Handles active punch strike hit detection with multi-layered hit VFX, popups, parry & guard!
   */
  private handlePunchCollisions(floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey]): void {
    for (let i = 0; i < this.fighters.length; i++) {
      const a = this.fighters[i];
      if (!a.isPunchHitWindowActive()) continue;

      const at = a.torso.translation();
      const fistPos = a.getActivePunchWorldPos(this.tmpPunchPos);
      const fwdX = Math.sin(a.facingYaw);
      const fwdZ = Math.cos(a.facingYaw);

      // Let players & bots punch explosive barrels toward rivals!
      if (!a.punchHitSet.has(-99)) {
        const hitBarrel = this.arena.knockNearbyBarrels(
          fistPos.x,
          fistPos.y,
          fistPos.z,
          fwdX,
          fwdZ,
          a.punchIsHeavy ? 14 : 9,
        );
        if (hitBarrel) {
          a.punchHitSet.add(-99);
          this.sound.playPunchHit(a.punchIsHeavy, false);
          this.particles.spawnPunchHit(fistPos.x, fistPos.y, fistPos.z, 0xf97316, true, fwdX, fwdZ);
        }
      }

      const rangeBoost = a.activeBuff === 'giant' ? 1.24 : 1.0;

      for (let j = 0; j < this.fighters.length; j++) {
        if (i === j) continue;
        const b = this.fighters[j];
        if (!b.alive || a.punchHitSet.has(b.config.id)) continue;

        const bt = b.torso.translation();
        const bh = b.head.translation();
        const bx = (bt.x + bh.x) * 0.5;
        const by = (bt.y + bh.y) * 0.5;
        const bz = (bt.z + bh.z) * 0.5;

        const fistDist = Math.hypot(bx - fistPos.x, by - fistPos.y, bz - fistPos.z);
        const dx = bt.x - at.x;
        const dy = bt.y - at.y;
        const dz = bt.z - at.z;
        const horizDist = Math.hypot(dx, dz) || 0.001;
        const dotFwd = (dx * fwdX + dz * fwdZ) / horizDist;

        const inFistSphere = fistDist < (a.punchIsHeavy ? 1.12 : 0.98) * rangeBoost;
        const inForwardCone =
          horizDist < (a.punchIsHeavy ? 1.68 : 1.52) * rangeBoost &&
          Math.abs(dy) < 1.3 * rangeBoost &&
          dotFwd > 0.24;

        if (!inFistSphere && !inForwardCone) continue;

        a.punchHitSet.add(b.config.id);

        const nx = dx / horizDist;
        const nz = dz / horizDist;
        const impactX = (fistPos.x + bx) * 0.5;
        const impactY = (fistPos.y + by) * 0.5 + 0.1;
        const impactZ = (fistPos.z + bz) * 0.5;
        const playerInvolved = a.config.isPlayer || b.config.isPlayer;

        const effectivePower = a.punchPower * a.getAttackPowerMultiplier();
        const outcome = b.receivePunchHit(
          nx,
          nz,
          effectivePower,
          a.punchIsHeavy,
          floppiness,
          a.punchVariant,
        );

        // --- OUTCOME 1: PERFECT PARRY!! ---
        if (outcome === 'parry') {
          a.receiveParryRecoil(-nx, -nz, floppiness);
          this.sound.playParry();
          this.particles.spawnGuardSpark(impactX, impactY, impactZ, true);
          this.emitWorldPopup(impactX, impactY + 0.85, impactZ, 'PARRY!! ⚡', '#fde047', {
            subtext: 'COUNTER!',
            scale: 1.38,
            isCrit: true,
          });
          if (playerInvolved) {
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.072);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
            this.fovKick = Math.max(this.fovKick, 2.8);
          }
          if (b.config.isPlayer) {
            this.roundParries += 1;
            this.showEventFeed('⚡ PERFECT PARRY! LAWAN OLENG!', 1.8);
          }
          this.emitHud();
          continue;
        }

        // --- OUTCOME 2: GUARDED BLOCK ---
        if (outcome === 'guard') {
          a.pelvis.applyImpulse({ x: -nx * 2.2, y: 0, z: -nz * 2.2 }, true);
          this.sound.playGuardBlock();
          this.particles.spawnGuardSpark(impactX, impactY, impactZ, false);
          this.emitWorldPopup(impactX, impactY + 0.7, impactZ, 'TANGKIS! 🛡️', '#93c5fd', {
            scale: 1.0,
          });
          if (playerInvolved) {
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.09);
          }
          continue;
        }

        // --- OUTCOME 3: CLEAN HIT OR KNOCKDOWN! ---
        const causedKO = outcome === 'knockdown';
        this.releaseGrabsInvolving(b.config.id);
        b.recordAttacker(a.config.id);
        a.addRage(causedKO ? 0.24 : a.punchIsHeavy ? 0.22 : 0.14);

        // Grounded physical recoil on attacker
        a.pelvis.applyImpulse({ x: -nx * 1.1, y: 0, z: -nz * 1.1 }, true);
        a.triggerSquash(a.punchIsHeavy ? 0.11 : 0.065);

        this.sound.playPunchHit(a.punchIsHeavy, causedKO);
        this.particles.spawnPunchHit(
          impactX,
          impactY,
          impactZ,
          causedKO ? 0xfacc15 : a.config.color,
          a.punchIsHeavy || causedKO,
          nx,
          nz,
        );

        // Bouncy comic hit text right over the point of impact!
        if (a.config.isPlayer) {
          this.registerPlayerComboHit();
        }
        const comboSub =
          a.config.isPlayer && this.playerCombo >= 2 ? `${this.playerCombo}× COMBO!` : undefined;

        if (causedKO) {
          this.emitWorldPopup(
            impactX,
            impactY + 0.95,
            impactZ,
            a.punchIsHeavy ? 'JEGER!! 💥' : 'PUSING!! 💫',
            '#fde047',
            { subtext: comboSub ?? 'KNOCKDOWN!', scale: 1.38, isCrit: true },
          );
        } else if (a.punchVariant === 'tsuppari') {
          this.emitWorldPopup(impactX, impactY + 0.8, impactZ, 'TSUPPARI!!', '#fb923c', {
            subtext: comboSub,
            scale: 1.22,
            isCrit: true,
          });
        } else if (a.punchVariant === 'uppercut') {
          this.emitWorldPopup(impactX, impactY + 0.8, impactZ, 'DUG! ▲', '#fef08a', {
            subtext: comboSub,
            scale: 1.12,
          });
        } else {
          const lightWords = ['PLAK!', 'DUK!', 'BUK!'];
          const word = lightWords[Math.floor(Math.random() * lightWords.length)];
          this.emitWorldPopup(impactX, impactY + 0.72, impactZ, word, '#ffffff', {
            subtext: comboSub,
            scale: 1.0,
          });
        }

        if (b.config.isPlayer) {
          this.playerHitVignette = Math.max(
            this.playerHitVignette,
            causedKO || a.punchIsHeavy ? 0.95 : 0.58,
          );
        }

        // Tactile player-only hitstop, FOV kick & camera shake!
        if (playerInvolved) {
          if (causedKO || a.punchIsHeavy) {
            this.hitstopTimer = Math.max(this.hitstopTimer, causedKO ? 0.056 : 0.044);
            this.fovKick = Math.max(this.fovKick, causedKO ? 2.6 : 1.9);
          } else {
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.018);
          }
          this.shakeIntensity = Math.max(
            this.shakeIntensity,
            causedKO ? 0.32 : a.punchIsHeavy ? 0.24 : 0.11,
          );
        }
        if (causedKO || a.config.isPlayer) this.emitHud();
      }
    }
  }

  private handleDashCollisions(floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey]): void {
    for (let i = 0; i < this.fighters.length; i++) {
      const a = this.fighters[i];
      if (!a.alive || (a.dashActiveTimer <= 0 && a.diveActiveTimer <= 0)) continue;

      const ap = a.pelvis.translation();
      const at = a.torso.translation();
      const ax = (ap.x + at.x) * 0.5;
      const ay = (ap.y + at.y) * 0.5;
      const az = (ap.z + at.z) * 0.5;

      // Dash can also punt explosive barrels!
      if (!a.hitSet.has(-99)) {
        if (
          this.arena.knockNearbyBarrels(
            ax,
            ay,
            az,
            Math.sin(a.facingYaw),
            Math.cos(a.facingYaw),
            16,
          )
        ) {
          a.hitSet.add(-99);
          this.sound.playImpact(0.9);
        }
      }

      for (let j = 0; j < this.fighters.length; j++) {
        if (i === j) continue;
        const b = this.fighters[j];
        if (!b.alive || a.hitSet.has(b.config.id)) continue;

        const bp = b.pelvis.translation();
        const bt = b.torso.translation();
        const bx = (bp.x + bt.x) * 0.5;
        const by = (bp.y + bt.y) * 0.5;
        const bz = (bp.z + bt.z) * 0.5;

        const dx = bx - ax;
        const dy = by - ay;
        const dz = bz - az;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 1.25) continue;

        const hLen = Math.hypot(dx, dz) || 0.001;
        const nx = dx / hLen;
        const nz = dz / hLen;
        const midX = (ax + bx) * 0.5;
        const midY = (ay + by) * 0.5 + 0.15;
        const midZ = (az + bz) * 0.5;
        const playerInvolved = a.config.isPlayer || b.config.isPlayer;

        this.releaseGrabsInvolving(a.config.id);
        this.releaseGrabsInvolving(b.config.id);

        if (b.dashActiveTimer > 0 && !b.hitSet.has(a.config.id)) {
          const clashPower = Math.max(a.dashPower, b.dashPower) * 0.96;
          a.recordAttacker(b.config.id);
          b.recordAttacker(a.config.id);
          a.receiveHit(-nx, -nz, clashPower, floppiness);
          b.receiveHit(nx, nz, clashPower, floppiness);
          a.hitSet.add(b.config.id);
          b.hitSet.add(a.config.id);

          if (playerInvolved) {
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.055);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.36);
            this.fovKick = Math.max(this.fovKick, 2.5);
            this.playerHitVignette = Math.max(this.playerHitVignette, 0.72);
          }
          this.particles.spawnPunchHit(midX, midY, midZ, 0xfacc15, true, nx, nz);
          this.emitWorldPopup(midX, midY + 0.9, midZ, 'BENTUR!! ⚡', '#fde047', {
            scale: 1.35,
            isCrit: true,
          });
          this.sound.playImpact(1.1);
        } else {
          a.hitSet.add(b.config.id);
          const outcome = b.receiveHit(
            nx,
            nz,
            a.dashPower * a.getAttackPowerMultiplier(),
            floppiness,
          );
          if (outcome === 'parry') {
            a.receiveParryRecoil(-nx, -nz, floppiness);
            this.sound.playParry();
            this.particles.spawnGuardSpark(midX, midY, midZ, true);
            this.emitWorldPopup(midX, midY + 0.9, midZ, 'PARRY!! ⚡', '#fde047', {
              subtext: 'DASH TERHENTI!',
              scale: 1.4,
              isCrit: true,
            });
            if (b.config.isPlayer) this.roundParries += 1;
            if (playerInvolved) {
              this.hitstopTimer = Math.max(this.hitstopTimer, 0.072);
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.3);
              this.fovKick = Math.max(this.fovKick, 3.0);
            }
          } else if (outcome === 'guard') {
            a.pelvis.applyImpulse({ x: -nx * 4.5, y: 0, z: -nz * 4.5 }, true);
            this.sound.playGuardBlock();
            this.particles.spawnGuardSpark(midX, midY, midZ, false);
            this.emitWorldPopup(midX, midY + 0.8, midZ, 'TANGKIS! 🛡️', '#93c5fd', { scale: 1.05 });
          } else {
            b.recordAttacker(a.config.id);
            a.addRage(0.22);
            a.pelvis.applyImpulse({ x: -nx * 2.8, y: 0, z: -nz * 2.8 }, true);
            a.triggerSquash(0.11);
            if (a.config.isPlayer) this.registerPlayerComboHit();
            if (b.config.isPlayer) {
              this.playerHitVignette = Math.max(this.playerHitVignette, 0.88);
            }
            if (playerInvolved) {
              this.hitstopTimer = Math.max(this.hitstopTimer, 0.044);
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.28 * a.dashPower);
              this.fovKick = Math.max(this.fovKick, 2.2);
            }
            this.particles.spawnPunchHit(midX, midY, midZ, a.config.color, true, nx, nz);
            this.emitWorldPopup(
              midX,
              midY + 0.85,
              midZ,
              a.diveActiveTimer > 0 ? 'TERJANG!! 💥' : 'SERUDUK!!',
              '#fb923c',
              { scale: 1.28, isCrit: true },
            );
            this.sound.playImpact(a.dashPower);
          }
        }
      }
    }
  }

  /**
   * Comedic Party Animals bowling: a thrown flying fighter knocks over bystanders they crash into!
   */
  private handleThrownBowling(floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey]): void {
    for (let i = 0; i < this.fighters.length; i++) {
      const a = this.fighters[i];
      if (!a.alive || a.thrownTimer <= 0) continue;

      const alv = a.pelvis.linvel();
      const speed = Math.hypot(alv.x, alv.z);
      if (speed < 5.5) continue;

      const ap = a.pelvis.translation();
      for (let j = 0; j < this.fighters.length; j++) {
        if (i === j) continue;
        const b = this.fighters[j];
        if (!b.alive || b.thrownTimer > 0 || b.isBeingCarried) continue;

        const bp = b.pelvis.translation();
        const dist = Math.hypot(bp.x - ap.x, bp.y - ap.y, bp.z - ap.z);
        if (dist > 1.15) continue;

        const hLen = Math.hypot(bp.x - ap.x, bp.z - ap.z) || 0.001;
        const nx = (bp.x - ap.x) / hLen;
        const nz = (bp.z - ap.z) / hLen;

        this.releaseGrabsInvolving(b.config.id);
        b.recordAttacker(a.lastAttackerId ?? a.config.id);
        b.receiveHit(nx, nz, 0.72, floppiness);
        a.thrownTimer = 0;
        this.sound.playImpact(0.85);
        this.particles.spawnPunchHit(
          (ap.x + bp.x) * 0.5,
          (ap.y + bp.y) * 0.5 + 0.2,
          (ap.z + bp.z) * 0.5,
          0xfde047,
          true,
          nx,
          nz,
        );
        this.emitWorldPopup(
          (ap.x + bp.x) * 0.5,
          (ap.y + bp.y) * 0.5 + 1.0,
          (ap.z + bp.z) * 0.5,
          'BOWLING!! 🎳',
          '#fde047',
          { scale: 1.3, isCrit: true },
        );
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.24);
      }
    }
  }

  /**
   * Manages Hug (Peluk), Overhead Hoist (Angkat), Escape Struggle, and Throw (Lempar)!
   */
  private updateGrabAndThrow(
    fighter: RagdollFighter,
    input: InputState,
    frameInputs: Map<number, InputState>,
    floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey],
    dt: number,
  ): void {
    const existing = this.activeGrabs.get(fighter.config.id);
    if (existing) {
      existing.timer += dt;

      if (existing.mode === 'hug' && fighter.alive && existing.target.alive) {
        const gp = fighter.pelvis.translation();
        const tp = existing.target.pelvis.translation();
        const dx = tp.x - gp.x;
        const dz = tp.z - gp.z;
        if (dx * dx + dz * dz > 0.04) {
          const aimYaw = Math.atan2(dx, dz);
          let diff = ((aimYaw - fighter.facingYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          fighter.facingYaw += diff * Math.min(1, dt * 8.5);
        }
      }

      const targetInput = frameInputs.get(existing.target.config.id);
      if (targetInput?.wiggleTap && existing.target.stunTimer <= 0) {
        existing.struggleEscape += existing.mode === 'carry' ? 0.22 : 0.26;
      }

      if (input.throwPressed && fighter.alive && existing.target.alive) {
        this.executeThrow(existing, floppiness);
        return;
      }

      const maxHold = existing.target.stunTimer > 0 ? 5.2 : 4.2;
      const escaped =
        existing.struggleEscape >= (existing.mode === 'carry' ? 1.35 : 1.15);

      const shouldRelease =
        !input.grabHeld ||
        existing.timer > maxHold ||
        escaped ||
        !fighter.alive ||
        !existing.target.alive ||
        fighter.stunTimer > 0 ||
        fighter.isBeingCarried ||
        fighter.dashActiveTimer > 0;

      if (shouldRelease) {
        this.releaseGrab(fighter.config.id, escaped);
        return;
      }

      if (
        existing.mode === 'hug' &&
        fighter.grounded &&
        ((existing.target.stunTimer > 0 && existing.timer >= 0.25) || existing.timer >= 1.05)
      ) {
        this.promoteHugToCarry(existing);
      }
      return;
    }

    if (
      !input.grabHeld ||
      fighter.stunTimer > 0 ||
      fighter.isBeingCarried ||
      fighter.dashActiveTimer > 0 ||
      fighter.punchPhase !== 'none' ||
      fighter.throwAnimTimer > 0 ||
      fighter.isGuarding ||
      fighter.shikoAnimTimer > 0
    ) {
      return;
    }

    const fp = fighter.torso.translation();
    const fwdX = Math.sin(fighter.facingYaw);
    const fwdZ = Math.cos(fighter.facingYaw);

    let bestTarget: RagdollFighter | null = null;
    let bestDist = 1.72;

    for (const other of this.fighters) {
      if (other === fighter || !other.alive || other.isBeingCarried) continue;
      const op = other.torso.translation();
      const dx = op.x - fp.x;
      const dy = op.y - fp.y;
      const dz = op.z - fp.z;
      const d = Math.hypot(dx, dy, dz);
      if (d >= bestDist) continue;

      const hLen = Math.hypot(dx, dz) || 0.001;
      const dot = (dx * fwdX + dz * fwdZ) / hLen;
      if (dot > -0.15 || d < 1.05) {
        bestDist = d;
        bestTarget = other;
      }
    }

    if (!bestTarget) return;

    this.releaseGrabsInvolving(bestTarget.config.id);

    const grab: ActiveGrab = {
      grabber: fighter,
      target: bestTarget,
      mode: 'hug',
      joint: null,
      timer: 0,
      carryBlend: 0,
      struggleEscape: 0,
    };

    if (bestTarget.stunTimer > 0 && fighter.grounded) {
      grab.mode = 'carry';
      fighter.grabMode = 'carry';
      bestTarget.isBeingGrabbed = true;
      bestTarget.isBeingCarried = true;
      this.activeGrabs.set(fighter.config.id, grab);
      this.sound.playLift();
      fighter.triggerSquash(0.08);
    } else {
      const springDesc = RAPIER.JointData.spring(
        0.84,
        44,
        6.8,
        { x: 0, y: 0.04, z: 0.36 },
        { x: 0, y: 0.04, z: 0 },
      );
      const joint = this.world.createImpulseJoint(
        springDesc,
        fighter.torso,
        bestTarget.torso,
        true,
      );
      joint.setContactsEnabled(false);

      grab.joint = joint;
      fighter.grabMode = 'hug';
      bestTarget.isBeingGrabbed = true;
      this.activeGrabs.set(fighter.config.id, grab);
      this.sound.playGrab();
      fighter.triggerSquash(0.06);
    }

    const tp = bestTarget.torso.translation();
    this.particles.spawnHugPop((fp.x + tp.x) * 0.5, (fp.y + tp.y) * 0.5, (fp.z + tp.z) * 0.5);
    this.emitHud();
  }

  private promoteHugToCarry(grab: ActiveGrab): void {
    if (grab.joint && grab.joint.isValid()) {
      this.world.removeImpulseJoint(grab.joint, true);
    }
    grab.joint = null;
    grab.mode = 'carry';
    grab.carryBlend = 0;
    grab.grabber.grabMode = 'carry';
    grab.target.isBeingCarried = true;
    grab.grabber.triggerSquash(0.08);
    this.sound.playLift();
    this.emitHud();
  }

  private stepActiveCarryPhysics(dt: number): void {
    for (const grab of this.activeGrabs.values()) {
      if (grab.mode !== 'carry') continue;

      grab.carryBlend = Math.min(1, grab.carryBlend + dt * 2.6);
      const gt = grab.grabber.torso.translation();
      const gv = grab.grabber.pelvis.linvel();
      const fwdX = Math.sin(grab.grabber.facingYaw);
      const fwdZ = Math.cos(grab.grabber.facingYaw);

      const fwdOffset = THREE.MathUtils.lerp(0.58, 0.16, grab.carryBlend);
      const liftHeight = THREE.MathUtils.lerp(0.38, 1.16, grab.carryBlend);

      const anchorX = gt.x + fwdX * fwdOffset;
      const anchorY = gt.y + liftHeight;
      const anchorZ = gt.z + fwdZ * fwdOffset;

      const tp = grab.target.pelvis.translation();
      const ex = anchorX - tp.x;
      const ey = anchorY - tp.y;
      const ez = anchorZ - tp.z;

      const desVx = THREE.MathUtils.clamp(gv.x + ex * 18, -16, 16);
      const desVy = THREE.MathUtils.clamp(gv.y + ey * 22, -16, 18);
      const desVz = THREE.MathUtils.clamp(gv.z + ez * 18, -16, 16);

      const cur = grab.target.pelvis.linvel();
      const alpha = 0.56;
      grab.target.pelvis.setLinvel(
        {
          x: cur.x + (desVx - cur.x) * alpha,
          y: cur.y + (desVy - cur.y) * alpha,
          z: cur.z + (desVz - cur.z) * alpha,
        },
        true,
      );

      this.tmpCarryEuler.set(Math.PI * 0.48, grab.grabber.facingYaw + Math.PI * 0.5, 0, 'YXZ');
      this.tmpCarryQuat.setFromEuler(this.tmpCarryEuler);
      applyOrientationSpring(grab.target.pelvis, this.tmpCarryQuat, 11, 0.82, 120, dt);

      const upperBodies = [
        grab.target.torso,
        grab.target.head,
        grab.target.armL,
        grab.target.armR,
        grab.target.legL,
        grab.target.legR,
      ];
      for (const b of upperBodies) {
        const bv = b.linvel();
        b.setLinvel(
          {
            x: bv.x + (gv.x - bv.x) * 0.16,
            y: bv.y + 29.0 * dt,
            z: bv.z + (gv.z - bv.z) * 0.16,
          },
          true,
        );
      }
    }
  }

  private executeThrow(
    grab: ActiveGrab,
    floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey],
  ): void {
    const { grabber, target } = grab;
    const isOverhead = grab.mode === 'carry' && grab.carryBlend >= 0.4;

    this.activeGrabs.delete(grabber.config.id);
    if (grab.joint && grab.joint.isValid()) {
      this.world.removeImpulseJoint(grab.joint, true);
    }
    grabber.grabMode = 'none';

    const dirX = Math.sin(grabber.facingYaw);
    const dirZ = Math.cos(grabber.facingYaw);

    const powerMult = grabber.getAttackPowerMultiplier();
    const speed = (isOverhead ? 11.8 : 9.2) * Math.sqrt(powerMult);
    const liftY = isOverhead ? 10.6 : 8.0;
    const stunDur = floppiness.stunDuration * (isOverhead ? 0.95 : 0.65);

    grabber.playThrowAnimation(isOverhead);
    grabber.addRage(0.2);
    target.recordAttacker(grabber.config.id);
    target.launchFromThrow(dirX, dirZ, speed, liftY, stunDur);

    const gp = grabber.torso.translation();
    this.particles.spawnThrowWhoosh(
      gp.x + dirX * 0.55,
      gp.y + (isOverhead ? 0.9 : 0.2),
      gp.z + dirZ * 0.55,
      grabber.config.color,
    );
    this.emitWorldPopup(
      gp.x + dirX * 0.7,
      gp.y + 1.35,
      gp.z + dirZ * 0.7,
      isOverhead ? 'YEET!! 🚀' : 'LEMPAR!',
      '#fb923c',
      { scale: isOverhead ? 1.28 : 1.08, isCrit: isOverhead },
    );
    this.sound.playThrow(isOverhead);
    if (grabber.config.isPlayer || target.config.isPlayer) {
      this.shakeIntensity = Math.max(this.shakeIntensity, isOverhead ? 0.24 : 0.14);
      this.fovKick = Math.max(this.fovKick, isOverhead ? 2.0 : 1.0);
    }
    this.emitHud();
  }

  private releaseGrab(grabberId: number, popEscape = false): void {
    const grab = this.activeGrabs.get(grabberId);
    if (!grab) return;
    this.activeGrabs.delete(grabberId);

    if (grab.joint && grab.joint.isValid()) {
      this.world.removeImpulseJoint(grab.joint, true);
    }

    const wasCarried = grab.mode === 'carry';
    grab.grabber.grabMode = 'none';
    grab.target.isBeingGrabbed = false;
    grab.target.isBeingCarried = false;

    if (popEscape || wasCarried) {
      const dirX = Math.sin(grab.grabber.facingYaw);
      const dirZ = Math.cos(grab.grabber.facingYaw);
      grab.target.pelvis.applyImpulse(
        { x: dirX * 3.0, y: 1.4, z: dirZ * 3.0 },
        true,
      );
      if (popEscape) {
        grab.grabber.pelvis.applyImpulse({ x: -dirX * 3.2, y: 0, z: -dirZ * 3.2 }, true);
        grab.grabber.triggerSquash(0.09);
      }
    }
    this.emitHud();
  }

  private releaseGrabsInvolving(fighterId: number): void {
    for (const [gid, grab] of [...this.activeGrabs.entries()]) {
      if (gid === fighterId || grab.target.config.id === fighterId) {
        this.releaseGrab(gid);
      }
    }
  }

  private checkRoundOutcome(): void {
    for (const f of this.fighters) {
      if (!f.alive && this.knownAlive.has(f.config.id)) {
        this.knownAlive.delete(f.config.id);
        const killer =
          f.lastAttackerId !== null
            ? this.fighters.find((x) => x.config.id === f.lastAttackerId)
            : null;
        if (killer && killer !== f) {
          killer.kos += 1;
          killer.addRage(0.32);
          if (killer.config.isPlayer) {
            this.roundPlayerKos += 1;
            this.playerKoStreak += 1;
            if (this.playerKoStreak > this.bestKoStreak) {
              this.bestKoStreak = this.playerKoStreak;
              try {
                window.localStorage.setItem(BEST_STREAK_STORAGE_KEY, String(this.bestKoStreak));
              } catch {
                // Ignore storage write errors
              }
            }
            this.fovKick = Math.max(this.fovKick, 2.8);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.3);
          }
          this.showEventFeed(
            `💥 ${killer.config.badgeEmoji} ${killer.config.name} MENJATUHKAN ${f.config.badgeEmoji} ${f.config.name}!`,
            2.8,
          );
        } else {
          this.showEventFeed(`💨 ${f.config.badgeEmoji} ${f.config.name} TERJATUH DARI ATAP!`, 2.4);
        }

        if (f.config.isPlayer) {
          this.playerKoStreak = 0;
        }
      }
    }

    const aliveList = this.fighters.filter((f) => f.alive);
    if (aliveList.length > 1) return;

    this.slowMoTimer = 1.8;
    this.env.setWind(0, 0);
    this.activeWindTimer = 0;
    this.windWarnTimer = 0;
    this.chaosEventText = null;
    if (this.fighters[0]) this.sound.stopCharge();

    for (const gid of [...this.activeGrabs.keys()]) {
      this.releaseGrab(gid);
    }

    let isMatchFinished = false;
    if (aliveList.length === 1) {
      const winner = aliveList[0];
      winner.isCelebrating = true;
      const newWins = (this.wins.get(winner.config.id) ?? 0) + 1;
      this.wins.set(winner.config.id, newWins);
      this.winnerName = winner.config.name;
      this.winnerColor = winner.config.cssColor;
      this.winnerIsPlayer = winner.config.isPlayer;
      this.sound.playVictory();
      const wp = winner.pelvis.translation();
      this.particles.spawnConfetti(wp.x, wp.y + 0.8, wp.z);

      if (
        (this.gameMode === 'tournament' || this.gameMode === 'duel') &&
        newWins >= TOURNAMENT_TARGET_WINS
      ) {
        isMatchFinished = true;
      }
    } else {
      this.winnerName = 'SERI!';
      this.winnerColor = '#f8fafc';
      this.winnerIsPlayer = false;
    }

    this.phase = isMatchFinished ? 'matchOver' : 'roundOver';
    this.emitHud();
  }

  private updateCamera(dt: number): void {
    let cx = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let count = 0;
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const p = f.getVisualPosition(this.tmpVecC);
      cx += p.x;
      cz += p.z;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      count++;
    }

    let spread = 6.0;
    if (count > 0) {
      cx = THREE.MathUtils.clamp((cx / count) * 0.42, -3.5, 3.5);
      cz = THREE.MathUtils.clamp((cz / count) * 0.42 + 0.5, -2.0, 3.2);
      spread = Math.max(4.5, Math.hypot(maxX - minX, maxZ - minZ));
    }

    const zoomT = THREE.MathUtils.clamp((spread - 4.5) / 11.0, 0, 1);
    const desiredX = cx;
    const desiredY = 9.8 + 4.0 * zoomT;
    const desiredZ = cz + 12.8 + 5.2 * zoomT;

    const lerpRate = 1 - Math.exp(-4.6 * dt);
    this.camTarget.lerp(this.tmpVecA.set(cx, 0.85, cz - 0.6), lerpRate);
    this.camPos.lerp(this.tmpVecB.set(desiredX, desiredY, desiredZ), lerpRate);

    this.camera.position.copy(this.camPos);
    if (this.shakeIntensity > 0.002) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity *= Math.pow(0.02, dt);
    } else {
      this.shakeIntensity = 0;
    }

    // Tactile punchy FOV zoom-kick on heavy hits, parries & ultimates!
    if (this.fovKick > 0.02) {
      this.fovKick *= Math.pow(0.004, dt);
    } else {
      this.fovKick = 0;
    }
    const desiredFov = 39 - this.fovKick;
    if (Math.abs(this.camera.fov - desiredFov) > 0.02) {
      this.camera.fov = desiredFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.lookAt(this.camTarget);
  }

  private emitHud(): void {
    const timeRemaining = Math.max(0, ROUND_DURATION - this.elapsedRoundTime);
    const player = this.fighters[0];
    const playerCharge = player
      ? Math.max(player.chargeRatio, player.punchIsHeavy ? player.punchChargeRatio : 0)
      : 0;

    this.onHudUpdate({
      timeRemaining,
      suddenDeath: this.elapsedRoundTime >= ROUND_DURATION,
      roundNumber: this.roundNumber,
      phase: this.phase,
      countdownText: this.countdownText,
      gameMode: this.gameMode,
      difficulty: this.difficulty,
      targetWins: TOURNAMENT_TARGET_WINS,
      winnerName: this.winnerName,
      winnerColor: this.winnerColor,
      winnerIsPlayer: this.winnerIsPlayer,
      playerGrabMode: player?.grabMode ?? 'none',
      playerStunned: (player?.stunTimer ?? 0) > 0,
      playerNearEdge:
        Boolean(player?.alive) &&
        Boolean(player?.isTeeteringOnEdge) &&
        ((player?.staggerTimer ?? 0) > 0 || (player?.koMeter ?? 0) > 0.3),
      playerGuarding: Boolean(player?.isGuarding),
      playerChargeRatio: playerCharge,
      playerRageRatio: player?.rageMeter ?? 0,
      playerRageReady: (player?.rageMeter ?? 0) >= 1.0,
      playerCombo: this.playerCombo,
      playerKoStreak: this.playerKoStreak,
      bestKoStreak: this.bestKoStreak,
      playerActiveBuff: player?.activeBuff ?? null,
      playerBuffRatio:
        player && player.buffMaxDuration > 0 ? player.buffTimer / player.buffMaxDuration : 0,
      playerHitVignette: this.playerHitVignette,
      eventFeed: this.eventFeed,
      chaosEventText: this.chaosEventText,
      roundStats: {
        playerKos: this.roundPlayerKos,
        maxCombo: this.roundMaxCombo,
        parries: this.roundParries,
        isMatchOver: this.phase === 'matchOver',
      },
      fighters: this.fighters.map((f) => ({
        id: f.config.id,
        name: f.config.name,
        roleLabel: f.config.roleLabel,
        badgeEmoji: f.config.badgeEmoji,
        cssColor: f.config.cssColor,
        isPlayer: f.config.isPlayer,
        alive: f.alive,
        wins: this.wins.get(f.config.id) ?? 0,
        kos: f.kos,
        stunRatio: Math.min(1, f.stunTimer / 2.0),
        chargeRatio: Math.max(f.chargeRatio, f.punchIsHeavy ? f.punchChargeRatio : 0),
        koMeterRatio: Math.min(1, f.koMeter),
        rageRatio: f.rageMeter,
        activeBuff: f.activeBuff,
        buffRatio: f.buffMaxDuration > 0 ? f.buffTimer / f.buffMaxDuration : 0,
        hitFlashing: f.isHitFlashing(),
        grabMode: f.grabMode,
        status: f.getStatusText(),
      })),
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    this.clearRoundEntities();
    this.env.dispose();
    this.renderer.dispose();
  }
}
