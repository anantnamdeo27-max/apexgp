import * as THREE from 'three';
import { CircuitData, KerbStyle } from '../data/circuits';
import { TrackQueryResult, TrackSample } from './physics';

export interface BuiltTrack {
  group: THREE.Group;
  samples: TrackSample[];
  totalLength: number;
  trackWidth: number;
  startLights: THREE.MeshStandardMaterial[];
  racingLineMesh: THREE.Mesh;
  queryTrack: (x: number, z: number, hintIndex: number) => TrackQueryResult;
  minimapBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  dispose: () => void;
}

const KERB_COLORS: Record<KerbStyle, [string, string]> = {
  'red-white': ['#d61f1f', '#f4f6f8'],
  'blue-white': ['#0066cc', '#f4f6f8'],
  'green-white': ['#008f4c', '#f4f6f8'],
  'yellow-red': ['#facc15', '#dc2626'],
  'orange-white': ['#ff6a00', '#f4f6f8'],
  'cyan-white': ['#00c2d1', '#f4f6f8'],
};

function createAsphaltTextures(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const w = 512;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const r = document.createElement('canvas');
  r.width = w;
  r.height = h;
  const rctx = r.getContext('2d')!;

  // Base tarmac color
  ctx.fillStyle = '#33363c';
  ctx.fillRect(0, 0, w, h);
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, w, h);

  // Subtle darker rubbered racing line in middle
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0.0, 'rgba(30,32,36,0.2)');
  grad.addColorStop(0.18, 'rgba(18,20,24,0.35)');
  grad.addColorStop(0.5, 'rgba(14,15,18,0.52)');
  grad.addColorStop(0.82, 'rgba(18,20,24,0.35)');
  grad.addColorStop(1.0, 'rgba(30,32,36,0.2)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Rubbered center sheen in roughness map (slightly glossier)
  const rgrad = rctx.createLinearGradient(0, 0, w, 0);
  rgrad.addColorStop(0.0, '#d8d8d8');
  rgrad.addColorStop(0.5, '#969696');
  rgrad.addColorStop(1.0, '#d8d8d8');
  rctx.fillStyle = rgrad;
  rctx.fillRect(0, 0, w, h);

  // Aggregate mineral speckle
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const shade = 40 + Math.floor(Math.random() * 42);
    ctx.fillStyle = `rgba(${shade},${shade},${shade + 2},0.35)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Crisp FIA white track boundary lines
  ctx.fillStyle = '#e8ecf0';
  ctx.fillRect(10, 0, 12, h);
  ctx.fillRect(w - 22, 0, 12, h);

  // Subtle dashed centerline reference (very faint)
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let y = 0; y < h; y += 64) {
    ctx.fillRect(w / 2 - 2, y, 4, 24);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(r);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  return { map, roughnessMap };
}

function createKerbTexture(style: KerbStyle): THREE.CanvasTexture {
  const [c1, c2] = KERB_COLORS[style];
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const stripes = 4;
  const sh = canvas.height / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? c1 : c2;
    ctx.fillRect(0, i * sh, canvas.width, sh);
  }
  // Subtle rubber scuffs
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(0, 0, 18, canvas.height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createCheckeredTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const sq = 16;
  for (let y = 0; y < canvas.height; y += sq) {
    for (let x = 0; x < canvas.width; x += sq) {
      ctx.fillStyle = ((x / sq + y / sq) % 2 === 0) ? '#f3f5f7' : '#141518';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBuildingTexture(isNight: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isNight ? '#111622' : '#9aa3ad';
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 8; y < 248; y += 16) {
    for (let x = 8; x < 120; x += 18) {
      const lit = Math.random() > (isNight ? 0.35 : 0.65);
      if (isNight) {
        const hue = Math.random() > 0.72 ? '#7dd3fc' : Math.random() > 0.45 ? '#fde68a' : '#f472b6';
        ctx.fillStyle = lit ? hue : '#1a2232';
      } else {
        ctx.fillStyle = lit ? '#d5e4f2' : '#6b7683';
      }
      ctx.fillRect(x, y, 10, 9);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGroundTexture(biome: CircuitData['biome']): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const baseColor =
    biome === 'desert' || biome === 'desert_night'
      ? biome === 'desert_night'
        ? '#5b4b38'
        : '#c9a875'
      : biome === 'street_night'
        ? '#1d2128'
        : biome === 'street_day'
          ? '#a89f91'
          : biome === 'coastal'
            ? '#3b6b3e'
            : biome === 'forest'
              ? '#244726'
              : biome === 'mountain'
                ? '#2d5a2e'
                : '#356832';

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 8000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const dark = Math.random() > 0.5;
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
    ctx.fillRect(x, y, 6 + Math.random() * 10, 6 + Math.random() * 10);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(90, 90);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function isTInRange(t: number, start: number, end: number): boolean {
  if (start <= end) return t >= start && t <= end;
  return t >= start || t <= end;
}

function buildRibbonGeometry(
  samples: TrackSample[],
  offsetLeft: number,
  offsetRight: number,
  yOffset: number,
  uLeft: number,
  uRight: number,
  vScale: number,
  tiltWithBank = true,
  useSampleSide?: 'left' | 'right'
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = i === n ? samples[n - 1].s + Math.hypot(samples[0].x - samples[n - 1].x, samples[0].z - samples[n - 1].z) : s.s;

    const bankSin = tiltWithBank ? Math.sin(s.bank) : 0;
    const bankCos = tiltWithBank ? Math.cos(s.bank) : 1;

    const lx = s.x + s.nx * offsetLeft * bankCos;
    const lz = s.z + s.nz * offsetLeft * bankCos;
    const ly = s.y + yOffset - offsetLeft * bankSin;

    const rx = s.x + s.nx * offsetRight * bankCos;
    const rz = s.z + s.nz * offsetRight * bankCos;
    const ry = s.y + yOffset - offsetRight * bankSin;

    positions.push(lx, ly, lz, rx, ry, rz);
    // Slightly tilted normal for accurate PBR sheen on banked corners
    const nxUp = s.nx * bankSin;
    const nzUp = s.nz * bankSin;
    const nyUp = bankCos;
    normals.push(nxUp, nyUp, nzUp, nxUp, nyUp, nzUp);
    const v = dist * vScale;
    uvs.push(uLeft, v, uRight, v);

    if (i < n) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (!useSampleSide || true) {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function buildCircuit(circuit: CircuitData): BuiltTrack {
  const disposables: Array<{ dispose: () => void }> = [];
  const trackRes = <T extends { dispose: () => void }>(obj: T): T => {
    disposables.push(obj);
    return obj;
  };

  const group = new THREE.Group();
  const isNight = circuit.timeOfDay === 'night';

  // 1) Construct raw closed Catmull-Rom curve from waypoints
  const rawPts = circuit.points.map((pt) => new THREE.Vector3(pt.x, pt.y ?? 0, pt.z));
  const rawCurve = new THREE.CatmullRomCurve3(rawPts, true, 'catmullrom', 0.5);

  // Measure horizontal length to scale accurately to real-world circuit lengthKm!
  const tempCount = 600;
  let rawLen = 0;
  let prev = rawCurve.getPointAt(0);
  for (let i = 1; i <= tempCount; i++) {
    const cur = rawCurve.getPointAt(i / tempCount);
    rawLen += Math.hypot(cur.x - prev.x, cur.z - prev.z);
    prev = cur;
  }

  const targetLen = circuit.lengthKm * 1000;
  const hScale = targetLen / rawLen;

  // Build bank angle interpolator
  const banks = circuit.points.map((pt) => pt.bank ?? 0);
  const sampleBank = (t: number): number => {
    const f = t * banks.length;
    const i0 = Math.floor(f) % banks.length;
    const i1 = (i0 + 1) % banks.length;
    const alpha = f - Math.floor(f);
    return banks[i0] + (banks[i1] - banks[i0]) * alpha;
  };

  // Scale control points horizontally (keep elevation in meters so hills/Eau Rouge stay realistic!)
  const scaledPts = circuit.points.map(
    (pt) => new THREE.Vector3(pt.x * hScale, pt.y ?? 0, pt.z * hScale)
  );
  const curve = new THREE.CatmullRomCurve3(scaledPts, true, 'catmullrom', 0.5);

  // Sample evenly (~6 meters spacing gives ultra-smooth corners at 350 km/h)
  const sampleCount = Math.max(480, Math.min(900, Math.round(targetLen / 7.5)));
  const samples: TrackSample[] = [];
  let accumS = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

  const rawSamples: THREE.Vector3[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const pt = curve.getPointAt(t);
    rawSamples.push(pt);
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minZ = Math.min(minZ, pt.z);
    maxZ = Math.max(maxZ, pt.z);
  }

  for (let i = 0; i < sampleCount; i++) {
    const pPrev = rawSamples[(i - 1 + sampleCount) % sampleCount];
    const pCur = rawSamples[i];
    const pNext = rawSamples[(i + 1) % sampleCount];

    if (i > 0) {
      accumS += Math.hypot(pCur.x - pPrev.x, pCur.z - pPrev.z);
    }

    const dx = pNext.x - pPrev.x;
    const dy = pNext.y - pPrev.y;
    const dz = pNext.z - pPrev.z;
    const len3 = Math.hypot(dx, dy, dz) || 1;
    const lenH = Math.hypot(dx, dz) || 1;

    const tx = dx / lenH;
    const tz = dz / lenH;
    const ty = dy / len3;
    // Right-hand lateral vector perpendicular to forward tangent
    const nx = -tz;
    const nz = tx;

    // Signed curvature from turning angle over wider window
    const pA = rawSamples[(i - 3 + sampleCount) % sampleCount];
    const pB = rawSamples[(i + 3) % sampleCount];
    const ang1 = Math.atan2(pCur.x - pA.x, pCur.z - pA.z);
    const ang2 = Math.atan2(pB.x - pCur.x, pB.z - pCur.z);
    let dAng = ang2 - ang1;
    while (dAng > Math.PI) dAng -= Math.PI * 2;
    while (dAng < -Math.PI) dAng += Math.PI * 2;
    const ds = Math.max(1, Math.hypot(pB.x - pA.x, pB.z - pA.z));
    const curvature = dAng / ds;

    const t = i / sampleCount;
    const inDrsZone = circuit.drsZones.some((z) => isTInRange(t, z.start, z.end));

    samples.push({
      x: pCur.x,
      y: pCur.y,
      z: pCur.z,
      tx,
      ty,
      tz,
      nx,
      nz,
      bank: sampleBank(t),
      curvature,
      s: accumS,
      t,
      inDrsZone,
    });
  }

  const totalLength = accumS + Math.hypot(rawSamples[0].x - rawSamples[sampleCount - 1].x, rawSamples[0].z - rawSamples[sampleCount - 1].z);
  const tw = circuit.trackWidth;
  const hw = tw * 0.5;

  // 2) Infinite-feeling biome ground plane (slightly below y=0 so asphalt never z-fights)
  const span = Math.max(maxX - minX, maxZ - minZ) + 2600;
  const groundTex = trackRes(createGroundTexture(circuit.biome));
  const groundGeo = trackRes(new THREE.PlaneGeometry(span, span));
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = trackRes(
    new THREE.MeshStandardMaterial({
      map: groundTex,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set((minX + maxX) * 0.5, -0.35, (minZ + maxZ) * 0.5);
  ground.receiveShadow = true;
  group.add(ground);

  // Coastal water plane for Monaco / Miami / Zandvoort
  if (circuit.biome === 'coastal') {
    const waterGeo = trackRes(new THREE.PlaneGeometry(span, span * 0.45));
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = trackRes(
      new THREE.MeshPhysicalMaterial({
        color: '#0e6ca3',
        roughness: 0.16,
        metalness: 0.25,
        clearcoat: 0.9,
      })
    );
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set((minX + maxX) * 0.5, -0.22, maxZ + span * 0.22 + 35);
    group.add(water);
  }

  // 3) Runoff / gravel shoulders
  const runoffColor =
    circuit.biome === 'desert' || circuit.biome === 'desert_night'
      ? '#8a7a62'
      : circuit.biome.startsWith('street')
        ? '#2a2e35'
        : '#a69e8a';
  const runoffGeo = trackRes(buildRibbonGeometry(samples, -hw - 7.8, hw + 7.8, -0.06, 0, 1, 0.02));
  const runoffMat = trackRes(new THREE.MeshStandardMaterial({ color: runoffColor, roughness: 0.95 }));
  const runoffMesh = new THREE.Mesh(runoffGeo, runoffMat);
  runoffMesh.receiveShadow = true;
  group.add(runoffMesh);

  // 4) Main PBR Asphalt Ribbon with bumpMap micro-grain & rubbered groove sheen
  const { map: asphaltMap, roughnessMap: asphaltRough } = createAsphaltTextures();
  trackRes(asphaltMap);
  trackRes(asphaltRough);
  const roadGeo = trackRes(buildRibbonGeometry(samples, -hw, hw, 0.0, 0, 1, 0.045));
  const roadMat = trackRes(
    new THREE.MeshStandardMaterial({
      map: asphaltMap,
      roughnessMap: asphaltRough,
      bumpMap: asphaltRough,
      bumpScale: 0.035,
      roughness: 0.80,
      metalness: 0.10,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // Suzuka bridge underside structure where y > 4m
  if (circuit.hasBridge) {
    const deckMat = trackRes(new THREE.MeshStandardMaterial({ color: '#474c54', roughness: 0.8 }));
    const pillarGeo = trackRes(new THREE.BoxGeometry(1.6, 12, 1.6));
    for (let i = 0; i < sampleCount; i += 4) {
      const s = samples[i];
      if (s.y > 4.5) {
        const deck = new THREE.Mesh(trackRes(new THREE.BoxGeometry(tw + 5, 1.0, 9)), deckMat);
        deck.position.set(s.x, s.y - 0.65, s.z);
        deck.rotation.y = Math.atan2(s.tx, s.tz);
        group.add(deck);
        if (i % 16 === 0) {
          for (const side of [-1, 1]) {
            const pil = new THREE.Mesh(pillarGeo, deckMat);
            pil.position.set(s.x + s.nx * side * (hw + 1.8), s.y - 6.5, s.z + s.nz * side * (hw + 1.8));
            group.add(pil);
          }
        }
      }
    }
  }

  // 5) Painted FIA Kerbs along both edges (stronger presence in corners!)
  const kerbTex = trackRes(createKerbTexture(circuit.kerbStyle));
  const kerbMat = trackRes(new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.72 }));
  const leftKerbGeo = trackRes(buildRibbonGeometry(samples, -hw - 1.15, -hw + 0.05, 0.025, 0, 1, 0.28));
  const rightKerbGeo = trackRes(buildRibbonGeometry(samples, hw - 0.05, hw + 1.15, 0.025, 0, 1, 0.28));
  const leftKerb = new THREE.Mesh(leftKerbGeo, kerbMat);
  const rightKerb = new THREE.Mesh(rightKerbGeo, kerbMat);
  leftKerb.receiveShadow = true;
  rightKerb.receiveShadow = true;
  group.add(leftKerb, rightKerb);

  // 6) Dynamic Racing Line (color-coded braking zones: green -> yellow -> red)
  const rlPositions: number[] = [];
  const rlColors: number[] = [];
  const rlIndices: number[] = [];
  for (let i = 0; i <= sampleCount; i++) {
    const s = samples[i % sampleCount];
    const nextK = Math.abs(samples[(i + 6) % sampleCount].curvature);
    const curK = Math.abs(s.curvature);
    const danger = Math.min(1, Math.max(curK, nextK * 1.15) * 42);
    const col = new THREE.Color().setHSL(0.33 * (1 - danger), 0.95, 0.52);

    const lx = s.x - s.nx * 0.65;
    const lz = s.z - s.nz * 0.65;
    const rx = s.x + s.nx * 0.65;
    const rz = s.z + s.nz * 0.65;
    rlPositions.push(lx, s.y + 0.05, lz, rx, s.y + 0.05, rz);
    rlColors.push(col.r, col.g, col.b, col.r, col.g, col.b);
    if (i < sampleCount) {
      const a = i * 2;
      rlIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const rlGeo = trackRes(new THREE.BufferGeometry());
  rlGeo.setAttribute('position', new THREE.Float32BufferAttribute(rlPositions, 3));
  rlGeo.setAttribute('color', new THREE.Float32BufferAttribute(rlColors, 3));
  rlGeo.setIndex(rlIndices);
  const rlMat = trackRes(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    })
  );
  const racingLineMesh = new THREE.Mesh(rlGeo, rlMat);
  group.add(racingLineMesh);

  // 7) Armco / Tecpro Barriers along outer track perimeter
  const isTightStreet = tw < 12.2;
  const barrierDist = isTightStreet ? hw + 2.3 : hw + 8.6;
  const barrierMat = trackRes(
    new THREE.MeshStandardMaterial({
      color: isTightStreet ? '#d8dde3' : '#9aa3ae',
      roughness: 0.55,
      metalness: 0.45,
      side: THREE.DoubleSide,
    })
  );

  for (const side of [-1, 1]) {
    const pos: number[] = [];
    const idx: number[] = [];
    const d = side * barrierDist;
    const h = isTightStreet ? 1.35 : 1.05;
    for (let i = 0; i <= sampleCount; i++) {
      const s = samples[i % sampleCount];
      const bx = s.x + s.nx * d;
      const bz = s.z + s.nz * d;
      pos.push(bx, s.y - 0.1, bz, bx, s.y + h, bz);
      if (i < sampleCount) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const bGeo = trackRes(new THREE.BufferGeometry());
    bGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    bGeo.setIndex(idx);
    bGeo.computeVertexNormals();
    const bMesh = new THREE.Mesh(bGeo, barrierMat);
    bMesh.receiveShadow = true;
    group.add(bMesh);
  }

  // 8) Start/Finish Checkered Line, Grid Slots, Overhead Gantry & 5 Red Start Lights
  const s0 = samples[0];
  const s0Yaw = Math.atan2(s0.tx, s0.tz);

  const checkTex = trackRes(createCheckeredTexture());
  const checkGeo = trackRes(new THREE.PlaneGeometry(tw, 2.8));
  checkGeo.rotateX(-Math.PI / 2);
  const checkMesh = new THREE.Mesh(checkGeo, trackRes(new THREE.MeshBasicMaterial({ map: checkTex })));
  checkMesh.position.set(s0.x, s0.y + 0.03, s0.z);
  checkMesh.rotation.y = s0Yaw;
  group.add(checkMesh);

  // Starting grid boxes (22 staggered slots for 2026 11-team grid behind S/F line)
  const slotMat = trackRes(new THREE.MeshBasicMaterial({ color: '#e8edf2' }));
  for (let i = 0; i < 22; i++) {
    const distBack = 14 + i * 7.5;
    const approxStep = Math.round(distBack / (totalLength / sampleCount));
    const si = (sampleCount - approxStep % sampleCount) % sampleCount;
    const sp = samples[si];
    const side = i % 2 === 0 ? -hw * 0.40 : hw * 0.40;
    const boxGrp = new THREE.Group();
    boxGrp.position.set(sp.x + sp.nx * side, sp.y + 0.025, sp.z + sp.nz * side);
    boxGrp.rotation.y = Math.atan2(sp.tx, sp.tz);
    const barF = new THREE.Mesh(trackRes(new THREE.PlaneGeometry(2.3, 0.2)), slotMat);
    barF.rotation.x = -Math.PI / 2;
    barF.position.z = 2.6;
    const barL = new THREE.Mesh(trackRes(new THREE.PlaneGeometry(0.18, 2.2)), slotMat);
    barL.rotation.x = -Math.PI / 2;
    barL.position.set(-1.1, 0, 1.6);
    const barR = new THREE.Mesh(trackRes(new THREE.PlaneGeometry(0.18, 2.2)), slotMat);
    barR.rotation.x = -Math.PI / 2;
    barR.position.set(1.1, 0, 1.6);
    boxGrp.add(barF, barL, barR);
    group.add(boxGrp);
  }

  // Overhead Start Gantry + 5 Glowing Red Lights
  const gantry = new THREE.Group();
  gantry.position.set(s0.x, s0.y, s0.z);
  gantry.rotation.y = s0Yaw;
  const gMat = trackRes(new THREE.MeshStandardMaterial({ color: '#1b1e24', roughness: 0.4, metalness: 0.7 }));
  const gSpan = tw + 6.5;
  const beam = new THREE.Mesh(trackRes(new THREE.BoxGeometry(gSpan, 1.3, 1.4)), gMat);
  beam.position.y = 7.4;
  beam.castShadow = true;
  const pilL = new THREE.Mesh(trackRes(new THREE.BoxGeometry(0.9, 8.0, 1.2)), gMat);
  pilL.position.set(-gSpan / 2, 4.0, 0);
  const pilR = new THREE.Mesh(trackRes(new THREE.BoxGeometry(0.9, 8.0, 1.2)), gMat);
  pilR.position.set(gSpan / 2, 4.0, 0);
  gantry.add(beam, pilL, pilR);

  // APEX GP red banner strip
  const bannerMat = trackRes(new THREE.MeshBasicMaterial({ color: '#e10600' }));
  const banner = new THREE.Mesh(trackRes(new THREE.BoxGeometry(gSpan - 1.5, 0.35, 1.46)), bannerMat);
  banner.position.y = 7.95;
  gantry.add(banner);

  const startLights: THREE.MeshStandardMaterial[] = [];
  for (let i = 0; i < 5; i++) {
    const housing = new THREE.Mesh(trackRes(new THREE.BoxGeometry(0.62, 1.15, 0.4)), gMat);
    housing.position.set(-3.2 + i * 1.6, 6.2, -0.5);
    gantry.add(housing);
    const lMat = trackRes(
      new THREE.MeshStandardMaterial({
        color: '#220606',
        emissive: '#ff1200',
        emissiveIntensity: 0,
        roughness: 0.16,
      })
    );
    startLights.push(lMat);
    const bulb = new THREE.Mesh(trackRes(new THREE.CylinderGeometry(0.22, 0.22, 0.48, 16)), lMat);
    bulb.rotation.x = Math.PI / 2;
    bulb.position.set(-3.2 + i * 1.6, 6.2, -0.5);
    gantry.add(bulb);
  }
  group.add(gantry);

  // 9) DRS Boards + Braking Marker Signs (150 / 100 / 50m)
  const drsBoardMat = trackRes(
    new THREE.MeshStandardMaterial({
      color: '#00d26a',
      emissive: '#009944',
      emissiveIntensity: isNight ? 0.9 : 0.25,
      roughness: 0.4,
    })
  );
  for (const z of circuit.drsZones) {
    const idx = Math.floor(z.start * sampleCount) % sampleCount;
    const sp = samples[idx];
    const post = new THREE.Mesh(trackRes(new THREE.BoxGeometry(0.22, 3.0, 0.22)), gMat);
    const board = new THREE.Mesh(trackRes(new THREE.BoxGeometry(1.4, 0.7, 0.14)), drsBoardMat);
    const bx = sp.x + sp.nx * (hw + 2.8);
    const bz = sp.z + sp.nz * (hw + 2.8);
    post.position.set(bx, sp.y + 1.5, bz);
    board.position.set(bx, sp.y + 3.0, bz);
    board.rotation.y = Math.atan2(sp.tx, sp.tz);
    group.add(post, board);
  }

  // 10) Main Pit Building & Grandstands along Start/Finish Straight
  const pitMat = trackRes(
    new THREE.MeshStandardMaterial({
      color: isNight ? '#1b2029' : '#d6dce2',
      roughness: 0.55,
      metalness: 0.2,
    })
  );
  const standAccent = trackRes(
    new THREE.MeshStandardMaterial({
      color: '#e10600',
      roughness: 0.5,
      emissive: isNight ? '#330000' : '#000000',
    })
  );
  const roofMat = trackRes(new THREE.MeshStandardMaterial({ color: '#262b33', roughness: 0.45, metalness: 0.5 }));

  const pitLen = 180;
  const pitBuilding = new THREE.Group();
  pitBuilding.position.set(s0.x - s0.nx * (hw + 24), s0.y, s0.z - s0.nz * (hw + 24));
  pitBuilding.rotation.y = s0Yaw;
  const pbMain = new THREE.Mesh(trackRes(new THREE.BoxGeometry(18, 12, pitLen)), pitMat);
  pbMain.position.y = 6;
  pbMain.castShadow = true;
  pbMain.receiveShadow = true;
  const pbRoof = new THREE.Mesh(trackRes(new THREE.BoxGeometry(22, 1.2, pitLen + 10)), roofMat);
  pbRoof.position.y = 12.6;
  const pbStripe = new THREE.Mesh(trackRes(new THREE.BoxGeometry(18.4, 0.9, pitLen)), standAccent);
  pbStripe.position.y = 9.2;
  pitBuilding.add(pbMain, pbRoof, pbStripe);
  group.add(pitBuilding);

  // Opposite Main Grandstand
  const grandstand = new THREE.Group();
  grandstand.position.set(s0.x + s0.nx * (hw + 28), s0.y, s0.z + s0.nz * (hw + 28));
  grandstand.rotation.y = s0Yaw;
  for (let tier = 0; tier < 4; tier++) {
    const step = new THREE.Mesh(trackRes(new THREE.BoxGeometry(6, 2.2 + tier * 2.0, 150)), pitMat);
    step.position.set(tier * 4.2, 1.1 + tier * 1.0, 0);
    step.castShadow = true;
    grandstand.add(step);
  }
  const gsRoof = new THREE.Mesh(trackRes(new THREE.BoxGeometry(22, 0.8, 156)), roofMat);
  gsRoof.position.set(6, 13.5, 0);
  grandstand.add(gsRoof);
  group.add(grandstand);

  // 11) Instanced Biome Scenery (Trees / Desert Towers / City Skyscrapers / Floodlights)
  if (circuit.biome === 'parkland' || circuit.biome === 'forest' || circuit.biome === 'mountain') {
    const count = circuit.biome === 'forest' ? 620 : 380;
    const trunkGeo = trackRes(new THREE.CylinderGeometry(0.45, 0.65, 5.5, 6));
    const trunkMat = trackRes(new THREE.MeshStandardMaterial({ color: '#4a3525', roughness: 0.95 }));
    const foliageGeo = trackRes(
      circuit.biome === 'forest' || circuit.biome === 'mountain'
        ? new THREE.ConeGeometry(3.8, 11.5, 7)
        : new THREE.DodecahedronGeometry(3.6, 0)
    );
    const foliageMat = trackRes(
      new THREE.MeshStandardMaterial({
        color: circuit.biome === 'forest' ? '#1c4a22' : '#2d6b2f',
        roughness: 0.9,
      })
    );
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, count);
    const dummy = new THREE.Object3D();
    let placed = 0;
    for (let i = 0; i < count * 2 && placed < count; i++) {
      const si = Math.floor(Math.random() * sampleCount);
      const sp = samples[si];
      const side = Math.random() > 0.5 ? 1 : -1;
      const dist = hw + 22 + Math.random() * 140;
      const tx = sp.x + sp.nx * side * dist;
      const tz = sp.z + sp.nz * side * dist;
      const sc = 0.75 + Math.random() * 0.85;
      // Avoid placing right on S/F buildings
      if (si < 25 || si > sampleCount - 25) continue;
      dummy.position.set(tx, sp.y + 2.5 * sc, tz);
      dummy.scale.set(sc, sc, sc);
      dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(placed, dummy.matrix);
      dummy.position.y = sp.y + (circuit.biome === 'forest' || circuit.biome === 'mountain' ? 8.5 : 6.6) * sc;
      dummy.updateMatrix();
      foliage.setMatrixAt(placed, dummy.matrix);
      placed++;
    }
    trunks.count = placed;
    foliage.count = placed;
    group.add(trunks, foliage);
  } else if (circuit.biome === 'street_night' || circuit.biome === 'street_day' || circuit.biome === 'coastal') {
    const bTex = trackRes(createBuildingTexture(isNight));
    const bMat = trackRes(
      new THREE.MeshStandardMaterial({
        map: bTex,
        emissiveMap: isNight ? bTex : null,
        emissive: isNight ? '#ffffff' : '#000000',
        emissiveIntensity: isNight ? 0.85 : 0,
        roughness: 0.6,
        metalness: 0.25,
      })
    );
    const bGeo = trackRes(new THREE.BoxGeometry(1, 1, 1));
    const bCount = 150;
    const buildings = new THREE.InstancedMesh(bGeo, bMat, bCount);
    const dummy = new THREE.Object3D();
    let placed = 0;
    for (let i = 0; i < bCount * 2 && placed < bCount; i++) {
      const si = Math.floor((i * 7.3) % sampleCount);
      if (si < 18 || si > sampleCount - 18) continue;
      const sp = samples[si];
      const side = placed % 2 === 0 ? 1 : -1;
      // Keep coastal water side open
      if (circuit.biome === 'coastal' && side > 0 && sp.z > (minZ + maxZ) * 0.5) continue;
      const dist = hw + 26 + Math.random() * 95;
      const bw = 18 + Math.random() * 24;
      const bd = 18 + Math.random() * 24;
      const bh = 22 + Math.random() * (isNight ? 95 : 52);
      dummy.position.set(sp.x + sp.nx * side * dist, sp.y + bh * 0.5 - 1, sp.z + sp.nz * side * dist);
      dummy.scale.set(bw, bh, bd);
      dummy.rotation.set(0, Math.atan2(sp.tx, sp.tz), 0);
      dummy.updateMatrix();
      buildings.setMatrixAt(placed, dummy.matrix);
      placed++;
    }
    buildings.count = placed;
    group.add(buildings);
  }

  // Floodlight towers around Night Circuits (Singapore, Bahrain, Jeddah, Las Vegas, Qatar, Abu Dhabi)
  if (isNight || circuit.timeOfDay === 'dusk') {
    const poleMat = trackRes(new THREE.MeshStandardMaterial({ color: '#2b3038', metalness: 0.7, roughness: 0.4 }));
    const lampMat = trackRes(
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.25, 1.9) })
    );
    const step = Math.max(10, Math.floor(sampleCount / 46));
    for (let i = 0; i < sampleCount; i += step) {
      const sp = samples[i];
      const side = (i / step) % 2 === 0 ? 1 : -1;
      const px = sp.x + sp.nx * side * (hw + 10.5);
      const pz = sp.z + sp.nz * side * (hw + 10.5);
      const pole = new THREE.Mesh(trackRes(new THREE.CylinderGeometry(0.18, 0.28, 16, 6)), poleMat);
      pole.position.set(px, sp.y + 8, pz);
      const lamp = new THREE.Mesh(trackRes(new THREE.BoxGeometry(2.6, 0.7, 0.6)), lampMat);
      lamp.position.set(px - sp.nx * side * 1.4, sp.y + 15.8, pz - sp.nz * side * 1.4);
      lamp.rotation.y = Math.atan2(sp.tx, sp.tz);
      group.add(pole, lamp);
    }
  }

  // Distant mountain / dune backdrop ring
  if (circuit.biome === 'mountain' || circuit.biome === 'desert' || circuit.biome === 'forest') {
    const hillMat = trackRes(
      new THREE.MeshStandardMaterial({
        color: circuit.biome === 'desert' ? '#b89460' : '#2a4630',
        roughness: 0.96,
      })
    );
    const hillGeo = trackRes(new THREE.ConeGeometry(160, 110, 7));
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const rad = Math.max(maxX - minX, maxZ - minZ) * 0.72 + 240;
      const h = new THREE.Mesh(hillGeo, hillMat);
      const sx = 1.1 + Math.random() * 1.3;
      const sy = circuit.biome === 'mountain' ? 1.4 + Math.random() * 1.3 : 0.6 + Math.random() * 0.6;
      h.position.set((minX + maxX) * 0.5 + Math.cos(ang) * rad, sy * 40 - 15, (minZ + maxZ) * 0.5 + Math.sin(ang) * rad);
      h.scale.set(sx, sy, sx);
      group.add(h);
    }
  }

  // 12) Spatial Track Query (with hint window so Suzuka crossover bridge never teleports!)
  const queryTrack = (x: number, z: number, hintIndex: number): TrackQueryResult => {
    let bestIdx = hintIndex >= 0 && hintIndex < sampleCount ? hintIndex : 0;
    let bestDistSq = Infinity;

    const searchRadius = hintIndex >= 0 ? 28 : sampleCount;
    for (let offset = -searchRadius; offset <= searchRadius; offset++) {
      const idx = (bestIdx + offset + sampleCount * 4) % sampleCount;
      const s = samples[idx];
      const dx = x - s.x;
      const dz = z - s.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = idx;
      }
    }

    // Fallback global search if somehow very far
    if (bestDistSq > 1600) {
      for (let idx = 0; idx < sampleCount; idx++) {
        const s = samples[idx];
        const dx = x - s.x;
        const dz = z - s.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }

    const s = samples[bestIdx];
    const lateralOffset = (x - s.x) * s.nx + (z - s.z) * s.nz;
    const absLat = Math.abs(lateralOffset);
    let surface: TrackQueryResult['surface'] = 'asphalt';
    if (absLat <= hw - 0.1) surface = 'asphalt';
    else if (absLat <= hw + 1.25) surface = 'kerb';
    else if (absLat <= hw + 5.2) surface = 'runoff';
    else surface = 'offtrack';

    return {
      sample: s,
      index: bestIdx,
      lateralOffset,
      elevationDiff: 0,
      surface,
    };
  };

  return {
    group,
    samples,
    totalLength,
    trackWidth: tw,
    startLights,
    racingLineMesh,
    queryTrack,
    minimapBounds: { minX, maxX, minZ, maxZ },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
