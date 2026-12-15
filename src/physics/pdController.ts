import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

const qCurr = new THREE.Quaternion();
const qInv = new THREE.Quaternion();
const qErr = new THREE.Quaternion();
const axisVec = new THREE.Vector3();
const torqueVec = new THREE.Vector3();

/**
 * Packs 16-bit membership and 16-bit filter masks into Rapier's 32-bit InteractionGroups integer.
 */
export function makeCollisionGroups(membershipBits: number, filterBits: number): number {
  return (((membershipBits & 0xffff) << 16) | (filterBits & 0xffff)) >>> 0;
}

/**
 * Applies an unconditionally stable, inertia-independent semi-implicit angular PD spring.
 * Never suffers 30Hz explicit-Euler Nyquist oscillation on lightweight limbs (arms, legs, head),
 * while preserving organic elastic overshoot (zeta < 1) and respecting external impact impulses.
 *
 * @param omega    Natural spring frequency (rad/s). 0 = completely limp ragdoll.
 * @param zeta     Damping ratio (0.48–0.65 = lively rubbery Karet Gila!, 0.80+ = crisp athletic).
 * @param maxAccel Max angular acceleration (rad/s^2) so heavy hits/grabs overpower the motor.
 */
export function applyOrientationSpring(
  body: RAPIER.RigidBody,
  targetQuat: THREE.Quaternion,
  omega: number,
  zeta: number,
  maxAccel: number,
  dt: number,
): void {
  if (omega <= 1e-4 || maxAccel <= 1e-4 || dt <= 0) {
    return;
  }

  const rot = body.rotation();
  qCurr.set(rot.x, rot.y, rot.z, rot.w);
  if (qCurr.lengthSq() < 1e-8) {
    qCurr.identity();
  } else {
    qCurr.normalize();
  }

  qInv.copy(qCurr).invert();
  qErr.copy(targetQuat).multiply(qInv);

  if (qErr.w < 0) {
    qErr.set(-qErr.x, -qErr.y, -qErr.z, -qErr.w);
  }

  const wClamped = Math.min(1, Math.max(-1, qErr.w));
  const angle = 2 * Math.acos(wClamped);
  const sinHalf = Math.sqrt(Math.max(0, 1 - wClamped * wClamped));

  if (sinHalf > 1e-4 && angle > 1e-4) {
    axisVec.set(
      (qErr.x / sinHalf) * angle,
      (qErr.y / sinHalf) * angle,
      (qErr.z / sinHalf) * angle,
    );
  } else {
    axisVec.set(0, 0, 0);
  }

  const av = body.angvel();
  const k = omega * omega;
  const d = 2 * zeta * omega;
  const denom = 1 + d * dt + k * dt * dt;

  const nextWx = (av.x + axisVec.x * k * dt) / denom;
  const nextWy = (av.y + axisVec.y * k * dt) / denom;
  const nextWz = (av.z + axisVec.z * k * dt) / denom;

  torqueVec.set(nextWx - av.x, nextWy - av.y, nextWz - av.z);

  const dwSq = torqueVec.lengthSq();
  if (!Number.isFinite(dwSq)) {
    return;
  }
  const maxDw = maxAccel * dt;
  if (dwSq > maxDw * maxDw) {
    torqueVec.multiplyScalar(maxDw / Math.sqrt(dwSq));
  }

  body.setAngvel(
    {
      x: av.x + torqueVec.x,
      y: av.y + torqueVec.y,
      z: av.z + torqueVec.z,
    },
    true,
  );
}

/**
 * Guards against physics explosions and non-finite velocities across linked bodies.
 */
export function clampBodyVelocities(
  body: RAPIER.RigidBody,
  maxLin = 26,
  maxAng = 22,
): void {
  const lv = body.linvel();
  if (!Number.isFinite(lv.x) || !Number.isFinite(lv.y) || !Number.isFinite(lv.z)) {
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  } else {
    const linSq = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z;
    if (linSq > maxLin * maxLin) {
      const s = maxLin / Math.sqrt(linSq);
      body.setLinvel({ x: lv.x * s, y: lv.y * s, z: lv.z * s }, true);
    }
  }

  const av = body.angvel();
  if (!Number.isFinite(av.x) || !Number.isFinite(av.y) || !Number.isFinite(av.z)) {
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  } else {
    const angSq = av.x * av.x + av.y * av.y + av.z * av.z;
    if (angSq > maxAng * maxAng) {
      const s = maxAng / Math.sqrt(angSq);
      body.setAngvel({ x: av.x * s, y: av.y * s, z: av.z * s }, true);
    }
  }
}
