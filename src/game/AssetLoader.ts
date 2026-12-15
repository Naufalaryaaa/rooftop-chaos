import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createApartmentFacadeTexture } from './ProceduralTextures';

export interface LoadedGameAssets {
  rooftopGltf: GLTF;
  sumoGltf: GLTF;
}

let cachedAssets: LoadedGameAssets | null = null;

function createWeatheredConcreteTexture(
  baseHex: string,
  grainHex: string,
  stainHex: string,
  repeat = 6,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < 42; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 14 + rand() * 38;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, stainHex);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.08 + rand() * 0.1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 0.16;
  ctx.fillStyle = grainHex;
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 2;
    ctx.fillRect(x, y, w, w);
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Styles Blender procedural materials inside apartment_rooftop.glb AND merges all
 * static rooftop meshes by material (~265 draw calls -> ~22 draw calls!) for silky-smooth 60-144 FPS!
 */
function optimizeRooftopScene(rawRoot: THREE.Group): THREE.Group {
  const roofConcreteTex = createWeatheredConcreteTexture('#9ea3a8', '#686e75', '#52575e', 7);
  const wallConcreteTex = createWeatheredConcreteTexture('#c5bfb6', '#8d877e', '#6f6960', 4);
  const gravelTex = createWeatheredConcreteTexture('#6d6963', '#3b3936', '#8e887f', 12);
  const heroFacadeTex = createApartmentFacadeTexture('#b6aca0', '#8f877d', 6, 12, 912);
  heroFacadeTex.repeat.set(1, 1);

  const matSpecs: Record<
    string,
    {
      color: number;
      roughness: number;
      metalness?: number;
      map?: THREE.Texture;
      emissive?: number;
      emissiveIntensity?: number;
      castShadow?: boolean;
      matte?: boolean;
    }
  > = {
    Mat_RoofFloor: {
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
      map: roofConcreteTex,
      castShadow: false,
      matte: true,
    },
    Mat_ConcreteWall: { color: 0xffffff, roughness: 0.85, map: wallConcreteTex, matte: true },
    Mat_ConcreteDark: { color: 0x73787f, roughness: 0.9, matte: true },
    Mat_ConcreteCoping: { color: 0xd0cbc2, roughness: 0.8, castShadow: false, matte: true },
    Mat_ExpansionSeam: { color: 0x35373b, roughness: 0.92, castShadow: false, matte: true },
    Mat_GravelStrip: {
      color: 0xffffff,
      roughness: 0.95,
      map: gravelTex,
      castShadow: false,
      matte: true,
    },
    Mat_HeroAptFacade: {
      color: 0xffffff,
      roughness: 0.82,
      map: heroFacadeTex,
      castShadow: false,
      matte: true,
    },
    Mat_HVACPaint: { color: 0xc2c6c2, roughness: 0.48, metalness: 0.18 },
    Mat_DoorSteel: { color: 0x6f7b85, roughness: 0.44, metalness: 0.48, castShadow: false },
    Mat_SteelDark: { color: 0x3d434a, roughness: 0.46, metalness: 0.72, castShadow: false },
    Mat_SteelGalv: { color: 0xa5adb5, roughness: 0.36, metalness: 0.78, castShadow: false },
    Mat_DuctMetal: { color: 0xb7bfc7, roughness: 0.32, metalness: 0.82, castShadow: false },
    Mat_TankBlueReal: { color: 0x2b6ba8, roughness: 0.28, metalness: 0.14 },
    Mat_ValveRed: { color: 0xb82e28, roughness: 0.36, metalness: 0.38, castShadow: false },
    Mat_WoodPallet: { color: 0xa9855e, roughness: 0.86, castShadow: false, matte: true },
    Mat_CrateBlue: { color: 0x365b7d, roughness: 0.52, castShadow: false, matte: true },
    Mat_HazardYellow: { color: 0xd6a62a, roughness: 0.62, castShadow: false, matte: true },
    Mat_ConeOrange: { color: 0xd84f1f, roughness: 0.44, castShadow: false, matte: true },
    Mat_ConeWhite: { color: 0xe6e3dc, roughness: 0.42, castShadow: false, matte: true },
    Mat_SkylightGlass: { color: 0x2c4a58, roughness: 0.12, metalness: 0.35, castShadow: false },
    Mat_BulbWarm: {
      color: 0xffefc9,
      roughness: 0.15,
      emissive: 0xffc66e,
      emissiveIntensity: 2.2,
      castShadow: false,
      matte: true,
    },
    Mat_FoliageDark: { color: 0x36572b, roughness: 0.64, castShadow: false, matte: true },
    Mat_FoliageMid: { color: 0x4f783b, roughness: 0.58, castShadow: false, matte: true },
  };

  rawRoot.updateMatrixWorld(true);

  const builtMats = new Map<string, THREE.Material>();
  const getMaterial = (srcMat: THREE.Material): THREE.Material => {
    const key = srcMat.name || '__default';
    const cached = builtMats.get(key);
    if (cached) return cached;

    const spec = matSpecs[key];
    // Use fast MeshLambertMaterial for matte concrete/wood/foliage (skips expensive PMREM GGX on iGPU!)
    const mat: THREE.Material = spec
      ? spec.matte
        ? new THREE.MeshLambertMaterial({
            name: key,
            color: spec.color,
            map: spec.map ?? null,
            emissive:
              spec.emissive !== undefined
                ? new THREE.Color(spec.emissive)
                : new THREE.Color(0x000000),
            emissiveIntensity: spec.emissiveIntensity ?? 0,
          })
        : new THREE.MeshStandardMaterial({
            name: key,
            color: spec.color,
            map: spec.map ?? null,
            roughness: spec.roughness,
            metalness: spec.metalness ?? 0,
            emissive:
              spec.emissive !== undefined
                ? new THREE.Color(spec.emissive)
                : new THREE.Color(0x000000),
            emissiveIntensity: spec.emissiveIntensity ?? 0,
          })
      : new THREE.MeshLambertMaterial({ name: key, color: 0xc2c2c2 });
    builtMats.set(key, mat);
    return mat;
  };

  // Bucket geometries by material name for single-draw-call merging per material!
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();

  rawRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const matObj = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!matObj) return;

    const mat = getMaterial(matObj);
    const key = mat.name;

    const g = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
    g.applyMatrix4(obj.matrixWorld);

    // Strip mismatched optional attributes so mergeGeometries never fails
    const keepAttrs = new Set(['position', 'normal', 'uv']);
    for (const attrName of Object.keys(g.attributes)) {
      if (!keepAttrs.has(attrName)) {
        g.deleteAttribute(attrName);
      }
    }
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { mat, geos: [] };
      buckets.set(key, bucket);
    }
    bucket.geos.push(g);
  });

  const mergedRoot = new THREE.Group();
  mergedRoot.name = 'ApartmentRooftop_Merged';

  for (const [key, { mat, geos }] of buckets.entries()) {
    const mergedGeo = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!mergedGeo) continue;

    const mesh = new THREE.Mesh(mergedGeo, mat);
    mesh.name = `Rooftop_${key}`;
    const spec = matSpecs[key];
    mesh.castShadow = spec?.castShadow ?? true;
    mesh.receiveShadow = true;
    mergedRoot.add(mesh);
  }

  return mergedRoot;
}

export async function loadGameAssets(): Promise<LoadedGameAssets> {
  if (cachedAssets) return cachedAssets;

  const loader = new GLTFLoader();
  const [rooftopGltf, sumoGltf] = await Promise.all([
    loader.loadAsync('/models/apartment_rooftop.glb'),
    loader.loadAsync('/models/sumo_fighter.glb'),
  ]);

  rooftopGltf.scene = optimizeRooftopScene(rooftopGltf.scene);

  cachedAssets = { rooftopGltf, sumoGltf };
  return cachedAssets;
}
