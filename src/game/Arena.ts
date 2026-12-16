import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clampBodyVelocities, makeCollisionGroups } from '../physics/pdController';
import type { PowerUpType, TileState } from '../types';
import {
  createApartmentFacadeTexture,
  createSumoDohyoDecalTexture,
} from './ProceduralTextures';

export const TILE_COLLISION_GROUP = makeCollisionGroups(0x0001, 0xffff);
export const PROP_COLLISION_GROUP = makeCollisionGroups(0x0100, 0xffff);

export const ROOF_HALF_W = 10.0; // X: [-10, +10] (20m wide)
export const ROOF_HALF_D = 8.0; // Z: [-8, +8] (16m deep)

interface RooftopProp {
  body: RAPIER.RigidBody;
  mesh: THREE.Group;
}

export interface ArenaPowerUp {
  id: number;
  type: PowerUpType;
  x: number;
  z: number;
  age: number;
  life: number;
  mesh: THREE.Group;
  beam: THREE.Mesh;
}

interface ChaosBarrel {
  body: RAPIER.RigidBody;
  mesh: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  fuseTimer: number;
  maxFuse: number;
  exploded: boolean;
}

export interface EnvironmentHandle {
  update(dt: number): void;
  setSuddenDeath(active: boolean): void;
  setWind(wx: number, wz: number): void;
  dispose(): void;
}

/**
 * Builds the realistic golden-hour urban sky, lighting rig, IBL, and surrounding
 * multi-story apartment skyline framing the hero 20m x 16m apartment rooftop GLB.
 */
export function createEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
): EnvironmentHandle {
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(d: T): T => {
    disposables.push(d);
    return d;
  };

  // Soft daylight IBL for smooth vinyl-skin sheen & realistic concrete/steel reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  const envRT = track(pmrem.fromScene(envScene, 0.04));
  envScene.dispose();
  pmrem.dispose();
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.56;

  // Golden late-afternoon urban sky gradient
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 4;
  skyCanvas.height = 256;
  const sctx = skyCanvas.getContext('2d')!;
  const grad = sctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#4a85c5');
  grad.addColorStop(0.36, '#87b8e0');
  grad.addColorStop(0.68, '#ebd0b3');
  grad.addColorStop(0.88, '#f0b68a');
  grad.addColorStop(1.0, '#df9c76');
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 4, 256);

  const skyTex = track(new THREE.CanvasTexture(skyCanvas));
  skyTex.colorSpace = THREE.SRGBColorSpace;
  scene.background = skyTex;
  scene.fog = new THREE.Fog('#e6c2a5', 44, 138);

  // Subtle sun disc in rear-right golden sky
  const sunDiscGeo = track(new THREE.SphereGeometry(4.5, 20, 16));
  const sunDiscMat = track(
    new THREE.MeshBasicMaterial({ color: 0xfff3d4, fog: false }),
  );
  const sunDisc = new THREE.Mesh(sunDiscGeo, sunDiscMat);
  sunDisc.position.set(38, 28, -68);
  scene.add(sunDisc);

  // Warm late-afternoon lighting rig covering the spacious 20m x 16m rooftop
  const hemi = new THREE.HemisphereLight('#d4e9ff', '#b98b6c', 1.0);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#fff0cf', 2.55);
  sun.position.set(17, 23, 15);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 2.0;
  sun.shadow.camera.near = 6;
  sun.shadow.camera.far = 62;
  sun.shadow.camera.left = -13.5;
  sun.shadow.camera.right = 13.5;
  sun.shadow.camera.top = 13.0;
  sun.shadow.camera.bottom = -13.0;
  sun.shadow.bias = -0.0007;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);

  const rim = new THREE.DirectionalLight('#9ec7f5', 0.66);
  rim.position.set(-18, 10, -16);
  scene.add(rim);

  // =========================================================================
  // REALISTIC SURROUNDING URBAN APARTMENT SKYLINE
  // Positioned cleanly outside [-14..14, -12..12] so zero overlap with hero roof!
  // =========================================================================
  const cityGroup = new THREE.Group();
  const neighborPalettes: Array<[string, string]> = [
    ['#c9c2b8', '#a8a096'], // warm urban concrete
    ['#babdc2', '#9599a1'], // cool gray apartment tower
    ['#cbb6a4', '#ac9785'], // muted sandstone stucco
    ['#a9b0b5', '#878e94'], // steel-gray mid-rise
    ['#d4cabd', '#b5aa9d'], // light beige residential block
  ];

  const facadeMats = neighborPalettes.map(([wall, band], idx) => {
    const tex = track(createApartmentFacadeTexture(wall, band, 5, 10, 1200 + idx * 41));
    return track(new THREE.MeshLambertMaterial({ map: tex }));
  });

  const roofCapMat = track(new THREE.MeshLambertMaterial({ color: 0x878b91 }));
  const pentWallMat = track(new THREE.MeshLambertMaterial({ color: 0xbcb6ad }));
  const boxGeo = track(new THREE.BoxGeometry(1, 1, 1));

  // Matching the Blender urban apartment layout (converted Blender Y -> Three.js -Z)
  const skylineSpecs: Array<[number, number, number, number, number, number]> = [
    // [x, z, w, d, h, topY]
    // Near-mid urban blocks behind & beside hero roof
    [-22, -17, 11, 9, 28, 7.5],
    [-7.5, -24, 12, 10, 32, 10.5],
    [8.5, -23, 11, 9, 29, 8.2],
    [22.5, -16, 10, 10, 26, 6.4],
    [-23.5, -1, 10, 11, 25, 2.5],
    [24.0, 0, 11, 10, 27, 4.2],
    [-22.0, 15, 10, 9, 22, -3.5],
    [22.5, 14, 10, 9, 23, -2.8],
    // Tall downtown apartment towers in background
    [-35, -35, 13, 12, 44, 18.0],
    [-16, -42, 14, 12, 50, 22.5],
    [2, -44, 13, 13, 54, 24.5],
    [20, -40, 14, 11, 46, 19.0],
    [37, -31, 12, 12, 40, 15.5],
    [-39, -14, 12, 11, 36, 12.0],
    [40, -12, 13, 12, 39, 14.0],
    [-37, 7, 11, 11, 30, 5.0],
    [38, 9, 12, 11, 32, 6.2],
    [-27, -30, 10, 10, 37, 13.5],
    [12, -34, 10, 10, 38, 14.5],
    [29, -25, 10, 9, 34, 11.2],
  ];

  // Merge all 20 surrounding towers, roof caps & penthouses by material (~50 draw calls -> 7 draw calls!)
  const facadeBuckets: THREE.BufferGeometry[][] = facadeMats.map(() => []);
  const capGeos: THREE.BufferGeometry[] = [];
  const pentGeos: THREE.BufferGeometry[] = [];
  const baseUnitBox = new THREE.BoxGeometry(1, 1, 1);

  const pushScaledBox = (
    arr: THREE.BufferGeometry[],
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
  ) => {
    const g = baseUnitBox.clone();
    g.scale(sx, sy, sz);
    g.translate(px, py, pz);
    arr.push(g);
  };

  skylineSpecs.forEach(([bx, bz, bw, bd, bh, topY], idx) => {
    pushScaledBox(facadeBuckets[idx % facadeMats.length], bw, bh, bd, bx, topY - bh * 0.5, bz);
    pushScaledBox(capGeos, bw + 0.35, 0.52, bd + 0.35, bx, topY + 0.26, bz);
    if (idx % 2 === 0) {
      const pw = bw * 0.34;
      const pd = bd * 0.32;
      const ph = 2.6 + (idx % 3) * 0.7;
      pushScaledBox(
        pentGeos,
        pw,
        ph,
        pd,
        bx + ((idx % 3) - 1) * 1.1,
        topY + ph * 0.5 + 0.48,
        bz - 0.6,
      );
    }
  });
  baseUnitBox.dispose();
  boxGeo.dispose();

  facadeBuckets.forEach((geos, idx) => {
    if (geos.length === 0) return;
    const merged = track(mergeGeometries(geos, false)!);
    for (const g of geos) g.dispose();
    cityGroup.add(new THREE.Mesh(merged, facadeMats[idx]));
  });
  if (capGeos.length > 0) {
    const merged = track(mergeGeometries(capGeos, false)!);
    for (const g of capGeos) g.dispose();
    cityGroup.add(new THREE.Mesh(merged, roofCapMat));
  }
  if (pentGeos.length > 0) {
    const merged = track(mergeGeometries(pentGeos, false)!);
    for (const g of pentGeos) g.dispose();
    cityGroup.add(new THREE.Mesh(merged, pentWallMat));
  }
  scene.add(cityGroup);

  // Subtle high drifting golden clouds (merged into 1 geometry per cloud -> 6 draw calls instead of 18!)
  const puffBase = new THREE.SphereGeometry(1, 10, 8);
  const puffParts: THREE.BufferGeometry[] = [];
  const puffs: Array<[number, number, number, number]> = [
    [-1.5, -0.1, 0, 1.15],
    [0, 0.35, 0.15, 1.65],
    [1.55, -0.05, -0.1, 1.2],
  ];
  for (const [ox, oy, oz, s] of puffs) {
    const pg = puffBase.clone();
    pg.scale(s * 1.4, s * 0.72, s * 0.95);
    pg.translate(ox, oy, oz);
    puffParts.push(pg);
  }
  puffBase.dispose();
  const cloudGeo = track(mergeGeometries(puffParts, false)!);
  for (const pg of puffParts) pg.dispose();

  const cloudMat = track(
    new THREE.MeshLambertMaterial({
      color: 0xfff5eb,
      emissive: 0xffcfa8,
      emissiveIntensity: 0.22,
    }),
  );

  const clouds: Array<{ group: THREE.Object3D; speed: number; baseZ: number }> = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(cloudGeo, cloudMat);
    const z = -28 - (i % 3) * 11;
    m.position.set(-44 + i * 16, 13.5 + (i % 3) * 3.2, z);
    scene.add(m);
    clouds.push({ group: m, speed: 0.45 + (i % 3) * 0.2, baseZ: z });
  }

  // Pre-allocated 3D rooftop wind-gust streaks (shown during ANGIN TOPAN chaos event!)
  const windGeo = track(new THREE.BoxGeometry(0.055, 0.03, 2.3));
  const windMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
  );
  const windStreaks: Array<{ mesh: THREE.Mesh; speed: number }> = [];
  for (let i = 0; i < 18; i++) {
    const mesh = new THREE.Mesh(windGeo, windMat);
    mesh.position.set(
      (Math.random() - 0.5) * 20,
      0.55 + Math.random() * 2.8,
      (Math.random() - 0.5) * 16,
    );
    mesh.visible = false;
    scene.add(mesh);
    windStreaks.push({ mesh, speed: 15 + Math.random() * 10 });
  }

  let windX = 0;
  let windZ = 0;
  let suddenDeathTarget = 0;
  let suddenDeathBlend = 0;
  const normalFogColor = new THREE.Color('#e6c2a5');
  const suddenFogColor = new THREE.Color('#e07b5a');
  const normalSunColor = new THREE.Color('#fff0cf');
  const suddenSunColor = new THREE.Color('#ff9d6e');

  return {
    setSuddenDeath(active: boolean) {
      suddenDeathTarget = active ? 1 : 0;
    },
    setWind(wx: number, wz: number) {
      windX = wx;
      windZ = wz;
    },
    update(dt: number) {
      for (const c of clouds) {
        c.group.position.x += c.speed * dt;
        if (c.group.position.x > 52) {
          c.group.position.x = -52;
          c.group.position.z = c.baseZ;
        }
      }

      if (Math.abs(suddenDeathTarget - suddenDeathBlend) > 0.002) {
        suddenDeathBlend += (suddenDeathTarget - suddenDeathBlend) * Math.min(1, dt * 2.4);
        if (scene.fog instanceof THREE.Fog) {
          scene.fog.color.lerpColors(normalFogColor, suddenFogColor, suddenDeathBlend);
        }
        sun.color.lerpColors(normalSunColor, suddenSunColor, suddenDeathBlend);
        sun.intensity = 2.55 + suddenDeathBlend * 0.35;
      }

      const windMag = Math.hypot(windX, windZ);
      const showWind = windMag > 0.25;
      if (showWind) {
        const nx = windX / windMag;
        const nz = windZ / windMag;
        const yaw = Math.atan2(nx, nz);
        for (const ws of windStreaks) {
          ws.mesh.visible = true;
          ws.mesh.rotation.y = yaw;
          ws.mesh.position.x += nx * ws.speed * dt;
          ws.mesh.position.z += nz * ws.speed * dt;
          if (
            ws.mesh.position.x > 12 ||
            ws.mesh.position.x < -12 ||
            ws.mesh.position.z > 10 ||
            ws.mesh.position.z < -10
          ) {
            ws.mesh.position.set(
              (Math.random() - 0.5) * 18 - nx * 8,
              0.45 + Math.random() * 2.7,
              (Math.random() - 0.5) * 14 - nz * 6,
            );
          }
        }
      } else {
        for (const ws of windStreaks) {
          if (ws.mesh.visible) ws.mesh.visible = false;
        }
      }
    },
    dispose() {
      scene.remove(sunDisc, hemi, sun, rim, cityGroup);
      for (const c of clouds) scene.remove(c.group);
      for (const ws of windStreaks) scene.remove(ws.mesh);
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Spacious 20m x 16m SOLID realistic apartment rooftop arena loaded from
 * Blender 5.3's apartment_rooftop.glb — ZERO falling grid tiles!
 * Features exact static Rapier colliders for the solid concrete slab, low knee-high
 * throwable parapets, open front & side drop-off edges, stairwell penthouse,
 * HVAC chiller, water tank tower, walkable skylight, planters, and kickable props.
 */
export class Arena {
  private readonly group = new THREE.Group();
  private readonly props: RooftopProp[] = [];
  private readonly powerUps: ArenaPowerUp[] = [];
  private readonly barrels: ChaosBarrel[] = [];
  private readonly ownedDisposables: Array<{ dispose(): void }> = [];
  private nextPowerUpId = 1;

  private readonly scene: THREE.Scene;
  private readonly world: RAPIER.World;
  private readonly rooftopModel: THREE.Object3D;

  constructor(
    scene: THREE.Scene,
    world: RAPIER.World,
    rooftopTemplate: THREE.Object3D,
  ) {
    this.scene = scene;
    this.world = world;

    // Mount the pre-styled Blender 5.3 apartment_rooftop.glb directly (no tiles!)
    this.rooftopModel = rooftopTemplate;
    this.group.add(this.rooftopModel);

    // Build exact static Rapier colliders matching apartment_rooftop.glb (Blender Y -> Three.js -Z)
    this.buildStaticColliders();

    // Weathered painted Japanese Sumo Dohyo ring (tawara straw border + shikirisen starting lines!)
    const dohyoTex = this.track(createSumoDohyoDecalTexture());
    const dohyoGeo = this.track(new THREE.PlaneGeometry(9.4, 9.4));
    const dohyoMat = this.track(
      new THREE.MeshBasicMaterial({
        map: dohyoTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.9,
      }),
    );
    const sumoRing = new THREE.Mesh(dohyoGeo, dohyoMat);
    sumoRing.rotation.x = -Math.PI * 0.5;
    sumoRing.position.set(0, 0.014, 1.0);
    this.group.add(sumoRing);

    // 2 lightweight kickable rooftop props in the open concrete yard
    this.spawnKickableProps();

    this.scene.add(this.group);
  }

  private addFixedBox(
    hx: number,
    hy: number,
    hz: number,
    cx: number,
    cy: number,
    cz: number,
    group = PROP_COLLISION_GROUP,
    friction = 0.65,
    restitution = 0.25,
  ): void {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setFriction(friction)
        .setRestitution(restitution)
        .setCollisionGroups(group),
      body,
    );
  }

  private buildStaticColliders(): void {
    // 1. Main 20m x 16m SOLID poured concrete rooftop slab (top surface exact at y = 0.0)
    //    Very low restitution (0.03) so knocked-down humans THUD & SLIDE heavily with ZERO balloon bounce!
    this.addFixedBox(
      ROOF_HALF_W,
      0.4,
      ROOF_HALF_D,
      0,
      -0.4,
      0,
      TILE_COLLISION_GROUP,
      0.86,
      0.03,
    );

    // 2. Walkable low skylight curb on left mid-arena (x=-7.2, z=+0.4, top y=0.41)
    this.addFixedBox(1.34, 0.205, 0.88, -7.2, 0.205, 0.4, TILE_COLLISION_GROUP, 0.78, 0.04);

    // 3. Back parapet + chain-link security fence (z = -7.79)
    this.addFixedBox(10.0, 1.4, 0.24, 0, 1.4, -7.79, PROP_COLLISION_GROUP, 0.48, 0.06);

    // 4. Left perimeter: rear corner fence + low knee-high parapet (0.54m — throwable over!)
    //    Front-left z in [+2.9..+7.8] is OPEN drop-off!
    this.addFixedBox(0.24, 1.25, 2.0, -9.79, 1.25, -5.8, PROP_COLLISION_GROUP, 0.48, 0.06);
    this.addFixedBox(0.24, 0.27, 3.35, -9.79, 0.27, -0.45, PROP_COLLISION_GROUP, 0.55, 0.05);

    // 5. Right perimeter: rear corner fence + low knee-high parapet (0.54m — throwable over!)
    //    Front-right z in [+1.1..+7.8] is HUGE 6.7m OPEN drop-off!
    this.addFixedBox(0.24, 1.25, 1.9, 9.79, 1.25, -5.9, PROP_COLLISION_GROUP, 0.48, 0.06);
    this.addFixedBox(0.24, 0.27, 2.55, 9.79, 0.27, -1.45, PROP_COLLISION_GROUP, 0.55, 0.05);

    // 6. Front edge (z = +7.81): HUGE 12.8m OPEN DROP-OFF in center (x in [-6.4..+6.4])!
    //    Only low 0.22m ankle corner curbs at far-left & far-right
    this.addFixedBox(1.8, 0.12, 0.2, -8.2, 0.12, 7.81, PROP_COLLISION_GROUP, 0.55, 0.05);
    this.addFixedBox(1.8, 0.12, 0.2, 8.2, 0.12, 7.81, PROP_COLLISION_GROUP, 0.55, 0.05);

    // 7. Stairwell Penthouse (Left-Rear: x=-5.6, z=-5.4)
    this.addFixedBox(2.55, 1.88, 1.92, -5.6, 1.88, -5.4, PROP_COLLISION_GROUP, 0.55, 0.05);

    // 8. Industrial HVAC Chiller + Flanged Air Duct (Center-Rear: x=+0.4, z=-5.85)
    this.addFixedBox(1.64, 0.88, 0.84, 0.4, 0.88, -5.85, PROP_COLLISION_GROUP, 0.55, 0.05);
    this.addFixedBox(1.0, 0.6, 0.4, -2.05, 0.6, -6.0, PROP_COLLISION_GROUP, 0.55, 0.05);

    // 9. Blue Water Tank Steel Tower Stand (Right-Rear: x=+6.0, z=-5.5)
    this.addFixedBox(1.08, 1.9, 1.08, 6.0, 1.9, -5.5, PROP_COLLISION_GROUP, 0.55, 0.05);

    // 10. Concrete Planter Troughs (Left: x=-8.8, z=+3.8; Right: x=+8.7, z=-1.2)
    this.addFixedBox(0.56, 0.32, 1.14, -8.8, 0.32, 3.8, PROP_COLLISION_GROUP, 0.65, 0.05);
    this.addFixedBox(0.56, 0.32, 1.14, 8.7, 0.32, -1.2, PROP_COLLISION_GROUP, 0.65, 0.05);

    // 11. Stacked Wooden Pallets & Crates (x=-7.7, z=-2.95)
    this.addFixedBox(0.76, 0.34, 0.64, -7.7, 0.34, -2.95, PROP_COLLISION_GROUP, 0.65, 0.05);
  }

  private spawnKickableProps(): void {
    // 1. Kickable orange rooftop safety cone (uses real directional sun shadow, no fake blob circle!)
    const coneBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(-4.6, 0.42, 4.4)
        .setLinearDamping(0.6)
        .setAngularDamping(1.1),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(0.32, 0.22)
        .setMass(0.32)
        .setFriction(0.65)
        .setRestitution(0.16)
        .setCollisionGroups(PROP_COLLISION_GROUP),
      coneBody,
    );

    const coneGroup = new THREE.Group();
    const coneMat = this.track(new THREE.MeshStandardMaterial({ color: 0xe65a22, roughness: 0.45 }));
    const stripeMat = this.track(new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.4 }));
    const base = new THREE.Mesh(this.track(new RoundedBoxGeometry(0.48, 0.07, 0.48, 2, 0.02)), coneMat);
    base.position.y = -0.28;
    base.castShadow = true;
    const spire = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.19, 0.6, 12)), coneMat);
    spire.position.y = 0.04;
    spire.castShadow = true;
    const stripe = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.1, 0.14, 0.13, 12)), stripeMat);
    stripe.position.y = 0.07;
    coneGroup.add(base, spire, stripe);
    coneGroup.position.set(-4.6, 0.42, 4.4);
    this.group.add(coneGroup);
    this.props.push({ body: coneBody, mesh: coneGroup });

    // 2. Kickable blue plastic crate
    const crateBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(5.2, 0.35, 3.6)
        .setLinearDamping(0.65)
        .setAngularDamping(1.15),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.28, 0.22, 0.24)
        .setMass(0.42)
        .setFriction(0.68)
        .setRestitution(0.14)
        .setCollisionGroups(PROP_COLLISION_GROUP),
      crateBody,
    );

    const crateGroup = new THREE.Group();
    const crateMat = this.track(new THREE.MeshStandardMaterial({ color: 0x35628b, roughness: 0.5 }));
    const crateMesh = new THREE.Mesh(
      this.track(new RoundedBoxGeometry(0.56, 0.44, 0.48, 2, 0.03)),
      crateMat,
    );
    crateMesh.castShadow = true;
    crateMesh.receiveShadow = true;
    crateGroup.add(crateMesh);
    crateGroup.position.set(5.2, 0.35, 3.6);
    this.group.add(crateGroup);
    this.props.push({ body: crateBody, mesh: crateGroup });
  }

  public spawnPowerUp(type: PowerUpType, x: number, z: number): void {
    const itemGroup = new THREE.Group();
    let beamColor = 0xfacc15;

    if (type === 'giant') {
      // Giant Japanese Onigiri (rice ball + dark nori wrap!)
      beamColor = 0xfef08a;
      const riceMat = this.track(
        new THREE.MeshStandardMaterial({
          color: 0xfffdf5,
          emissive: 0xfde68a,
          emissiveIntensity: 0.28,
          roughness: 0.45,
        }),
      );
      const noriMat = this.track(
        new THREE.MeshStandardMaterial({ color: 0x16241a, roughness: 0.6 }),
      );
      const rice = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.42, 0.58, 3)), riceMat);
      rice.scale.set(1.1, 1.0, 0.72);
      rice.castShadow = true;
      const nori = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.32, 0.26, 0.38)), noriMat);
      nori.position.y = -0.15;
      itemGroup.add(rice, nori);
    } else if (type === 'spicy') {
      // Blazing Red Wasabi Chili!
      beamColor = 0xf97316;
      const chiliMat = this.track(
        new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0xf97316,
          emissiveIntensity: 0.65,
          roughness: 0.25,
        }),
      );
      const stemMat = this.track(new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.4 }));
      const body = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.22, 0.72, 10)), chiliMat);
      body.rotation.z = Math.PI + 0.35;
      body.castShadow = true;
      const stem = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.04, 0.05, 0.22, 8)), stemMat);
      stem.position.set(-0.14, 0.36, 0);
      stem.rotation.z = 0.4;
      itemGroup.add(body, stem);
    } else if (type === 'rage') {
      // Golden Taiko Lightning Orb!
      beamColor = 0xfacc15;
      const orbMat = this.track(
        new THREE.MeshStandardMaterial({
          color: 0xfde047,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.95,
          roughness: 0.18,
          metalness: 0.35,
        }),
      );
      const orb = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.36, 0)), orbMat);
      orb.castShadow = true;
      itemGroup.add(orb);
    } else {
      // Iron Belly Shield Crystal!
      beamColor = 0x38bdf8;
      const shieldMat = this.track(
        new THREE.MeshStandardMaterial({
          color: 0x93c5fd,
          emissive: 0x0284c7,
          emissiveIntensity: 0.55,
          roughness: 0.16,
          metalness: 0.78,
        }),
      );
      const shield = new THREE.Mesh(this.track(new THREE.DodecahedronGeometry(0.34, 0)), shieldMat);
      shield.castShadow = true;
      itemGroup.add(shield);
    }

    itemGroup.position.set(x, 6.5, z);
    this.group.add(itemGroup);

    // Tall vertical beacon light pillar (NO flat ground circle!)
    const beamMat = this.track(
      new THREE.MeshBasicMaterial({
        color: beamColor,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const beam = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.28, 0.34, 7.5, 12, 1, true)), beamMat);
    beam.position.set(x, 3.75, z);
    this.group.add(beam);

    this.powerUps.push({
      id: this.nextPowerUpId++,
      type,
      x,
      z,
      age: 0,
      life: 16.0,
      mesh: itemGroup,
      beam,
    });
  }

  public getActivePowerUps(): ReadonlyArray<ArenaPowerUp> {
    return this.powerUps;
  }

  public consumePowerUp(id: number): ArenaPowerUp | null {
    const idx = this.powerUps.findIndex((p) => p.id === id);
    if (idx < 0) return null;
    const item = this.powerUps[idx];
    this.powerUps.splice(idx, 1);
    this.group.remove(item.mesh, item.beam);
    return item;
  }

  public spawnChaosBarrel(x: number, z: number): void {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, 7.2, z)
        .setLinearDamping(0.32)
        .setAngularDamping(0.65)
        .setCcdEnabled(true),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(0.42, 0.32)
        .setMass(0.85)
        .setFriction(0.45)
        .setRestitution(0.28)
        .setCollisionGroups(PROP_COLLISION_GROUP),
      body,
    );

    const mesh = new THREE.Group();
    const bodyMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        emissive: 0x7f1d1d,
        emissiveIntensity: 0.35,
        roughness: 0.36,
        metalness: 0.25,
      }),
    );
    const bandMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.4,
        metalness: 0.2,
      }),
    );
    const cyl = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.32, 0.32, 0.84, 14)), bodyMat);
    cyl.castShadow = true;
    const bandTop = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.335, 0.335, 0.11, 14)), bandMat);
    bandTop.position.y = 0.22;
    const bandBot = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.335, 0.335, 0.11, 14)), bandMat);
    bandBot.position.y = -0.22;
    mesh.add(cyl, bandTop, bandBot);
    mesh.position.set(x, 7.2, z);
    this.group.add(mesh);

    this.barrels.push({
      body,
      mesh,
      bodyMat,
      fuseTimer: 5.8,
      maxFuse: 5.8,
      exploded: false,
    });
  }

  /** Lets fighters smack/dash the explosive barrel toward opponents! */
  public knockNearbyBarrels(x: number, y: number, z: number, dirX: number, dirZ: number, force: number): boolean {
    let hitAny = false;
    for (const b of this.barrels) {
      if (b.exploded) continue;
      const bp = b.body.translation();
      const d = Math.hypot(bp.x - x, bp.y - y, bp.z - z);
      if (d < 1.55) {
        b.body.applyImpulse({ x: dirX * force, y: 2.8, z: dirZ * force }, true);
        b.fuseTimer = Math.min(b.fuseTimer, 1.8);
        hitAny = true;
      }
    }
    return hitAny;
  }

  public update(dt: number, _elapsedRoundTime: number): Array<{ x: number; y: number; z: number }> {
    for (const p of this.props) {
      clampBodyVelocities(p.body, 18, 16);
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      if (t.y < -20) {
        p.mesh.visible = false;
      }
    }

    // Animate floating rooftop power-ups
    for (let i = this.powerUps.length - 1; i >= 0; i--) {
      const pu = this.powerUps[i];
      pu.age += dt;
      if (pu.age >= pu.life) {
        this.group.remove(pu.mesh, pu.beam);
        this.powerUps.splice(i, 1);
        continue;
      }
      // Smooth sky drop-in over first 0.75s, then gentle float & spin!
      const dropT = Math.min(1, pu.age / 0.75);
      const dropEase = 1 - Math.pow(1 - dropT, 3);
      const hoverY = THREE.MathUtils.lerp(6.5, 0.78, dropEase) + Math.sin(pu.age * 4.2) * 0.14;
      pu.mesh.position.set(pu.x, hoverY, pu.z);
      pu.mesh.rotation.y += dt * 2.4;

      const beamMat = pu.beam.material as THREE.MeshBasicMaterial;
      if (pu.age < 2.2) {
        beamMat.opacity = 0.34 * (1 - pu.age / 2.2);
        pu.beam.visible = true;
      } else {
        pu.beam.visible = false;
      }
      // Blink fast in last 3s before expiring
      if (pu.life - pu.age < 3.0) {
        pu.mesh.visible = Math.floor(pu.age * 10) % 2 === 0;
      }
    }

    // Step ticking Explosive Chaos Barrels
    const explosions: Array<{ x: number; y: number; z: number }> = [];
    for (let i = this.barrels.length - 1; i >= 0; i--) {
      const b = this.barrels[i];
      if (b.exploded) continue;
      clampBodyVelocities(b.body, 22, 18);
      const t = b.body.translation();
      const r = b.body.rotation();
      b.mesh.position.set(t.x, t.y, t.z);
      b.mesh.quaternion.set(r.x, r.y, r.z, r.w);

      if (t.y < -15) {
        b.exploded = true;
        this.group.remove(b.mesh);
        this.barrels.splice(i, 1);
        continue;
      }

      b.fuseTimer -= dt;
      const urgency = 1 - Math.max(0, b.fuseTimer / b.maxFuse);
      const blink = Math.sin(b.fuseTimer * (8 + urgency * 32)) > 0;
      b.bodyMat.emissive.setHex(blink ? 0xfacc15 : 0x7f1d1d);
      b.bodyMat.emissiveIntensity = blink ? 0.9 + urgency * 1.1 : 0.3;
      const swell = 1 + (b.fuseTimer < 1.2 ? (1.2 - b.fuseTimer) * 0.24 : 0);
      b.mesh.scale.setScalar(swell);

      if (b.fuseTimer <= 0) {
        b.exploded = true;
        explosions.push({ x: t.x, y: t.y, z: t.z });
        this.group.remove(b.mesh);
        this.world.removeRigidBody(b.body);
        this.barrels.splice(i, 1);
      }
    }
    return explosions;
  }

  /** Solid apartment rooftop: intact everywhere inside the 20m x 16m slab, gone past the drop edge. */
  public getTileStateAt(x: number, z: number): TileState {
    if (Math.abs(x) <= ROOF_HALF_W + 0.05 && Math.abs(z) <= ROOF_HALF_D + 0.05) {
      return 'intact';
    }
    return 'gone';
  }

  /** True if close to one of the open rooftop drop-off edges (Front, Front-Right, or Front-Left). */
  public isNearDropEdge(x: number, z: number, margin = 1.35): boolean {
    if (z > ROOF_HALF_D - margin) return true;
    if (x > ROOF_HALF_W - margin && z > 0.6) return true;
    if (x < -ROOF_HALF_W + margin && z > 2.4) return true;
    return false;
  }

  /**
   * Computes a normalized direction toward the nearest OPEN drop-off edge
   * (avoiding the rear chain-link fence so bots throw opponents cleanly off the roof!).
   */
  public getNearestDropEdgeDir(
    x: number,
    z: number,
    out = new THREE.Vector2(),
  ): THREE.Vector2 {
    const distFront = Math.max(0.1, ROOF_HALF_D - z);
    const distRight = z > -0.5 ? Math.max(0.1, ROOF_HALF_W - x) : 99;
    const distLeft = z > 1.5 ? Math.max(0.1, x + ROOF_HALF_W) : 99;

    if (distRight < distFront && distRight < distLeft) {
      return out.set(1, 0.18).normalize();
    }
    if (distLeft < distFront && distLeft < distRight) {
      return out.set(-1, 0.22).normalize();
    }
    // Default: straight toward the massive open front drop-off (+Z)!
    const aimX = THREE.MathUtils.clamp(x * 0.15, -0.35, 0.35);
    return out.set(aimX, 1).normalize();
  }

  public getSafeRadius(): number {
    return 8.6;
  }

  public getSafeCenterTarget(
    _fromX: number,
    _fromZ: number,
    out = new THREE.Vector3(),
  ): THREE.Vector3 {
    return out.set(0, 0, 1.0);
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.ownedDisposables.push(d);
    return d;
  }

  public dispose(): void {
    // Detach shared GLB template before disposing arena-owned helpers
    this.group.remove(this.rooftopModel);
    this.scene.remove(this.group);
    for (const d of this.ownedDisposables) d.dispose();
  }
}
