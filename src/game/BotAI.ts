import * as THREE from 'three';
import type { InputState } from '../types';
import type { Arena } from './Arena';
import type { RagdollFighter } from './RagdollFighter';

interface BotMemory {
  chargeTargetTime: number;
  isChargingDash: boolean;
  punchChargeTarget: number;
  isChargingPunch: boolean;
  punchCooldown: number;
  grabCooldown: number;
  carryTime: number;
  wiggleClock: number;
  strafeSign: number;
  strafeClock: number;
  openingDelay: number;
}

export class BotAI {
  private readonly memory = new Map<number, BotMemory>();
  private readonly safeTarget = new THREE.Vector3();
  private readonly dropDir = new THREE.Vector2();

  private getMem(id: number): BotMemory {
    let m = this.memory.get(id);
    if (!m) {
      m = {
        chargeTargetTime: 0.45 + Math.random() * 0.35,
        isChargingDash: false,
        punchChargeTarget: 0,
        isChargingPunch: false,
        punchCooldown: 0.35 + Math.random() * 0.35,
        grabCooldown: 0,
        carryTime: 0,
        wiggleClock: 0,
        strafeSign: Math.random() < 0.5 ? -1 : 1,
        strafeClock: 1.5 + Math.random() * 2,
        openingDelay: 0.45 + Math.random() * 0.28,
      };
      this.memory.set(id, m);
    }
    return m;
  }

  public reset(): void {
    this.memory.clear();
  }

  public think(
    bot: RagdollFighter,
    allFighters: RagdollFighter[],
    arena: Arena,
    dt: number,
  ): InputState {
    const out: InputState = {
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

    if (!bot.alive) return out;
    const mem = this.getMem(bot.config.id);

    // Brief dramatic Tachiai opening beat at round start before charging in
    if (mem.openingDelay > 0) {
      mem.openingDelay -= dt;
      return out;
    }

    if (mem.grabCooldown > 0) mem.grabCooldown -= dt;
    if (mem.punchCooldown > 0) mem.punchCooldown -= dt;
    mem.strafeClock -= dt;
    if (mem.strafeClock <= 0) {
      mem.strafeClock = 1.4 + Math.random() * 2.0;
      mem.strafeSign *= -1;
    }

    // 0. Flail comically when stunned or caught/carried
    if (bot.stunTimer > 0 || bot.isBeingCarried || bot.isBeingGrabbed) {
      mem.isChargingDash = false;
      mem.isChargingPunch = false;
      mem.carryTime = 0;
      mem.wiggleClock += dt;
      // Clumsy panicked wiggle (slower so players can enjoy hauling & throwing a bot!)
      if (mem.wiggleClock >= 0.36) {
        mem.wiggleClock = 0;
        out.wiggleTap = true;
      }
      if (bot.stunTimer > 0 || bot.isBeingCarried) return out;
    }

    const pos = bot.pelvis.translation();
    const tileState = arena.getTileStateAt(pos.x, pos.z);

    // 1. ALREADY HUGGING OR CARRYING AN OPPONENT -> Waddle toward nearest OPEN rooftop drop-off & THROW!
    if (bot.grabMode === 'hug' || bot.grabMode === 'carry') {
      mem.carryTime += dt;
      out.grabHeld = true;

      arena.getNearestDropEdgeDir(pos.x, pos.z, this.dropDir);
      const edgeDirX = this.dropDir.x;
      const edgeDirZ = this.dropDir.y;

      out.moveX = edgeDirX;
      out.moveZ = edgeDirZ;

      const fwdX = Math.sin(bot.facingYaw);
      const fwdZ = Math.cos(bot.facingYaw);
      const facingOutward = fwdX * edgeDirX + fwdZ * edgeDirZ > 0.58;

      const nearOpenEdge = arena.isNearDropEdge(pos.x, pos.z, 2.2);
      const readyToThrow =
        (bot.grabMode === 'carry' && (nearOpenEdge || mem.carryTime > 2.35) && facingOutward) ||
        (bot.grabMode === 'hug' && nearOpenEdge && mem.carryTime > 0.95 && facingOutward);

      if (readyToThrow) {
        out.throwPressed = true;
        mem.grabCooldown = 3.4;
        mem.carryTime = 0;
      }
      return out;
    }
    mem.carryTime = 0;

    // 2. Step back inside smartly if getting close to an open rooftop drop-off edge (prevents accidental self-KO!)
    if (tileState !== 'intact' || arena.isNearDropEdge(pos.x, pos.z, 2.35)) {
      arena.getSafeCenterTarget(pos.x, pos.z, this.safeTarget);
      const dx = this.safeTarget.x - pos.x;
      const dz = this.safeTarget.z - pos.z;
      const len = Math.hypot(dx, dz) || 1;
      out.moveX = dx / len;
      out.moveZ = dz / len;
      // Clutch jump back toward safety if right on the lip!
      if (arena.isNearDropEdge(pos.x, pos.z, 1.15) && bot.grounded) {
        out.jumpJustPressed = true;
      }
      mem.isChargingDash = false;
      mem.isChargingPunch = false;
      return out;
    }

    // 3. Pick best alive opponent (prioritize dizzy Sumos or opponents close to open drop edges!)
    let target: RagdollFighter | null = null;
    let bestScore = Infinity;
    const style = bot.config.aiStyle ?? 'brawler';

    for (const other of allFighters) {
      if (other === bot || !other.alive || other.isBeingCarried) continue;
      const op = other.pelvis.translation();
      const dist = Math.hypot(op.x - pos.x, op.z - pos.z);
      const edgeBonus = arena.isNearDropEdge(op.x, op.z, 3.0) ? 2.0 : 0;
      const stunBonus = other.stunTimer > 0 ? (style === 'opportunist' ? 3.5 : 2.3) : 0;
      const score = dist - edgeBonus - stunBonus;
      if (score < bestScore) {
        bestScore = score;
        target = other;
      }
    }

    if (!target) return out;

    const tp = target.pelvis.translation();
    const dx = tp.x - pos.x;
    const dz = tp.z - pos.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const nx = dx / dist;
    const nz = dz / dist;

    // 4. Finish charging a Heavy Slap if started
    if (mem.isChargingPunch) {
      out.moveX = nx;
      out.moveZ = nz;
      if (bot.punchChargeRatio < mem.punchChargeTarget && dist < 2.35) {
        out.punchHeld = true;
      } else {
        out.punchHeld = false;
        mem.isChargingPunch = false;
        mem.punchCooldown = 0.95 + Math.random() * 0.65;
      }
      return out;
    }

    // 5. Finish charging a Sumo Dash if started
    if (mem.isChargingDash) {
      out.moveX = nx;
      out.moveZ = nz;
      out.dashHeld = true;
      if (bot.chargeRatio >= mem.chargeTargetTime || dist < 1.65) {
        out.dashHeld = false;
        mem.isChargingDash = false;
        mem.chargeTargetTime = 0.5 + Math.random() * 0.42;
      }
      return out;
    }

    // 6. SCOOP UP & HOIST a dizzy Sumo!
    if (target.stunTimer > 0.25 && mem.grabCooldown <= 0 && dist < 4.2) {
      out.moveX = nx;
      out.moveZ = nz;
      if (dist < 1.8) {
        out.grabHeld = true;
      }
      return out;
    }

    // 7. Movement with lively strafe (avoiding rear building cluster if pinched)
    const strafeWeight = style === 'opportunist' ? 0.5 : style === 'aggressive' ? 0.18 : 0.34;
    const sx = -nz * mem.strafeSign * strafeWeight;
    const sz = nx * mem.strafeSign * strafeWeight;
    out.moveX = nx + sx;
    out.moveZ = nz + sz;

    const fwdX = Math.sin(bot.facingYaw);
    const fwdZ = Math.cos(bot.facingYaw);
    const facingTarget = fwdX * nx + fwdZ * nz > 0.55;

    // 8. Close-range combat: deliberate rhythmic slaps, heavy haymakers, or playful Sumo hugs!
    if (dist < 1.85 && facingTarget) {
      const hugChance = style === 'opportunist' ? 1.15 : 0.55;
      if (mem.grabCooldown <= 0 && Math.random() < dt * hugChance) {
        out.grabHeld = true;
        return out;
      }

      if (mem.punchCooldown <= 0 && bot.punchPhase === 'none') {
        const heavyRoll = style === 'brawler' ? 0.42 : 0.28;
        if (Math.random() < heavyRoll) {
          out.punchJustPressed = true;
          out.punchHeld = true;
          mem.isChargingPunch = true;
          mem.punchChargeTarget = 0.42 + Math.random() * 0.45;
        } else {
          out.punchJustPressed = true;
          out.punchHeld = false;
          mem.punchCooldown = 0.65 + Math.random() * 0.45;
        }
        return out;
      }
    }

    // 9. Mid-range Sumo Tachiai Dash or playful Jump-Dive attack (only when safe from self-ring-out!)
    const dashChance = style === 'aggressive' ? 0.55 : 0.28;
    const targetSafeFromEdge = !arena.isNearDropEdge(tp.x + nx * 2.8, tp.z + nz * 2.8, 1.9);
    if (
      targetSafeFromEdge &&
      dist > 2.8 &&
      dist < 5.2 &&
      bot.dashActiveTimer <= 0 &&
      facingTarget
    ) {
      if (Math.random() < dt * dashChance) {
        mem.isChargingDash = true;
        out.dashHeld = true;
      } else if (style !== 'brawler' && bot.grounded && Math.random() < dt * 0.22) {
        out.jumpJustPressed = true;
      }
    }

    return out;
  }
}
