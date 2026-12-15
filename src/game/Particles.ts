import * as THREE from 'three';

interface SparkParticle {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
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

export class Particles {
  private readonly sparks: SparkParticle[] = [];
  private readonly dusts: DustParticle[] = [];
  private readonly waves: Shockwave[] = [];

  constructor(scene: THREE.Scene) {
    const sparkGeo = new THREE.OctahedronGeometry(0.11, 0);
    for (let i = 0; i < 80; i++) {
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
        age: 0,
        life: 0.35,
      });
    }

    const dustGeo = new THREE.IcosahedronGeometry(0.15, 1);
    for (let i = 0; i < 56; i++) {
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

    const ringGeo = new THREE.RingGeometry(0.26, 0.44, 24);
    for (let i = 0; i < 14; i++) {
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
  }

  public spawnPunchHit(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    heavy: boolean,
  ): void {
    this.spawnImpact(x, y, z, colorHex, heavy ? 16 : 8, heavy ? 2.6 : 1.55);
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
      p.mat.color.setHex(spawned % 2 === 0 ? colorHex : 0xffffff);
      p.mat.opacity = 1;
      p.mesh.position.set(x, y, z);
      p.mesh.scale.set(0.7, 1.75, 0.7);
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
      p.mat.color.setHex(spawned % 3 === 0 ? 0xffffff : colorHex);
      p.mat.opacity = 1;
      p.mesh.position.set(x, y, z);
      p.mesh.scale.set(1.1, 2.3, 1.1);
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

  public spawnDust(x: number, y: number, z: number, count = 3): void {
    let spawned = 0;
    for (const d of this.dusts) {
      if (d.active) continue;
      d.active = true;
      d.age = 0;
      d.life = 0.34 + Math.random() * 0.18;
      d.startScale = 0.65 + Math.random() * 0.55;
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
      p.vy -= 18 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += 12 * dt;
      p.mesh.rotation.y += 10 * dt;
      const t = p.age / p.life;
      p.mat.opacity = 1 - t;
      const s = 1 - t * 0.65;
      p.mesh.scale.set(0.7 * s, 1.75 * s, 0.7 * s);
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
      w.mat.opacity = 0.85 * (1 - t);
    }
  }
}
