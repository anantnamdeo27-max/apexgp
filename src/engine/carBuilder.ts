import * as THREE from 'three';
import { DriverData, TeamData } from '../data/teams';
import { COMPOUND_PARAMS, TireCompound } from './physics';

export interface F1CarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  drsFlap: THREE.Object3D;         // 2026 Active Aero Rear Wing flap (X/Z mode)
  activeFrontFlap: THREE.Object3D; // 2026 Active Aero Front Wing flap (X/Z mode)
  frontWheelPivots: [THREE.Group, THREE.Group];
  wheelMeshes: [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D];
  brakeDiscs: THREE.MeshStandardMaterial[];
  tireSidewallMats: THREE.MeshStandardMaterial[];
  rearLightMat: THREE.MeshStandardMaterial;
  endplateLightMats: THREE.MeshStandardMaterial[];
  steeringShiftLeds: THREE.MeshBasicMaterial[];
  dispose: () => void;
}

function createCarbonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#14161b';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      const alt = ((x + y) / 8) % 2 === 0;
      ctx.fillStyle = alt ? '#232730' : '#121418';
      ctx.fillRect(x, y, 6, 4);
      ctx.fillStyle = alt ? '#121418' : '#2a2f3a';
      ctx.fillRect(x + 2, y + 4, 6, 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createNumberTexture(team: TeamData, number: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  if (team.liveryPattern === 'split') {
    // Audi R26 signature split titanium/carbon/red geometric livery
    ctx.fillStyle = team.primaryColor;
    ctx.fillRect(0, 0, 260, 256);
    ctx.fillStyle = team.secondaryColor;
    ctx.fillRect(260, 0, 252, 256);
    ctx.fillStyle = team.accentColor;
    ctx.beginPath();
    ctx.moveTo(235, 0);
    ctx.lineTo(285, 0);
    ctx.lineTo(220, 256);
    ctx.lineTo(170, 256);
    ctx.closePath();
    ctx.fill();
  } else if (team.liveryPattern === 'chevron') {
    // Cadillac MAC-26 signature split black/white chevron gradient livery
    ctx.fillStyle = team.primaryColor;
    ctx.fillRect(0, 0, 260, 256);
    ctx.fillStyle = team.secondaryColor;
    ctx.fillRect(260, 0, 252, 256);
    ctx.fillStyle = team.accentColor;
    for (let y = 0; y < 256; y += 36) {
      ctx.beginPath();
      ctx.moveTo(215, y);
      ctx.lineTo(255, y + 18);
      ctx.lineTo(215, y + 36);
      ctx.lineTo(232, y + 18);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    ctx.fillStyle = team.primaryColor;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = team.secondaryColor;
    ctx.beginPath();
    ctx.moveTo(0, 178);
    ctx.lineTo(512, 92);
    ctx.lineTo(512, 256);
    ctx.lineTo(0, 256);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = team.accentColor;
    ctx.beginPath();
    ctx.moveTo(0, 166);
    ctx.lineTo(512, 80);
    ctx.lineTo(512, 98);
    ctx.lineTo(0, 184);
    ctx.closePath();
    ctx.fill();
  }

  // Sharp F1 number
  ctx.save();
  ctx.translate(256, 134);
  ctx.transform(1, 0, -0.22, 1, 0, 0);
  ctx.font = 'bold 156px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 10;
  ctx.strokeText(String(number), 0, 0);
  ctx.fillStyle = team.numberColor;
  ctx.fillText(String(number), 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createSidewallTexture(colorHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#121316';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle rubber radial grain
  for (let r = 128; r < 252; r += 4) {
    ctx.strokeStyle = r % 8 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(256, 256, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Authentic dual Pirelli compound sidewall arcs
  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(256, 256, 198, 0.25, Math.PI - 0.25);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 256, 198, Math.PI + 0.25, Math.PI * 2 - 0.25);
  ctx.stroke();

  // Inner thin compound pin-stripe
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(256, 256, 148, 0, Math.PI * 2);
  ctx.stroke();

  // Deep machined alloy rim (2026 exposed sculpted rim aesthetic!)
  const rimGrad = ctx.createRadialGradient(256, 256, 20, 256, 256, 128);
  rimGrad.addColorStop(0, '#2a2e38');
  rimGrad.addColorStop(0.55, '#191c22');
  rimGrad.addColorStop(1, '#3d4350');
  ctx.fillStyle = rimGrad;
  ctx.beginPath();
  ctx.arc(256, 256, 128, 0, Math.PI * 2);
  ctx.fill();

  // 10 crisp aero wheel spokes
  ctx.strokeStyle = '#4c5362';
  ctx.lineWidth = 10;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(256 + Math.cos(a) * 34, 256 + Math.sin(a) * 34);
    ctx.lineTo(256 + Math.cos(a) * 116, 256 + Math.sin(a) * 116);
    ctx.stroke();
  }

  // Center lock nut
  ctx.fillStyle = '#c8d0dc';
  ctx.beginPath();
  ctx.arc(256, 256, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = colorHex;
  ctx.beginPath();
  ctx.arc(256, 256, 12, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 256, 16, 128, 256, 215);
  grad.addColorStop(0, 'rgba(0,0,0,0.82)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.50)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

function createTireTreadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#18181c';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1600; i++) {
    const shade = 16 + Math.floor(Math.random() * 18);
    ctx.fillStyle = `rgb(${shade},${shade},${shade + 2})`;
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let sharedCarbonTex: THREE.CanvasTexture | null = null;
let sharedShadowTex: THREE.CanvasTexture | null = null;
let sharedTreadTex: THREE.CanvasTexture | null = null;

/**
 * Builds an authentic 2026 FIA Regulation Formula 1 Car:
 *  - Narrower 1900 mm overall width & shorter 3400 mm wheelbase
 *  - Simplified narrower front wing with NO wheel eyebrow winglets
 *  - Dual ACTIVE AERO wings (BOTH front & rear wing flaps pivot between Z-Mode & X-Mode!)
 *  - In-washing wake control boards ahead of sculpted sidepods
 *  - Flatter narrower floor (-150 mm) + larger high-expansion rear diffuser with strakes
 *  - NO lower beam wing (removed under 2026 regs!)
 *  - Curved TubeGeometry titanium halo & multi-spoke 18-inch rims
 *  - Vertical FIA rear endplate safety LED lights + central ERS harvesting LED
 */
export function buildF1Car(
  team: TeamData,
  driver: DriverData,
  compound: TireCompound,
  castShadow = true
): F1CarRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const keep = <T extends { dispose: () => void }>(obj: T): T => {
    disposables.push(obj);
    return obj;
  };

  if (!sharedCarbonTex) sharedCarbonTex = createCarbonTexture();
  if (!sharedShadowTex) sharedShadowTex = createContactShadowTexture();
  if (!sharedTreadTex) sharedTreadTex = createTireTreadTexture();

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Soft ground contact shadow beneath car for photorealistic planted look
  const shadowGeo = keep(new THREE.PlaneGeometry(2.65, 5.9));
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = keep(
    new THREE.MeshBasicMaterial({
      map: sharedShadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    })
  );
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.set(0, 0.025, 0.1);
  root.add(contactShadow);

  // Team PBR physical paint material with clearcoat & real environment reflections
  const roughness =
    team.finish === 'gloss' ? 0.14 : team.finish === 'metallic' ? 0.20 : team.finish === 'satin' ? 0.30 : 0.42;
  const metalness =
    team.finish === 'metallic' ? 0.78 : team.finish === 'gloss' ? 0.32 : 0.20;
  const clearcoat = team.finish === 'gloss' ? 1.0 : team.finish === 'metallic' ? 0.9 : 0.28;

  const paintPrimary = keep(
    new THREE.MeshPhysicalMaterial({
      color: team.primaryColor,
      roughness,
      metalness,
      clearcoat,
      clearcoatRoughness: team.finish === 'matte' ? 0.45 : 0.08,
      envMapIntensity: 1.35,
    })
  );

  const paintSecondary = keep(
    new THREE.MeshPhysicalMaterial({
      color: team.secondaryColor,
      roughness: 0.26,
      metalness: 0.28,
      clearcoat: 0.65,
      envMapIntensity: 1.15,
    })
  );

  const paintAccent = keep(
    new THREE.MeshPhysicalMaterial({
      color: team.accentColor,
      roughness: 0.18,
      metalness: 0.42,
      clearcoat: 0.85,
      envMapIntensity: 1.25,
    })
  );

  const carbonMat = keep(
    new THREE.MeshStandardMaterial({
      color: '#20242c',
      map: sharedCarbonTex,
      roughness: 0.40,
      metalness: 0.42,
      envMapIntensity: 1.0,
    })
  );

  const darkMetal = keep(
    new THREE.MeshStandardMaterial({
      color: '#17191e',
      roughness: 0.28,
      metalness: 0.86,
    })
  );

  const numberTex = keep(createNumberTexture(team, driver.number));
  const numberMat = keep(
    new THREE.MeshPhysicalMaterial({
      map: numberTex,
      roughness: 0.20,
      metalness: 0.24,
      clearcoat: 0.75,
    })
  );

  const add = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    parent: THREE.Object3D = bodyGroup
  ): THREE.Mesh => {
    keep(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // =========================================================================
  // 2026 CAR DIMENSIONS (Forward = +Z, shorter 3.40m wheelbase, 1.90m width)
  // =========================================================================

  // ---- 1. Narrower Flatter 2026 Floor (-150mm) & Larger High-Expansion Diffuser ----
  const floorShape = new THREE.Shape();
  floorShape.moveTo(-0.82, -1.55);
  floorShape.lineTo(0.82, -1.55);
  floorShape.lineTo(0.86, 0.45);
  floorShape.lineTo(0.55, 1.05);
  floorShape.lineTo(-0.55, 1.05);
  floorShape.lineTo(-0.86, 0.45);
  floorShape.closePath();
  const floorGeo = keep(
    new THREE.ExtrudeGeometry(floorShape, { depth: 0.045, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.01, bevelSegments: 2 })
  );
  floorGeo.rotateX(Math.PI / 2);
  add(floorGeo, carbonMat, 0, 0.13, -0.05);

  // Subtle vortex-generating floor edge fins
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.035, 0.065, 1.95), paintAccent, side * 0.86, 0.13, -0.35);
    // 2026 In-Washing Wake Control Boards ahead of sidepods!
    const boardShape = new THREE.Shape();
    boardShape.moveTo(0, 0);
    boardShape.lineTo(0.54, 0.02);
    boardShape.lineTo(0.46, 0.36);
    boardShape.lineTo(0.06, 0.42);
    boardShape.closePath();
    const boardGeo = keep(new THREE.ExtrudeGeometry(boardShape, { depth: 0.022, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.005, bevelSegments: 1 }));
    boardGeo.rotateY(-Math.PI / 2);
    add(boardGeo, carbonMat, side * 0.68, 0.14, 0.56, 0, side * 0.18, side * 0.06);
  }

  // Larger 2026 high-expansion rear diffuser + vertical strakes
  add(new THREE.BoxGeometry(0.98, 0.30, 0.72), carbonMat, 0, 0.24, -1.78, 0.34);
  for (const sx of [-0.36, -0.18, 0, 0.18, 0.36]) {
    add(new THREE.BoxGeometry(0.018, 0.28, 0.62), carbonMat, sx, 0.22, -1.80, 0.28);
  }

  // ---- 2. Sculpted Tapered Monocoque Tub & Sleek 2026 Nose Cone ----
  // Beveled central chassis hull
  const tubShape = new THREE.Shape();
  tubShape.moveTo(-0.29, -0.95);
  tubShape.lineTo(0.29, -0.95);
  tubShape.lineTo(0.32, 0.55);
  tubShape.lineTo(0.22, 1.15);
  tubShape.lineTo(-0.22, 1.15);
  tubShape.lineTo(-0.32, 0.55);
  tubShape.closePath();
  const tubGeo = keep(
    new THREE.ExtrudeGeometry(tubShape, { depth: 0.36, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.05, bevelSegments: 4 })
  );
  tubGeo.rotateX(Math.PI / 2);
  add(tubGeo, paintPrimary, 0, 0.56, 0.12);

  // Smooth aerodynamic lofted nose cone (tapers gracefully to front wing pylon)
  const nosePts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.11, 0.08),
    new THREE.Vector2(0.17, 0.55),
    new THREE.Vector2(0.24, 1.25),
    new THREE.Vector2(0.28, 1.85),
  ];
  const noseGeo = keep(new THREE.LatheGeometry(nosePts, 16));
  noseGeo.scale(0.95, 1.0, 0.58);
  noseGeo.rotateX(-Math.PI / 2 + 0.055);
  add(noseGeo, paintPrimary, 0, 0.36, 2.74);

  // Nose vanity driver number plate
  const nosePlate = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.32, 0.17)), numberMat);
  nosePlate.position.set(0, 0.48, 1.56);
  nosePlate.rotation.set(-Math.PI / 2 + 0.12, 0, Math.PI);
  bodyGroup.add(nosePlate);

  // Nose tip accent trim + wing pylons
  add(new THREE.BoxGeometry(0.20, 0.06, 0.24), paintAccent, 0, 0.25, 2.66, 0.06);
  add(new THREE.BoxGeometry(0.032, 0.14, 0.24), carbonMat, 0.09, 0.19, 2.48);
  add(new THREE.BoxGeometry(0.032, 0.14, 0.24), carbonMat, -0.09, 0.19, 2.48);

  // ---- 3. 2026 Narrowed Active-Aero Front Wing (1.90m, NO wheel eyebrow winglets!) ----
  add(new THREE.BoxGeometry(1.88, 0.028, 0.30), carbonMat, 0, 0.12, 2.58); // fixed mainplane
  // Active front wing upper flap (rotates flat in X-Mode!)
  const activeFrontFlap = new THREE.Group();
  activeFrontFlap.position.set(0, 0.175, 2.50);
  bodyGroup.add(activeFrontFlap);
  add(new THREE.BoxGeometry(1.84, 0.024, 0.15), paintPrimary, 0, 0, -0.05, 0.26, 0, 0, activeFrontFlap);
  add(new THREE.BoxGeometry(1.80, 0.02, 0.10), paintAccent, 0, 0.04, -0.14, 0.34, 0, 0, activeFrontFlap);

  // Sleek 2026 in-washing front wing endplates
  for (const side of [-1, 1]) {
    const epShape = new THREE.Shape();
    epShape.moveTo(0, 0);
    epShape.lineTo(0.46, 0);
    epShape.lineTo(0.38, 0.28);
    epShape.lineTo(0.06, 0.24);
    epShape.closePath();
    const epGeo = keep(new THREE.ExtrudeGeometry(epShape, { depth: 0.026, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2 }));
    epGeo.rotateY(-Math.PI / 2);
    add(epGeo, paintPrimary, side * 0.94, 0.11, 2.34, 0, side * 0.07);
    add(new THREE.BoxGeometry(0.036, 0.04, 0.38), paintAccent, side * 0.94, 0.34, 2.50);
  }

  // ---- 4. Sculpted Beveled Sidepods & Downwash Cooling Bodywork ----
  for (const side of [-1, 1]) {
    const podShape = new THREE.Shape();
    podShape.moveTo(-0.98, 0.02);
    podShape.lineTo(0.76, 0.02);
    podShape.lineTo(0.68, 0.26);
    podShape.lineTo(0.18, 0.34);
    podShape.lineTo(-0.78, 0.22);
    podShape.lineTo(-1.12, 0.12);
    podShape.closePath();
    const podGeo = keep(
      new THREE.ExtrudeGeometry(podShape, { depth: 0.42, bevelEnabled: true, bevelSize: 0.065, bevelThickness: 0.055, bevelSegments: 4 })
    );
    podGeo.rotateY(-Math.PI / 2);
    const px = side > 0 ? 0.67 : -0.25;
    add(podGeo, paintPrimary, px, 0.18, -0.18);

    // Sidepod dark cooling inlet duct
    add(new THREE.BoxGeometry(0.42, 0.14, 0.12), darkMetal, side * 0.49, 0.41, 0.56);
    // Sidepod lower undercut stripe
    add(new THREE.BoxGeometry(0.44, 0.07, 1.48), paintSecondary, side * 0.48, 0.18, -0.22);
    // Shoulder aero accent line
    add(new THREE.BoxGeometry(0.08, 0.04, 1.42), paintAccent, side * 0.66, 0.47, -0.25, -0.05);

    // Driver number panel on sculpted engine cover
    const sidePlate = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.62, 0.29)), numberMat);
    sidePlate.position.set(side * 0.285, 0.66, -0.78);
    sidePlate.rotation.set(0, side * Math.PI / 2, 0);
    bodyGroup.add(sidePlate);

    // Wing mirror aero pods
    add(new THREE.BoxGeometry(0.22, 0.022, 0.036), carbonMat, side * 0.40, 0.55, 0.56);
    add(new THREE.BoxGeometry(0.15, 0.055, 0.10), paintPrimary, side * 0.50, 0.58, 0.56);
  }

  // ---- 5. Smooth Sculpted Engine Cover, Roll Hoop, Airbox & Shark Fin ----
  const coverShape = new THREE.Shape();
  coverShape.moveTo(-1.35, 0.05);
  coverShape.lineTo(0.32, 0.05);
  coverShape.lineTo(0.18, 0.42);
  coverShape.lineTo(-0.35, 0.40);
  coverShape.lineTo(-1.12, 0.26);
  coverShape.lineTo(-1.55, 0.14);
  coverShape.closePath();
  const coverGeo = keep(
    new THREE.ExtrudeGeometry(coverShape, { depth: 0.34, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.06, bevelSegments: 4 })
  );
  coverGeo.rotateY(-Math.PI / 2);
  add(coverGeo, paintPrimary, 0.17, 0.42, -0.45);

  // Shark fin
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.98, 0);
  finShape.lineTo(0.08, 0);
  finShape.lineTo(0.04, 0.26);
  finShape.lineTo(-0.88, 0.22);
  finShape.closePath();
  const finGeo = keep(new THREE.ExtrudeGeometry(finShape, { depth: 0.024, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 1 }));
  finGeo.rotateY(-Math.PI / 2);
  add(finGeo, paintSecondary, 0.012, 0.72, -0.58);
  add(new THREE.BoxGeometry(0.032, 0.045, 0.94), paintAccent, 0, 0.96, -1.02, -0.03);

  // Roll hoop airbox intake
  add(new THREE.BoxGeometry(0.24, 0.20, 0.32), paintSecondary, 0, 0.87, -0.18);
  add(new THREE.BoxGeometry(0.16, 0.14, 0.06), darkMetal, 0, 0.87, -0.01);

  // T-Cam (Black #1 car, Fluorescent Yellow #2 car)
  const tCamMat = keep(
    new THREE.MeshStandardMaterial({
      color: driver.tCamColor === 'yellow' ? '#E4FF00' : '#141518',
      roughness: 0.3,
      metalness: 0.25,
    })
  );
  add(new THREE.BoxGeometry(0.045, 0.09, 0.055), tCamMat, 0, 1.02, -0.22);
  add(new THREE.BoxGeometry(0.34, 0.035, 0.08), tCamMat, 0, 1.07, -0.22);

  // Central exhaust pipe (cleanly exposed with NO 2026 beam wing!)
  const exhaustGeo = keep(new THREE.CylinderGeometry(0.056, 0.068, 0.28, 16));
  add(exhaustGeo, darkMetal, 0, 0.38, -1.96, Math.PI / 2);

  // Central Rear Crash Structure + ERS/Rain LED Light
  const rearLightMat = keep(
    new THREE.MeshStandardMaterial({
      color: '#ff1a1a',
      emissive: '#ff0000',
      emissiveIntensity: 0.8,
      roughness: 0.2,
    })
  );
  add(new THREE.BoxGeometry(0.058, 0.15, 0.04), rearLightMat, 0, 0.27, -2.14);

  // ---- 6. Cockpit, Curved TubeGeometry Titanium Halo, Helmet & Steering Wheel ----
  add(new THREE.BoxGeometry(0.46, 0.06, 0.86), darkMetal, 0, 0.54, 0.32);

  // Curved Titanium Halo (smooth authentic geometry!)
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.67, -0.02),
    new THREE.Vector3(-0.25, 0.72, 0.32),
    new THREE.Vector3(0, 0.73, 0.66),
    new THREE.Vector3(0.25, 0.72, 0.32),
    new THREE.Vector3(0.27, 0.67, -0.02),
  ]);
  const haloTubeGeo = keep(new THREE.TubeGeometry(haloCurve, 28, 0.026, 10, false));
  const haloMat = keep(
    new THREE.MeshPhysicalMaterial({
      color: team.secondaryColor,
      roughness: 0.22,
      metalness: 0.72,
      clearcoat: 0.65,
    })
  );
  add(haloTubeGeo, haloMat, 0, 0, 0);
  // Central Halo forward pillar
  add(new THREE.BoxGeometry(0.032, 0.24, 0.055), haloMat, 0, 0.62, 0.72, 0.38);

  // Cockpit steering wheel with live shift LEDs
  const wheelGrp = new THREE.Group();
  wheelGrp.position.set(0, 0.56, 0.68);
  wheelGrp.rotation.x = -0.22;
  bodyGroup.add(wheelGrp);
  add(new THREE.BoxGeometry(0.26, 0.12, 0.028), carbonMat, 0, 0, 0, 0, 0, 0, wheelGrp);
  const steeringShiftLeds: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < 10; i++) {
    const col = i < 4 ? '#00ff55' : i < 7 ? '#ff2a2a' : '#2a8cff';
    const lm = keep(new THREE.MeshBasicMaterial({ color: col }));
    lm.color.multiplyScalar(0.18);
    steeringShiftLeds.push(lm);
    add(new THREE.BoxGeometry(0.017, 0.013, 0.01), lm, -0.09 + i * 0.02, 0.044, -0.016, 0, 0, 0, wheelGrp);
  }

  // Sculpted Driver Helmet
  const helmetGrp = new THREE.Group();
  helmetGrp.position.set(0, 0.69, 0.12);
  bodyGroup.add(helmetGrp);
  const helmetMat = keep(
    new THREE.MeshPhysicalMaterial({ color: driver.helmetPrimary, roughness: 0.12, metalness: 0.3, clearcoat: 1.0 })
  );
  const visorMat = keep(
    new THREE.MeshPhysicalMaterial({ color: driver.helmetAccent, roughness: 0.06, metalness: 0.94, clearcoat: 1.0 })
  );
  const stripeMat = keep(new THREE.MeshStandardMaterial({ color: driver.helmetSecondary, roughness: 0.2 }));
  add(new THREE.SphereGeometry(0.142, 20, 14), helmetMat, 0, 0, 0, 0, 0, 0, helmetGrp);
  add(new THREE.BoxGeometry(0.215, 0.072, 0.12), visorMat, 0, 0.02, 0.092, -0.05, 0, 0, helmetGrp);
  add(new THREE.BoxGeometry(0.075, 0.115, 0.25), stripeMat, 0, 0.082, -0.01, -0.08, 0, 0, helmetGrp);

  // ---- 7. 2026 Rear Wing (NO Beam Wing, Active X/Z-Mode Flap, Endplate Safety LEDs!) ----
  add(new THREE.BoxGeometry(0.044, 0.50, 0.075), carbonMat, 0, 0.52, -1.96);
  const endplateLightMats: THREE.MeshStandardMaterial[] = [];
  for (const side of [-1, 1]) {
    const rEpShape = new THREE.Shape();
    rEpShape.moveTo(0, 0);
    rEpShape.lineTo(0.46, 0);
    rEpShape.lineTo(0.42, 0.56);
    rEpShape.lineTo(0.08, 0.58);
    rEpShape.closePath();
    const rEpGeo = keep(new THREE.ExtrudeGeometry(rEpShape, { depth: 0.032, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2 }));
    rEpGeo.rotateY(-Math.PI / 2);
    add(rEpGeo, paintSecondary, side * 0.48 + 0.016, 0.36, -2.23);
    add(new THREE.BoxGeometry(0.042, 0.07, 0.42), paintAccent, side * 0.48, 0.90, -2.01);

    // 2026 vertical FIA rear wing endplate LED lights
    const elMat = keep(
      new THREE.MeshStandardMaterial({ color: '#ff2020', emissive: '#ff1200', emissiveIntensity: 1.6, roughness: 0.15 })
    );
    endplateLightMats.push(elMat);
    add(new THREE.BoxGeometry(0.046, 0.28, 0.025), elMat, side * 0.48, 0.62, -2.23);
  }

  // Rear wing mainplane (lower fixed element)
  add(new THREE.BoxGeometry(0.95, 0.03, 0.28), paintPrimary, 0, 0.72, -1.96, 0.11);

  // Active Aero Rear Wing upper flap (rotates cleanly flat in X-Mode!)
  const drsFlap = new THREE.Group();
  drsFlap.position.set(0, 0.86, -2.08);
  bodyGroup.add(drsFlap);
  add(new THREE.BoxGeometry(0.94, 0.026, 0.21), paintAccent, 0, 0, 0.08, 0.32, 0, 0, drsFlap);

  // ---- 8. Exposed Carbon Double-Wishbone Suspension (shorter 3.40m wheelbase!) ----
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.54, 0.022, 0.042), carbonMat, side * 0.52, 0.41, 1.64, 0, side * 0.14, side * -0.07);
    add(new THREE.BoxGeometry(0.54, 0.022, 0.042), carbonMat, side * 0.52, 0.23, 1.62, 0, side * -0.1, side * 0.04);
    add(new THREE.BoxGeometry(0.54, 0.018, 0.030), carbonMat, side * 0.50, 0.35, 1.48, 0, side * -0.24, side * -0.20);

    add(new THREE.BoxGeometry(0.56, 0.024, 0.044), carbonMat, side * 0.52, 0.39, -1.62, 0, side * -0.12, side * -0.06);
    add(new THREE.BoxGeometry(0.56, 0.024, 0.044), carbonMat, side * 0.52, 0.22, -1.62, 0, side * 0.08, side * 0.04);
  }

  // ---- 9. 2026 Narrower 18-Inch Pirelli Tires + Exposed Rims + Glowing Brake Discs ----
  const compColor = COMPOUND_PARAMS[compound].color;
  const sidewallTex = keep(createSidewallTexture(compColor));
  const treadMat = keep(
    new THREE.MeshStandardMaterial({
      color: '#1b1b20',
      map: sharedTreadTex,
      roughness: 0.88,
      metalness: 0.05,
    })
  );

  const tireSidewallMats: THREE.MeshStandardMaterial[] = [];
  const brakeDiscs: THREE.MeshStandardMaterial[] = [];
  const frontWheelPivots: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  const wheelMeshes: THREE.Object3D[] = [];

  // Narrower 2026 stance (total width = ~1.90m, wheelbase = 3.40m)
  const wheelDefs = [
    { x: 0.80, y: 0.355, z: 1.70, w: 0.285, r: 0.355, isFront: true },
    { x: -0.80, y: 0.355, z: 1.70, w: 0.285, r: 0.355, isFront: true },
    { x: 0.82, y: 0.355, z: -1.70, w: 0.375, r: 0.355, isFront: false },
    { x: -0.82, y: 0.355, z: -1.70, w: 0.375, r: 0.355, isFront: false },
  ];

  wheelDefs.forEach((wd, i) => {
    const swMat = keep(new THREE.MeshStandardMaterial({ map: sidewallTex, roughness: 0.5, metalness: 0.18 }));
    tireSidewallMats.push(swMat);

    const discMat = keep(
      new THREE.MeshStandardMaterial({
        color: '#2c2f34',
        emissive: '#ff4800',
        emissiveIntensity: 0,
        roughness: 0.45,
        metalness: 0.78,
      })
    );
    brakeDiscs.push(discMat);

    const parent = new THREE.Group();
    parent.position.set(wd.x, wd.y, wd.z);
    root.add(parent);
    if (wd.isFront) frontWheelPivots[i] = parent;

    const spinGrp = new THREE.Group();
    parent.add(spinGrp);

    const tireGeo = keep(new THREE.CylinderGeometry(wd.r, wd.r, wd.w, 32));
    tireGeo.rotateZ(Math.PI / 2);
    const tireMesh = new THREE.Mesh(tireGeo, [treadMat, swMat, swMat]);
    tireMesh.castShadow = castShadow;
    tireMesh.receiveShadow = true;
    spinGrp.add(tireMesh);

    const discGeo = keep(new THREE.CylinderGeometry(0.195, 0.195, wd.w * 0.56, 20));
    discGeo.rotateZ(Math.PI / 2);
    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.position.x = wd.x > 0 ? -0.055 : 0.055;
    spinGrp.add(discMesh);

    wheelMeshes.push(spinGrp);
  });

  return {
    root,
    bodyGroup,
    drsFlap,
    activeFrontFlap,
    frontWheelPivots,
    wheelMeshes: wheelMeshes as [THREE.Object3D, THREE.Object3D, THREE.Object3D, THREE.Object3D],
    brakeDiscs,
    tireSidewallMats,
    rearLightMat,
    endplateLightMats,
    steeringShiftLeds,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
