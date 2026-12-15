import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { SoundEngine } from '../audio/SoundEngine';
import {
  FLOPPINESS_PRESETS,
  type FighterConfig,
  type FloppinessKey,
  type InputState,
  type RoundHudSnapshot,
} from '../types';
import { Arena, createEnvironment, type EnvironmentHandle } from './Arena';
import type { LoadedGameAssets } from './AssetLoader';
import { BotAI } from './BotAI';
import { Particles } from './Particles';
import { RagdollFighter } from './RagdollFighter';
import { applyOrientationSpring } from '../physics/pdController';

export const FIGHTER_ROSTER: FighterConfig[] = [
  {
    id: 0,
    name: 'YOU',
    roleLabel: 'SUMO MERAH • KAMU',
    badgeEmoji: '🔴',
    color: 0xd9383a,
    mawashiColor: 0xa81f28,
    skinTint: 0xffffff,
    cssColor: '#dc2626',
    isPlayer: true,
    spawnX: -2.65,
    spawnZ: 1.75,
    visualScale: 1.04,
  },
  {
    id: 1,
    name: 'TAKOYAKI',
    roleLabel: 'SUMO BIRU • BOT',
    badgeEmoji: '🔵',
    color: 0x2563eb,
    mawashiColor: 0x1b4d96,
    skinTint: 0xf4dfd2,
    cssColor: '#2563eb',
    isPlayer: false,
    spawnX: 2.65,
    spawnZ: -0.65,
    visualScale: 1.07,
    aiStyle: 'brawler',
  },
  {
    id: 2,
    name: 'WASABI',
    roleLabel: 'SUMO HIJAU • BOT',
    badgeEmoji: '🟢',
    color: 0x16a34a,
    mawashiColor: 0x1c7548,
    skinTint: 0xfbeee4,
    cssColor: '#16a34a',
    isPlayer: false,
    spawnX: -2.65,
    spawnZ: -0.65,
    visualScale: 1.01,
    aiStyle: 'opportunist',
  },
  {
    id: 3,
    name: 'MOCHI',
    roleLabel: 'SUMO EMAS • BOT',
    badgeEmoji: '🟡',
    color: 0xd97706,
    mawashiColor: 0xc97b12,
    skinTint: 0xf8e5d6,
    cssColor: '#d97706',
    isPlayer: false,
    spawnX: 2.65,
    spawnZ: 1.75,
    visualScale: 1.05,
    aiStyle: 'aggressive',
  },
];

const ROUND_DURATION = 75;
const FIXED_DT = 1 / 60;
const WORLD_GRAVITY = -32.0;
const HUD_EMIT_INTERVAL = 0.075;

interface ActiveGrab {
  grabber: RagdollFighter;
  target: RagdollFighter;
  mode: 'hug' | 'carry';
  joint: RAPIER.ImpulseJoint | null;
  timer: number;
  carryBlend: number;
  struggleEscape: number;
}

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
  private readonly wins = new Map<number, number>();
  private readonly activeGrabs = new Map<number, ActiveGrab>();

  private floppinessKey: FloppinessKey = 'karet';
  private phase: 'title' | 'playing' | 'roundOver' = 'title';
  private roundNumber = 1;
  private elapsedRoundTime = 0;
  private accumulator = 0;
  private hitstopTimer = 0;
  private slowMoTimer = 0;
  private shakeIntensity = 0;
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

  private readonly keys = new Set<string>();
  private mousePunchHeld = false;
  private mouseGrabHeld = false;
  private queuedPunchPress = false;
  private queuedThrowPress = false;
  private queuedJumpPress = false;
  private queuedWiggleTap = false;

  private readonly camTarget = new THREE.Vector3(0, 0.9, 0.5);
  private readonly camPos = new THREE.Vector3(0, 11.4, 16.2);
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpPunchPos = new THREE.Vector3();
  private readonly tmpCarryEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpCarryQuat = new THREE.Quaternion();

  private readonly onHudUpdate: (snapshot: RoundHudSnapshot) => void;

  constructor(
    canvas: HTMLCanvasElement,
    assets: LoadedGameAssets,
    onHudUpdate: (snapshot: RoundHudSnapshot) => void,
  ) {
    this.canvas = canvas;
    this.assets = assets;
    this.onHudUpdate = onHudUpdate;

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

    for (const cfg of FIGHTER_ROSTER) {
      this.wins.set(cfg.id, 0);
    }

    this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
    this.buildRoundEntities();
    this.bindEvents();
    this.emitHud();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public startGame(): void {
    this.sound.unlock();
    if (this.phase === 'title') {
      this.phase = 'playing';
      this.sound.playTaikoStart();
      this.showEventFeed('🥁 HAKKEYOI! DORONG LAWAN KELUAR ATAP!', 2.2);
      this.emitHud();
    }
  }

  public nextRound(): void {
    this.sound.unlock();
    this.roundNumber += 1;
    this.resetRound();
  }

  public resetRound(): void {
    this.sound.unlock();
    this.sound.stopCharge();

    for (const grabberId of [...this.activeGrabs.keys()]) {
      this.releaseGrab(grabberId);
    }

    for (const f of this.fighters) f.dispose();
    this.fighters = [];
    this.arena.dispose();
    this.world.free();

    this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
    this.botAI.reset();
    this.elapsedRoundTime = 0;
    this.accumulator = 0;
    this.hudEmitTimer = 0;
    this.hitstopTimer = 0;
    this.slowMoTimer = 0;
    this.shakeIntensity = 0;
    this.winnerName = null;
    this.winnerColor = null;
    this.winnerIsPlayer = false;
    this.eventFeed = null;
    this.eventFeedTimer = 0;
    this.queuedPunchPress = false;
    this.queuedThrowPress = false;
    this.queuedJumpPress = false;
    this.queuedWiggleTap = false;
    this.phase = 'playing';

    this.buildRoundEntities();
    this.sound.playTaikoStart();
    this.showEventFeed(`🥁 RONDE ${this.roundNumber} — HAKKEYOI!`, 2.0);
    this.emitHud();
  }

  private showEventFeed(text: string, duration = 2.6): void {
    this.eventFeed = text;
    this.eventFeedTimer = duration;
    this.emitHud();
  }

  public setFloppiness(key: FloppinessKey): void {
    this.floppinessKey = key;
  }

  public toggleMute(): boolean {
    this.sound.unlock();
    const next = !this.sound.isMuted();
    this.sound.setMuted(next);
    return next;
  }

  private buildRoundEntities(): void {
    this.arena = new Arena(this.scene, this.world, this.assets.rooftopGltf.scene);
    this.fighters = FIGHTER_ROSTER.map(
      (cfg) => new RagdollFighter(this.scene, this.world, cfg, this.assets.sumoGltf.scene),
    );
    this.knownAlive.clear();
    for (const f of this.fighters) {
      this.knownAlive.add(f.config.id);
    }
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
      const player = this.fighters[0];
      if (code === 'KeyR' && this.phase !== 'title') {
        this.resetRound();
        return;
      }
      if ((code === 'Space' || code === 'Enter') && this.phase === 'roundOver') {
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

        // Punch / Throw keybindings
        if (code === 'KeyJ' || code === 'KeyF') {
          this.sound.unlock();
          if (player.isGrabbing) {
            this.queuedThrowPress = true;
          } else {
            this.queuedPunchPress = true;
          }
        } else if (code === 'KeyQ') {
          this.sound.unlock();
          if (player.isGrabbing) {
            this.queuedThrowPress = true;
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
    const wiggleTap = this.queuedWiggleTap;
    this.queuedPunchPress = false;
    this.queuedThrowPress = false;
    this.queuedJumpPress = false;
    this.queuedWiggleTap = false;

    const player = this.fighters[0];
    const isGrabbing = player?.isGrabbing ?? false;

    return {
      moveX,
      moveZ,
      punchHeld: !isGrabbing && (this.mousePunchHeld || this.keys.has('KeyJ') || this.keys.has('KeyF')),
      punchJustPressed,
      grabHeld: this.mouseGrabHeld || this.keys.has('KeyE') || this.keys.has('KeyK'),
      throwPressed,
      dashHeld: !isGrabbing && this.keys.has('Space'),
      jumpJustPressed,
      wiggleTap,
    };
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    this.env.update(rawDt);

    if (this.phase === 'title') {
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

    // Sub-frame interpolation alpha eliminates 60Hz vs 120/144Hz & slow-mo stutter!
    const alpha = this.accumulator / FIXED_DT;
    for (const f of this.fighters) {
      f.syncVisuals(simDt, alpha);
    }
    this.particles.update(simDt);
    this.updateCamera(rawDt);
    this.renderer.render(this.scene, this.camera);

    // Throttle HUD snapshots (~13Hz + immediate on key state transitions) to prevent DOM layout stutter!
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
      ? { ...baseFlop, knockbackMult: baseFlop.knockbackMult * 1.38 }
      : baseFlop;

    if (this.phase === 'playing') {
      this.elapsedRoundTime += dt;
      this.arena.update(dt, this.elapsedRoundTime);
    }
    if (this.eventFeedTimer > 0) {
      this.eventFeedTimer = Math.max(0, this.eventFeedTimer - dt);
      if (this.eventFeedTimer <= 0) {
        this.eventFeed = null;
      }
    }

    // Update subtle natural head look-at tracking toward each wrestler's closest opponent!
    for (const fighter of this.fighters) {
      if (!fighter.alive) continue;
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
      if (this.phase === 'roundOver') {
        input = {
          moveX: 0,
          moveZ: 0,
          punchHeld: false,
          punchJustPressed: false,
          grabHeld: false,
          throwPressed: false,
          dashHeld: false,
          jumpJustPressed: false,
          wiggleTap: false,
        };
      } else if (fighter.config.isPlayer) {
        input = this.readPlayerInput();
      } else {
        input = this.botAI.think(fighter, this.fighters, this.arena, dt);
      }

      frameInputs.set(fighter.config.id, input);
      fighter.stepPhysics(dt, input, floppiness, this.arena, this.sound, this.particles);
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

        // Grounded heavy flesh-to-flesh jostle (y = 0, no helium bounce!)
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
   * Handles active punch strike hit detection (light combo jabs & heavy haymakers).
   */
  private handlePunchCollisions(floppiness: (typeof FLOPPINESS_PRESETS)[FloppinessKey]): void {
    for (let i = 0; i < this.fighters.length; i++) {
      const a = this.fighters[i];
      if (!a.isPunchHitWindowActive()) continue;

      const at = a.torso.translation();
      const fistPos = a.getActivePunchWorldPos(this.tmpPunchPos);
      const fwdX = Math.sin(a.facingYaw);
      const fwdZ = Math.cos(a.facingYaw);

      for (let j = 0; j < this.fighters.length; j++) {
        if (i === j) continue;
        const b = this.fighters[j];
        if (!b.alive || a.punchHitSet.has(b.config.id)) continue;

        const bt = b.torso.translation();
        const bh = b.head.translation();
        const bx = (bt.x + bh.x) * 0.5;
        const by = (bt.y + bh.y) * 0.5;
        const bz = (bt.z + bh.z) * 0.5;

        // Check both fist world distance and crisp forward strike cone
        const fistDist = Math.hypot(bx - fistPos.x, by - fistPos.y, bz - fistPos.z);
        const dx = bt.x - at.x;
        const dy = bt.y - at.y;
        const dz = bt.z - at.z;
        const horizDist = Math.hypot(dx, dz) || 0.001;
        const dotFwd = (dx * fwdX + dz * fwdZ) / horizDist;

        const inFistSphere = fistDist < (a.punchIsHeavy ? 1.08 : 0.94);
        const inForwardCone =
          horizDist < (a.punchIsHeavy ? 1.65 : 1.48) && Math.abs(dy) < 1.25 && dotFwd > 0.25;

        if (!inFistSphere && !inForwardCone) continue;

        a.punchHitSet.add(b.config.id);

        // Punch interrupts any grab the victim was holding!
        this.releaseGrabsInvolving(b.config.id);

        const nx = dx / horizDist;
        const nz = dz / horizDist;
        b.recordAttacker(a.config.id);
        const causedKO = b.receivePunchHit(
          nx,
          nz,
          a.punchPower,
          a.punchIsHeavy,
          floppiness,
          a.punchVariant,
        );

        // Grounded physical recoil on attacker (no upward pop!)
        a.pelvis.applyImpulse({ x: -nx * 1.1, y: 0, z: -nz * 1.1 }, true);
        a.triggerSquash(a.punchIsHeavy ? 0.1 : 0.06);

        const impactX = (fistPos.x + bx) * 0.5;
        const impactY = (fistPos.y + by) * 0.5 + 0.08;
        const impactZ = (fistPos.z + bz) * 0.5;

        this.sound.playPunchHit(a.punchIsHeavy, causedKO);
        this.particles.spawnPunchHit(
          impactX,
          impactY,
          impactZ,
          causedKO ? 0xfacc15 : a.config.color,
          a.punchIsHeavy || causedKO,
        );

        // Only apply brief tactile hitstop when the PLAYER lands/takes a heavy/KO hit!
        // Never freeze the entire game world during bot-vs-bot brawls (eliminates micro-stutter!)
        const playerInvolved = a.config.isPlayer || b.config.isPlayer;
        if (playerInvolved && (causedKO || a.punchIsHeavy)) {
          this.hitstopTimer = Math.max(this.hitstopTimer, 0.032);
        }
        if (playerInvolved) {
          this.shakeIntensity = Math.max(
            this.shakeIntensity,
            causedKO ? 0.26 : a.punchIsHeavy ? 0.2 : 0.08,
          );
        }
        if (causedKO) this.emitHud();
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
        if (dist > 1.2) continue;

        const hLen = Math.hypot(dx, dz) || 0.001;
        const nx = dx / hLen;
        const nz = dz / hLen;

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

          const playerInvolved = a.config.isPlayer || b.config.isPlayer;
          if (playerInvolved) {
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.038);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.34);
          }
          this.particles.spawnImpact(
            (ax + bx) * 0.5,
            (ay + by) * 0.5 + 0.15,
            (az + bz) * 0.5,
            0xfacc15,
            18,
          );
          this.sound.playImpact(1.1);
        } else {
          b.recordAttacker(a.config.id);
          b.receiveHit(nx, nz, a.dashPower, floppiness);
          a.hitSet.add(b.config.id);
          a.pelvis.applyImpulse({ x: -nx * 2.8, y: 0, z: -nz * 2.8 }, true);
          a.triggerSquash(0.11);

          if (a.config.isPlayer || b.config.isPlayer) {
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.028);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.22 * a.dashPower);
          }
          this.particles.spawnImpact(
            (ax + bx) * 0.5,
            (ay + by) * 0.5 + 0.1,
            (az + bz) * 0.5,
            a.config.color,
            14,
          );
          this.sound.playImpact(a.dashPower);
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
        a.thrownTimer = 0; // trigger once per throw
        this.sound.playImpact(0.85);
        this.particles.spawnImpact(
          (ap.x + bp.x) * 0.5,
          (ap.y + bp.y) * 0.5 + 0.2,
          (ap.z + bp.z) * 0.5,
          0xfde047,
          12,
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

      // Gently turn hugger to face their hugged opponent so arms always wrap chest-to-chest!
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

      // Target wiggle resistance speeds up escape
      const targetInput = frameInputs.get(existing.target.config.id);
      if (targetInput?.wiggleTap && existing.target.stunTimer <= 0) {
        existing.struggleEscape += existing.mode === 'carry' ? 0.22 : 0.26;
      }

      // Trigger THROW when pressing Left Click / J / Q / Space while hugging or carrying!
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

      // Smoothly upgrade Bear-Hug -> Overhead Carry!
      // Gives a hilarious tense chest-to-chest struggle (1.05s) before hoisting overhead!
      if (
        existing.mode === 'hug' &&
        fighter.grounded &&
        ((existing.target.stunTimer > 0 && existing.timer >= 0.25) || existing.timer >= 1.05)
      ) {
        this.promoteHugToCarry(existing);
      }
      return;
    }

    // Attempt to initiate a new Hug/Grab
    if (
      !input.grabHeld ||
      fighter.stunTimer > 0 ||
      fighter.isBeingCarried ||
      fighter.dashActiveTimer > 0 ||
      fighter.punchPhase !== 'none' ||
      fighter.throwAnimTimer > 0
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

    // Release anything the grabbed target was holding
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
      // Scoop stunned plushie straight overhead!
      grab.mode = 'carry';
      fighter.grabMode = 'carry';
      bestTarget.isBeingGrabbed = true;
      bestTarget.isBeingCarried = true;
      this.activeGrabs.set(fighter.config.id, grab);
      this.sound.playLift();
      fighter.triggerSquash(0.08);
    } else {
      // Snug upright Bear-Hug spring joint (holds chubby Sumos chest-to-chest without tipping!)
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

  /**
   * Smooth, physics-stable overhead hoisting so carried plushies dangle & bounce above the grabber's paws!
   */
  private stepActiveCarryPhysics(dt: number): void {
    for (const grab of this.activeGrabs.values()) {
      if (grab.mode !== 'carry') continue;

      // Deliberate heavy straining overhead hoist (~0.4s) so you feel the 160kg Sumo weight!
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

      // Gently cradle lifted Sumo horizontally overhead (Party Animals hoist, zero GC alloc!)
      this.tmpCarryEuler.set(Math.PI * 0.48, grab.grabber.facingYaw + Math.PI * 0.5, 0, 'YXZ');
      this.tmpCarryQuat.setFromEuler(this.tmpCarryEuler);
      applyOrientationSpring(grab.target.pelvis, this.tmpCarryQuat, 11, 0.82, 120, dt);

      // Counteract -32 gravity smoothly on dangling limbs so carried human hangs naturally overhead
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

    // Weighty parabolic throw arc calibrated for -32 m/s^2 gravity (dramatic & heavy, NOT helium float!)
    const speed = isOverhead ? 11.4 : 9.0;
    const liftY = isOverhead ? 10.6 : 8.0;
    const stunDur = floppiness.stunDuration * (isOverhead ? 0.95 : 0.65);

    grabber.playThrowAnimation(isOverhead);
    target.recordAttacker(grabber.config.id);
    target.launchFromThrow(dirX, dirZ, speed, liftY, stunDur);

    const gp = grabber.torso.translation();
    this.particles.spawnThrowWhoosh(
      gp.x + dirX * 0.55,
      gp.y + (isOverhead ? 0.9 : 0.2),
      gp.z + dirZ * 0.55,
      grabber.config.color,
    );
    this.sound.playThrow(isOverhead);
    if (grabber.config.isPlayer || target.config.isPlayer) {
      this.shakeIntensity = Math.max(this.shakeIntensity, isOverhead ? 0.22 : 0.14);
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
    // Detect fresh ring-out eliminations & announce live KO kill-feed toast!
    for (const f of this.fighters) {
      if (!f.alive && this.knownAlive.has(f.config.id)) {
        this.knownAlive.delete(f.config.id);
        const killer =
          f.lastAttackerId !== null
            ? this.fighters.find((x) => x.config.id === f.lastAttackerId)
            : null;
        if (killer && killer !== f) {
          this.showEventFeed(
            `💥 ${killer.config.badgeEmoji} ${killer.config.name} MENJATUHKAN ${f.config.badgeEmoji} ${f.config.name}!`,
            2.6,
          );
        } else {
          this.showEventFeed(`💨 ${f.config.badgeEmoji} ${f.config.name} TERJATUH DARI ATAP!`, 2.4);
        }
      }
    }

    const aliveList = this.fighters.filter((f) => f.alive);
    if (aliveList.length > 1) return;

    this.phase = 'roundOver';
    this.slowMoTimer = 1.8;
    if (this.fighters[0]) this.sound.stopCharge();

    for (const gid of [...this.activeGrabs.keys()]) {
      this.releaseGrab(gid);
    }

    if (aliveList.length === 1) {
      const winner = aliveList[0];
      winner.isCelebrating = true;
      this.wins.set(winner.config.id, (this.wins.get(winner.config.id) ?? 0) + 1);
      this.winnerName = winner.config.name;
      this.winnerColor = winner.config.cssColor;
      this.winnerIsPlayer = winner.config.isPlayer;
      this.sound.playVictory();
    } else {
      this.winnerName = 'SERI!';
      this.winnerColor = '#f8fafc';
      this.winnerIsPlayer = false;
    }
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
      // Use sub-frame interpolated visual position (NOT 60Hz raw Rapier pos) to eliminate camera beat judder on 120/165Hz!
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

    this.camera.lookAt(this.camTarget);
  }

  private emitHud(): void {
    const timeRemaining = Math.max(0, ROUND_DURATION - this.elapsedRoundTime);
    const player = this.fighters[0];
    this.onHudUpdate({
      timeRemaining,
      suddenDeath: this.elapsedRoundTime >= ROUND_DURATION,
      roundNumber: this.roundNumber,
      phase: this.phase,
      winnerName: this.winnerName,
      winnerColor: this.winnerColor,
      winnerIsPlayer: this.winnerIsPlayer,
      playerGrabMode: player?.grabMode ?? 'none',
      playerStunned: (player?.stunTimer ?? 0) > 0,
      playerNearEdge:
        Boolean(player?.alive) &&
        Boolean(player?.isTeeteringOnEdge) &&
        ((player?.staggerTimer ?? 0) > 0 || (player?.koMeter ?? 0) > 0.3),
      eventFeed: this.eventFeed,
      fighters: this.fighters.map((f) => ({
        id: f.config.id,
        name: f.config.name,
        badgeEmoji: f.config.badgeEmoji,
        cssColor: f.config.cssColor,
        isPlayer: f.config.isPlayer,
        alive: f.alive,
        wins: this.wins.get(f.config.id) ?? 0,
        stunRatio: Math.min(1, f.stunTimer / 2.0),
        chargeRatio: Math.max(f.chargeRatio, f.punchIsHeavy ? f.punchChargeRatio : 0),
        koMeterRatio: Math.min(1, f.koMeter),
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
    for (const f of this.fighters) f.dispose();
    this.arena.dispose();
    this.env.dispose();
    this.world.free();
    this.renderer.dispose();
  }
}
