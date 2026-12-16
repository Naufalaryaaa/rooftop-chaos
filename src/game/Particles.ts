import * as THREE from 'three';

interface SparkParticle {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  life: number;
  sx: number;
  sy: number;
  sz: number;
}

interface DustParticle {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
}

interface Shockwave {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

interface HitFlashBurst {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

const tmpDir = new THREE.Vector3();
const tmpUp = new THREE.Vector3(0, 0, 1);

export class Particles {
  private readonly sparks: SparkParticle[] = [];
  private readonly dusts: DustParticle[] = [];
  private readonly waves: Shockwave[] = [];
  private readonly flashes: HitFlashBurst[] = [];

  constructor(scene: THREE.Scene) {
    const sparkGeo = new THREE.OctahedronGeometry(0.11, 0);
    for (let i = 0; i < 140; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.sparks.push({
        active: false,
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 18,
        age: 0,
        life: 0.35,
        sx: 0.7,
        sy: 1.75,
        sz: 0.7,
      });
    }

    const dustGeo = new THREE.IcosahedronGeometry(0.15, 1);
    for (let i = 0; i < 72; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfff8ee,
        transparent: true,
        opacity: 0.72,
      });
      const mesh = new THREE.Mesh(dustGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.dusts.push({
        active: false,
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 0.42,
        startScale: 1,
      });
    }

    const ringGeo = new THREE.RingGeometry(0.24, 0.45, 24);
    for (let i = 0; i < 22; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI * 0.5;
      mesh.visible = false;
      scene.add(mesh);
      this.waves.push({
        active: false,
        mesh,
        mat,
        age: 0,
        life: 0.3,
        maxScale: 2.8,
      });
    }

    // Crisp comic impact starburst pop at exact punch contact point!
    const flashGeo = new THREE.IcosahedronGeometry(0.32, 0);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(flashGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.flashes.push({
        active: false,
        mesh,
        mat,
        age: 0,
        life: 0.12,
        maxScale: 1.6,
      });
    }
  }

  public spawnPunchHit(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    heavy: boolean,
    dirX = 0,
    dirZ = 1,
  ): void {
    // 1. Crisp white-gold comic starburst pop right at contact!
    this.spawnFlashBurst(x, y, z, heavy ? 0xfef08a : 0xffffff, heavy ? 2.1 : 1.35, heavy ? 0.14 : 0.1);

    // 2. Angled mid-air impact shockwave facing punch direction!
    this.spawnDirectionalWave(x, y, z, dirX, dirZ, heavy ? 0xfacc15 : colorHex, heavy ? 2.5 : 1.55);

    // 3. Directional punch sparks + flying white-cyan sweat/salt droplets!
    this.spawnDirectionalSparks(x, y, z, dirX, dirZ, colorHex, heavy ? 16 : 9, heavy ? 9.5 : 6.8);
    this.spawnSweatBurst(x, y + 0.15, z, dirX, dirZ, heavy ? 10 : 6);
  }

  public spawnSweatBurst(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    count = 6,
  ): void {
    let spawned = 0;
    for (const p of this.sparks) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.28 + Math.random() * 0.2;
      p.gravity = 24;
      p.mat.color.setHex(spawned % 2 === 0 ? 0xe0f2fe : 0xffffff);
      p.mat.opacity = 0.95;
      p.mesh.position.set(x, y, z);
      p.sx = 0.45;
      p.sy = 1.25;
      p.sz = 0.45;
      p.mesh.scale.set(p.sx, p.sy, p.sz);
      p.mesh.visible = true;

      const spread = (Math.random() - 0.5) * 1.3;
      const baseAngle = Math.atan2(dirZ, dirX) + spread;
      const speed = 3.2 + Math.random() * 5.2;
      p.vx = Math.cos(baseAngle) * speed;
      p.vy = 2.8 + Math.random() * 4.4;
      p.vz = Math.sin(baseAngle) * speed;
      p.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);

      spawned++;
      if (spawned >= count) break;
    }
  }

  public spawnGuardSpark(x: number, y: number, z: number, isParry: boolean): void {
    this.spawnFlashBurst(x, y, z, isParry ? 0xfef08a : 0x93c5fd, isParry ? 2.3 : 1.2, isParry ? 0.16 : 0.1);
    this.spawnWave(x, Math.max(0.15, y), z, isParry ? 0xfacc15 : 0x60a5fa, isParry ? 3.4 : 1.7);
    this.spawnImpact(x, y, z, isParry ? 0xfde047 : 0x93c5fd, isParry ? 18 : 7, isParry ? 2.6 : 1.3);
  }

  public spawnShikoWave(x: number, y: number, z: number, colorHex: number): void {
    this.spawnFlashBurst(x, y + 0.3, z, 0xfef08a, 3.0, 0.18);
    this.spawnWave(x, Math.max(0.05, y + 0.04), z, 0xfacc15, 7.6);
    this.spawnWave(x, Math.max(0.08, y + 0.07), z, colorHex, 5.4);
    this.spawnImpact(x, y + 0.35, z, 0xf97316, 24, 4.2);
    this.spawnDust(x, y + 0.08, z, 12);
  }

  public spawnExplosion(x: number, y: number, z: number): void {
    this.spawnFlashBurst(x, y + 0.25, z, 0xffedd5, 3.4, 0.22);
    this.spawnWave(x, Math.max(0.06, y), z, 0xf97316, 6.4);
    this.spawnWave(x, Math.max(0.08, y + 0.1), z, 0xfacc15, 4.2);
    this.spawnImpact(x, y + 0.25, z, 0xef4444, 26, 3.8);
    this.spawnDust(x, y + 0.2, z, 14, 0xfdba74);
  }

  public spawnTrailSpark(x: number, y: number, z: number, colorHex: number): void {
    for (const p of this.sparks) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.26 + Math.random() * 0.14;
      p.gravity = -4; // gentle rising energy ember!
      p.mat.color.setHex(colorHex);
      p.mat.opacity = 0.92;
      p.mesh.position.set(
        x + (Math.random() - 0.5) * 0.75,
        y + Math.random() * 0.65,
        z + (Math.random() - 0.5) * 0.75,
      );
      p.sx = 0.55;
      p.sy = 1.25;
      p.sz = 0.55;
      p.mesh.scale.set(p.sx, p.sy, p.sz);
      p.mesh.visible = true;
      p.vx = (Math.random() - 0.5) * 1.4;
      p.vy = 1.8 + Math.random() * 1.8;
      p.vz = (Math.random() - 0.5) * 1.4;
      break;
    }
  }

  public spawnPowerUpPickup(x: number, y: number, z: number, colorHex: number): void {
    this.spawnFlashBurst(x, y + 0.4, z, colorHex, 2.2, 0.18);
    this.spawnWave(x, Math.max(0.06, y), z, colorHex, 3.2);
    this.spawnImpact(x, y + 0.4, z, colorHex, 16, 2.2);
  }

  public spawnConfetti(x: number, y: number, z: number): void {
    const colors = [0xef4444, 0xf59e0b, 0x22c55e, 0x3b82f6, 0xec4899, 0xfef08a];
    let spawned = 0;
    for (const p of this.sparks) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 1.1 + Math.random() * 0.65;
      p.gravity = 6.5;
      p.mat.color.setHex(colors[spawned % colors.length]);
      p.mat.opacity = 1;
      p.mesh.position.set(x + (Math.random() - 0.5) * 0.6, y + 1.0, z + (Math.random() - 0.5) * 0.6);
      p.sx = 1.15;
      p.sy = 0.45;
      p.sz = 1.15;
      p.mesh.scale.set(p.sx, p.sy, p.sz);
      p.mesh.visible = true;

      const angle = Math.random() * Math.PI * 2;
      const speed = 1.6 + Math.random() * 3.8;
      p.vx = Math.cos(angle) * speed;
      p.vy = 4.6 + Math.random() * 4.4;
      p.vz = Math.sin(angle) * speed;
      p.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);

      spawned++;
      if (spawned >= 30) break;
    }
  }

  public spawnHugPop(x: number, y: number, z: number): void {
    this.spawnWave(x, y, z, 0xffa8c5, 1.7);
    this.spawnDust(x, y, z, 4);
  }

  public spawnThrowWhoosh(x: number, y: number, z: number, colorHex: number): void {
    this.spawnWave(x, y, z, colorHex, 2.5);
    this.spawnDust(x, y, z, 7);
    this.spawnImpact(x, y, z, 0xffffff, 7, 1.4);
  }

  private spawnDirectionalSparks(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    colorHex: number,
    count: number,
    baseSpeed: number,
  ): void {
    const baseAngle = Math.atan2(dirZ, dirX);
    let spawned = 0;
    for (const p of this.sparks) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.22 + Math.random() * 0.2;
      p.gravity = 18;
      p.mat.color.setHex(spawned % 3 === 0 ? 0xffffff : spawned % 3 === 1 ? 0xfde047 : colorHex);
      p.mat.opacity = 1;
      p.mesh.position.set(x, y, z);
      p.sx = 0.72;
      p.sy = 2.05;
      p.sz = 0.72;
      p.mesh.scale.set(p.sx, p.sy, p.sz);
      p.mesh.visible = true;

      const angle = spawned % 4 === 0 ? Math.random() * Math.PI * 2 : baseAngle + (Math.random() - 0.5) * 1.45;
      const speed = baseSpeed * (0.55 + Math.random() * 0.85);
      p.vx = Math.cos(angle) * speed;
      p.vy = 2.0 + Math.random() * 5.2;
      p.vz = Math.sin(angle) * speed;
      p.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);

      spawned++;
      if (spawned >= count) break;
    }
  }

  private spawnFlashBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    maxScale: number,
    life: number,
  ): void {
    for (const f of this.flashes) {
      if (f.active) continue;
      f.active = true;
      f.age = 0;
      f.life = life;
      f.maxScale = maxScale;
      f.mat.color.setHex(colorHex);
      f.mat.opacity = 0.96;
      f.mesh.position.set(x, y, z);
      f.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      f.mesh.scale.setScalar(0.35);
      f.mesh.visible = true;
      break;
    }
  }

  private spawnDirectionalWave(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    colorHex: number,
    maxScale: number,
  ): void {
    for (const w of this.waves) {
      if (w.active) continue;
      w.active = true;
      w.age = 0;
      w.life = 0.22;
      w.maxScale = maxScale;
      w.mat.color.setHex(colorHex);
      w.mat.opacity = 0.92;
      w.mesh.position.set(x, y, z);
      tmpDir.set(dirX, 0.22, dirZ);
      if (tmpDir.lengthSq() < 0.001) tmpDir.set(0, 0.2, 1);
      tmpDir.normalize();
      w.mesh.quaternion.setFromUnitVectors(tmpUp, tmpDir);
      w.mesh.scale.setScalar(0.35);
      w.mesh.visible = true;
      break;
    }
  }

  public spawnImpact(
    x: number,
    y: number,
    z: number,
    colorHex = 0xfef08a,
    count = 12,
    waveScale = 2.6,
  ): void {
    let spawned = 0;
    for (const p of this.sparks) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.24 + Math.random() * 0.22;
      p.gravity = 18;
      p.mat.color.setHex(spawned % 2 === 0 ? colorHex : 0xffffff);
      p.mat.opacity = 1;
      p.mesh.position.set(x, y, z);
      p.sx = 0.7;
      p.sy = 1.75;
      p.sz = 0.7;
      p.mesh.scale.set(p.sx, p.sy, p.sz);
      p.mesh.visible = true;

      const angle = Math.random() * Math.PI * 2;
      const speed = 3.8 + Math.random() * 6.8;
      p.vx = Math.cos(angle) * speed;
      p.vy = 2.4 + Math.random() * 5.2;
      p.vz = Math.sin(angle) * speed;
      p.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);

      spawned++;
      if (spawned >= count) break;
    }

    this.spawnWave(x, Math.max(0.06, y - 0.25), z, colorHex, waveScale);
  }

  public spawnKOBurst(x: number, y: number, z: number, colorHex: number): void {
    let spawned = 0;
    for (const p of this.sparks) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.55 + Math.random() * 0.35;
      p.gravity = 18;
      p.mat.color.setHex(spawned % 3 === 0 ? 0xffffff : colorHex);
      p.mat.opacity = 1;
      p.mesh.position.set(x, y, z);
      p.sx = 1.1;
      p.sy = 2.3;
      p.sz = 1.1;
      p.mesh.scale.set(p.sx, p.sy, p.sz);
      p.mesh.visible = true;

      const angle = Math.random() * Math.PI * 2;
      const speed = 2.2 + Math.random() * 4.5;
      p.vx = Math.cos(angle) * speed;
      p.vy = 8 + Math.random() * 7;
      p.vz = Math.sin(angle) * speed;
      spawned++;
      if (spawned >= 18) break;
    }
  }

  public spawnDust(
    x: number,
    y: number,
    z: number,
    count = 3,
    colorHex = 0xfff8ee,
  ): void {
    let spawned = 0;
    for (const d of this.dusts) {
      if (d.active) continue;
      d.active = true;
      d.age = 0;
      d.life = 0.34 + Math.random() * 0.18;
      d.startScale = 0.65 + Math.random() * 0.55;
      d.mat.color.setHex(colorHex);
      d.mat.opacity = 0.68;
      d.mesh.position.set(
        x + (Math.random() - 0.5) * 0.32,
        y,
        z + (Math.random() - 0.5) * 0.32,
      );
      d.mesh.scale.setScalar(d.startScale);
      d.mesh.visible = true;
      d.vx = (Math.random() - 0.5) * 1.9;
      d.vy = 0.75 + Math.random() * 1.1;
      d.vz = (Math.random() - 0.5) * 1.9;

      spawned++;
      if (spawned >= count) break;
    }
  }

  public spawnWave(
    x: number,
    y: number,
    z: number,
    colorHex = 0xfef08a,
    maxScale = 2.6,
  ): void {
    for (const w of this.waves) {
      if (w.active) continue;
      w.active = true;
      w.age = 0;
      w.life = 0.28;
      w.maxScale = maxScale;
      w.mat.color.setHex(colorHex);
      w.mat.opacity = 0.9;
      w.mesh.position.set(x, y, z);
      w.mesh.rotation.set(-Math.PI * 0.5, 0, 0);
      w.mesh.scale.setScalar(0.45);
      w.mesh.visible = true;
      break;
    }
  }

  public update(dt: number): void {
    for (const p of this.sparks) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += 12 * dt;
      p.mesh.rotation.y += 10 * dt;
      const t = p.age / p.life;
      p.mat.opacity = 1 - t;
      const s = 1 - t * 0.65;
      p.mesh.scale.set(p.sx * s, p.sy * s, p.sz * s);
    }

    for (const d of this.dusts) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      const t = d.age / d.life;
      d.mat.opacity = 0.68 * (1 - t);
      d.mesh.scale.setScalar(d.startScale * (1 + t * 0.9));
    }

    for (const w of this.waves) {
      if (!w.active) continue;
      w.age += dt;
      if (w.age >= w.life) {
        w.active = false;
        w.mesh.visible = false;
        continue;
      }
      const t = w.age / w.life;
      const ease = 1 - Math.pow(1 - t, 3);
      w.mesh.scale.setScalar(0.45 + ease * w.maxScale);
      w.mat.opacity = 0.88 * (1 - t);
    }

    for (const f of this.flashes) {
      if (!f.active) continue;
      f.age += dt;
      if (f.age >= f.life) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      const t = f.age / f.life;
      const ease = 1 - Math.pow(1 - t, 2);
      f.mesh.scale.setScalar(0.35 + ease * f.maxScale);
      f.mat.opacity = 0.95 * (1 - t);
      f.mesh.rotation.y += 18 * dt;
    }
  }
}
