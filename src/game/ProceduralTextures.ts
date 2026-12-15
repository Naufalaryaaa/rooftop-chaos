import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let cachedPlushBump: THREE.CanvasTexture | null = null;
let cachedBlobShadow: THREE.CanvasTexture | null = null;
let cachedMawashiBump: THREE.CanvasTexture | null = null;
let cachedMawashiWeaveMap: THREE.CanvasTexture | null = null;
let cachedSkinBump: THREE.CanvasTexture | null = null;

/**
 * Lightweight woven Japanese silk color weave map (1 texture fetch, zero bump derivative ALU!).
 * Multiplies cleanly with team mawashi color & Blender baked fold vertex colors.
 */
export function getMawashiSilkWeaveMap(): THREE.CanvasTexture {
  if (cachedMawashiWeaveMap) return cachedMawashiWeaveMap;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(9173);

  ctx.fillStyle = '#f2f0ec';
  ctx.fillRect(0, 0, size, size);

  // Fine horizontal heavy-silk warp ridges
  for (let y = 0; y < size; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(135,125,120,0.16)';
    ctx.fillRect(0, y, size, 1);
  }
  // Subtle diagonal twill weave shimmer
  for (let x = 0; x < size; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(120,112,108,0.10)';
    ctx.fillRect(x, 0, 2, size);
  }
  for (let i = 0; i < 420; i++) {
    const v = Math.floor(205 + rand() * 45);
    ctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
    ctx.fillRect(rand() * size, rand() * size, 3, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  tex.needsUpdate = true;
  cachedMawashiWeaveMap = tex;
  return tex;
}

/**
 * Crisp painted rooftop Sumo Dohyo ring decal (tawara straw-ring marks, shikirisen starting lines,
 * warm clay chalk scuffing & outer boundary frame — 1 single quad draw call!).
 */
export function createSumoDohyoDecalTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(7741);

  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Subtle warm dusty clay/chalk circular scuff inside the rooftop sumo ring
  const innerGrad = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, size * 0.44);
  innerGrad.addColorStop(0, 'rgba(218, 198, 170, 0.24)');
  innerGrad.addColorStop(0.75, 'rgba(206, 184, 152, 0.16)');
  innerGrad.addColorStop(1, 'rgba(206, 184, 152, 0.0)');
  ctx.fillStyle = innerGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.44, 0, Math.PI * 2);
  ctx.fill();

  // Weathered chalk dust specks inside ring
  for (let i = 0; i < 650; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * size * 0.41;
    ctx.fillStyle =
      rand() > 0.4 ? 'rgba(248, 240, 226, 0.14)' : 'rgba(130, 112, 92, 0.09)';
    ctx.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2.2, 2.2);
  }

  // Outer painted Dohyo boundary circle (weathered off-white chalk + warm straw ring)
  ctx.strokeStyle = 'rgba(244, 234, 214, 0.62)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.42, 0, Math.PI * 2);
  ctx.stroke();

  // Inner traditional Tawara segmented straw-bale ring
  ctx.strokeStyle = 'rgba(196, 162, 108, 0.58)';
  ctx.lineWidth = 8;
  ctx.setLineDash([22, 7]);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.39, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Crisp inner accent ring
  ctx.strokeStyle = 'rgba(184, 52, 46, 0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.365, 0, Math.PI * 2);
  ctx.stroke();

  // Traditional Shikirisen (two parallel white starting face-off lines in center!)
  ctx.fillStyle = 'rgba(252, 248, 240, 0.68)';
  ctx.fillRect(cx - 56, cy - 34, 14, 68);
  ctx.fillRect(cx + 42, cy - 34, 14, 68);

  // Subtle corner framing brackets outside ring
  ctx.strokeStyle = 'rgba(244, 234, 214, 0.36)';
  ctx.lineWidth = 5;
  const b = size * 0.47;
  const bl = 38;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * (b - bl), cy + sy * b);
      ctx.lineTo(cx + sx * b, cy + sy * b);
      ctx.lineTo(cx + sx * b, cy + sy * (b - bl));
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crisp woven heavy satin-cotton sumo mawashi fabric bump texture (twill/silk weave).
 */
export function getMawashiWeaveBumpTexture(): THREE.CanvasTexture {
  if (cachedMawashiBump) return cachedMawashiBump;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(8831);

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Horizontal heavy warp ridges + fine vertical weave threads
  for (let y = 0; y < size; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(218,218,218,0.45)' : 'rgba(65,65,65,0.42)';
    ctx.fillRect(0, y, size, 1.6);
  }
  for (let x = 0; x < size; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(200,200,200,0.22)' : 'rgba(80,80,80,0.22)';
    ctx.fillRect(x, 0, 1.5, size);
  }
  // Subtle organic woven silk variation
  for (let i = 0; i < 600; i++) {
    const v = Math.floor(110 + rand() * 45);
    ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
    ctx.fillRect(rand() * size, rand() * size, 3, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.needsUpdate = true;
  cachedMawashiBump = tex;
  return tex;
}

/**
 * Ultra-subtle soft sculpted clay/skin micro-grain so Sumo skin catches silky highlights.
 */
export function getSkinMicroBumpTexture(): THREE.CanvasTexture {
  if (cachedSkinBump) return cachedSkinBump;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(5109);

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1800; i++) {
    const v = Math.floor(114 + rand() * 28);
    ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.needsUpdate = true;
  cachedSkinBump = tex;
  return tex;
}

/**
 * Subtle velvet/felt micro-fur grain used as bumpMap on plush Party Animals characters.
 */
export function getPlushBumpTexture(): THREE.CanvasTexture {
  if (cachedPlushBump) return cachedPlushBump;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(4219);

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Soft plush stipple + short directional fur fibers
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = Math.floor(96 + rand() * 76);
    ctx.strokeStyle = `rgba(${v},${v},${v},0.42)`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 3.2, y + 1.5 + rand() * 2.5);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.needsUpdate = true;
  cachedPlushBump = tex;
  return tex;
}

/**
 * Soft radial contact shadow decal placed beneath fighters and props.
 */
export function getBlobShadowTexture(): THREE.CanvasTexture {
  if (cachedBlobShadow) return cachedBlobShadow;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    size * 0.08,
    size * 0.5,
    size * 0.5,
    size * 0.48,
  );
  grad.addColorStop(0, 'rgba(32, 22, 18, 0.52)');
  grad.addColorStop(0.55, 'rgba(32, 22, 18, 0.24)');
  grad.addColorStop(1, 'rgba(32, 22, 18, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  cachedBlobShadow = tex;
  return tex;
}

/**
 * Stylized apartment rooftop concrete slab texture with terrazzo aggregate and subtle bevel border.
 */
export function createRooftopTileTexture(
  variant: 'inner' | 'mid' | 'edge',
  seed = 101,
): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  // Warm sunlit apartment roof concrete tones
  const baseHex =
    variant === 'inner' ? '#e7ded2' : variant === 'mid' ? '#ddd2c4' : '#cfc5b8';
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Soft concrete weathering patches
  for (let i = 0; i < 24; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 24;
    const bright = rand() > 0.5 ? 255 : 155;
    ctx.fillStyle = `rgba(${bright}, ${bright - 8}, ${bright - 16}, 0.08)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine terrazzo aggregate specks
  for (let i = 0; i < 380; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 1.8;
    const dark = rand() > 0.45;
    ctx.fillStyle = dark ? 'rgba(110, 96, 84, 0.16)' : 'rgba(255, 250, 242, 0.28)';
    ctx.fillRect(x, y, s, s);
  }

  // Subtle tile bevel & expansion seam frame
  ctx.strokeStyle = 'rgba(255, 252, 246, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, size - 6, size - 6);

  ctx.strokeStyle = 'rgba(98, 86, 76, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);

  // Inner subtle court detail or outer safety stripe accent
  if (variant === 'inner') {
    ctx.strokeStyle = 'rgba(255, 248, 232, 0.42)';
    ctx.lineWidth = 3;
    ctx.strokeRect(16, 16, size - 32, size - 32);
  } else if (variant === 'edge') {
    // Subtle warm terracotta/amber apartment rooftop trim accent
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
    ctx.fillRect(6, 6, size - 12, 8);
    ctx.fillRect(6, size - 14, size - 12, 8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Stylized dark crack lines for crumbling rooftop slabs.
 */
export function createCrackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 128, 128);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const paths: Array<Array<[number, number]>> = [
    [
      [14, 24],
      [44, 48],
      [64, 62],
      [98, 52],
      [116, 68],
    ],
    [
      [64, 62],
      [52, 92],
      [70, 116],
    ],
    [
      [44, 48],
      [26, 78],
      [12, 94],
    ],
    [
      [92, 14],
      [76, 42],
      [64, 62],
    ],
  ];

  // Warm orange crack glow underneath
  ctx.strokeStyle = 'rgba(255, 122, 46, 0.85)';
  ctx.lineWidth = 7;
  for (const pts of paths) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }

  // Deep crevice center
  ctx.strokeStyle = 'rgba(44, 22, 12, 0.95)';
  ctx.lineWidth = 3.5;
  for (const pts of paths) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Stylized sunny apartment building exterior facade texture with windows, blinds, and concrete floor bands.
 */
export function createApartmentFacadeTexture(
  wallHex: string,
  bandHex: string,
  cols: number,
  rows: number,
  seed: number,
): THREE.CanvasTexture {
  const width = 256;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);

  // Stucco plaster wall base
  ctx.fillStyle = wallHex;
  ctx.fillRect(0, 0, width, height);

  // Gentle vertical plaster shading
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, 'rgba(255,255,255,0.08)');
  shade.addColorStop(1, 'rgba(54,32,48,0.22)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  const rowH = height / rows;
  const colW = width / cols;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;

    // Horizontal concrete floor slab ledge
    ctx.fillStyle = bandHex;
    ctx.fillRect(0, y0, width, Math.max(4, rowH * 0.12));

    for (let c = 0; c < cols; c++) {
      const wx = c * colW + colW * 0.18;
      const wy = y0 + rowH * 0.24;
      const ww = colW * 0.64;
      const wh = rowH * 0.56;

      // Window recessed frame shadow
      ctx.fillStyle = 'rgba(42, 34, 44, 0.45)';
      ctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

      // Window glass: warm afternoon lit room vs sky-reflected cool glass
      const litRoll = rand();
      if (litRoll < 0.34) {
        ctx.fillStyle = '#ffe29a'; // warm glowing interior
      } else if (litRoll < 0.65) {
        ctx.fillStyle = '#7ba8c7'; // crisp daylight sky reflection
      } else {
        ctx.fillStyle = '#536f8a'; // shaded glass
      }
      ctx.fillRect(wx, wy, ww, wh);

      // Diagonal glass highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + ww * 0.55, wy);
      ctx.lineTo(wx, wy + wh * 0.65);
      ctx.closePath();
      ctx.fill();

      // Cute curtain or window blind on some windows
      if (rand() < 0.38) {
        ctx.fillStyle = 'rgba(255, 246, 232, 0.65)';
        ctx.fillRect(wx, wy, ww, wh * 0.32);
      }

      // Window mullion bars
      ctx.fillStyle = '#f5efe6';
      ctx.fillRect(wx + ww * 0.47, wy, Math.max(2, ww * 0.06), wh);
      ctx.fillRect(wx, wy + wh * 0.55, ww, Math.max(2, wh * 0.06));

      // Window sill
      ctx.fillStyle = '#efe7dc';
      ctx.fillRect(wx - 3, wy + wh, ww + 6, 4);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Cute striped or polka-dot fabric texture for fluttering rooftop apartment laundry.
 */
export function createLaundryTexture(
  baseHex: string,
  stripeHex: string,
  pattern: 'stripes' | 'dots',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 64, 64);

  ctx.fillStyle = stripeHex;
  if (pattern === 'stripes') {
    for (let y = 6; y < 64; y += 14) {
      ctx.fillRect(0, y, 64, 5);
    }
  } else {
    for (let y = 10; y < 64; y += 18) {
      for (let x = 10; x < 64; x += 18) {
        ctx.beginPath();
        ctx.arc(x + ((y / 18) % 2) * 8, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
