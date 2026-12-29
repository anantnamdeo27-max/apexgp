import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { TimeOfDay } from '../data/circuits';

export type CameraMode = 'tcam' | 'chase' | 'cockpit' | 'nose';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  tcam: 'T-CAM BROADCAST',
  chase: 'CHASE CAM',
  cockpit: 'COCKPIT HALO',
  nose: 'FRONT WING',
};

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

const SKY_VERT = `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uSunIntensity;
  uniform float uNightFactor;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec3 dir = normalize(vWorldPos);
    float h = clamp(dir.y, 0.0, 1.0);
    float grad = pow(h, 0.52);
    vec3 col = mix(uHorizonColor, uTopColor, grad);

    // Subtle wispy atmospheric clouds on daytime/golden skies
    if (dir.y > 0.02 && uNightFactor < 0.7) {
      vec2 uv = dir.xz / (dir.y + 0.18) * 1.4;
      float cl = noise(uv) * 0.6 + noise(uv * 2.4 + vec2(3.1, 1.7)) * 0.4;
      float cloudMask = smoothstep(0.56, 0.86, cl) * smoothstep(0.02, 0.25, dir.y) * (1.0 - uNightFactor);
      col = mix(col, mix(vec3(1.0), uSunColor, 0.28), cloudMask * 0.45);
    }

    // Crisp Rayleigh/Mie sun halo + disc
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float halo = pow(sunDot, 12.0) * 0.35 * uSunIntensity;
    float disc = smoothstep(0.9991, 0.9997, sunDot) * 2.4 * uSunIntensity;
    col += uSunColor * (halo + disc);

    // Crisp starfield on night circuits
    if (uNightFactor > 0.5 && dir.y > 0.04) {
      vec2 sUv = floor(dir.xz / (dir.y + 0.3) * 180.0);
      float st = hash(sUv);
      if (st > 0.996) {
        col += vec3(0.85, 0.92, 1.0) * smoothstep(0.04, 0.28, dir.y) * uNightFactor * 0.9;
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class F1Renderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fillLight: THREE.DirectionalLight;
  private skyMesh: THREE.Mesh;
  private skyUniforms: Record<string, THREE.IUniform>;
  private pmrem: THREE.PMREMGenerator;
  private currentEnvRT: THREE.WebGLRenderTarget | null = null;

  // Titanium underfloor sparks
  private readonly maxSparks = 280;
  private sparks: Particle[] = [];
  private sparkPositions: Float32Array;
  private sparkGeo: THREE.BufferGeometry;

  // Tire lockup / wheelspin smoke
  private readonly maxSmoke = 140;
  private smoke: Particle[] = [];
  private smokePositions: Float32Array;
  private smokeGeo: THREE.BufferGeometry;

  private showroomGroup: THREE.Group;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camInit = false;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#9cc5e8', 0.00042);

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.12, 4200);

    // Post-processing pipeline with cinematic UnrealBloomPass (selective threshold keeps daytime sky clean while glowing brake rotors, sparks, lights & beacons pop!)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.34,
      0.42,
      1.05
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Custom GLSL Atmospheric Sky Dome
    this.skyUniforms = {
      uTopColor: { value: new THREE.Color('#1e5cb3') },
      uHorizonColor: { value: new THREE.Color('#a4ccf2') },
      uSunColor: { value: new THREE.Color('#fff1cc') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.58, 0.65).normalize() },
      uSunIntensity: { value: 1.0 },
      uNightFactor: { value: 0.0 },
    };
    const skyGeo = new THREE.SphereGeometry(2800, 40, 24);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);

    // Broadcast-grade 3-point lighting rig
    this.hemiLight = new THREE.HemisphereLight('#d6ecff', '#3a463a', 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff5e0', 2.85);
    this.sunLight.position.set(160, 250, 140);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 420;
    const d = 56;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00035;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight('#8ab4f8', 0.72);
    this.fillLight.position.set(-120, 80, -140);
    this.scene.add(this.fillLight);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    // Titanium Spark Particle System (blazing bloom!)
    this.sparkPositions = new Float32Array(this.maxSparks * 3);
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: '#ffcb4d',
      size: 0.28,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkPoints = new THREE.Points(this.sparkGeo, sparkMat);
    sparkPoints.frustumCulled = false;
    this.scene.add(sparkPoints);

    // Tire Smoke Particle System
    this.smokePositions = new Float32Array(this.maxSmoke * 3);
    this.smokeGeo = new THREE.BufferGeometry();
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.smokePositions, 3));
    const smokeMat = new THREE.PointsMaterial({
      color: '#d8dce2',
      size: 1.35,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const smokePoints = new THREE.Points(this.smokeGeo, smokeMat);
    smokePoints.frustumCulled = false;
    this.scene.add(smokePoints);

    this.showroomGroup = this.buildShowroomStage();
    this.scene.add(this.showroomGroup);

    this.applyLighting('day');
    window.addEventListener('resize', this.handleResize);
  }

  private buildShowroomStage(): THREE.Group {
    const g = new THREE.Group();
    const floorGeo = new THREE.CircleGeometry(30, 72);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#0e1116',
      roughness: 0.16,
      metalness: 0.72,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.receiveShadow = true;
    g.add(floor);

    // Glowing F1 red inner ring
    const ringGeo = new THREE.RingGeometry(3.9, 4.04, 72);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.08, 0.04), side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.015;
    g.add(ring);

    const ring2Geo = new THREE.RingGeometry(6.8, 6.86, 72);
    ring2Geo.rotateX(-Math.PI / 2);
    const ring2 = new THREE.Mesh(
      ring2Geo,
      new THREE.MeshBasicMaterial({ color: '#384152', side: THREE.DoubleSide })
    );
    ring2.position.y = 0.012;
    g.add(ring2);

    // Studio softbox overhead reflection strips (reflects photorealistically on clearcoat!)
    const panelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.95, 2.1) });
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 8.2), panelMat);
      p.position.set(-2.5 + i * 2.5, 4.8, 0);
      g.add(p);
    }

    return g;
  }

  public setShowroomMode(enabled: boolean): void {
    this.showroomGroup.visible = enabled;
    if (enabled) {
      this.scene.background = new THREE.Color('#07090e');
      this.scene.fog = new THREE.FogExp2('#07090e', 0.022);
      this.skyMesh.visible = false;
      this.hemiLight.color.set('#e2edff');
      this.hemiLight.groundColor.set('#141820');
      this.hemiLight.intensity = 1.15;
      this.sunLight.color.set('#ffffff');
      this.sunLight.intensity = 2.8;
      this.sunLight.position.set(10, 14, 10);
      this.sunLight.target.position.set(0, 0.5, 0);
      this.fillLight.color.set('#ff3528');
      this.fillLight.intensity = 0.9;
      this.fillLight.position.set(-9, 5, -9);
      this.bloomPass.strength = 0.36;
      this.renderer.toneMappingExposure = 1.12;
      this.generateEnvTexture('#1d2536', '#090b10', '#2f3a4f');
      this.camInit = false;
    } else {
      this.skyMesh.visible = true;
    }
  }

  public applyLighting(tod: TimeOfDay): void {
    let top = '#1f5fb8';
    let horizon = '#a8d0f5';
    let sunCol = '#fff6e0';
    let fogColor = '#a8d0f5';
    let fogDensity = 0.00038;
    let sunIntensity = 1.0;
    let nightFactor = 0.0;

    if (tod === 'day') {
      this.sunLight.color.set('#fff6e5');
      this.sunLight.intensity = 2.75;
      this.hemiLight.color.set('#d2ebff');
      this.hemiLight.groundColor.set('#3f4f3c');
      this.hemiLight.intensity = 0.92;
      this.fillLight.color.set('#8ab8f0');
      this.fillLight.intensity = 0.65;
      this.bloomPass.strength = 0.28;
      this.renderer.toneMappingExposure = 1.04;
    } else if (tod === 'golden') {
      top = '#315482';
      horizon = '#f4a261';
      sunCol = '#ffc578';
      fogColor = '#e6a875';
      fogDensity = 0.00048;
      this.sunLight.color.set('#ffb870');
      this.sunLight.intensity = 2.55;
      this.hemiLight.color.set('#ffd2a6');
      this.hemiLight.groundColor.set('#3d3228');
      this.hemiLight.intensity = 0.8;
      this.fillLight.color.set('#6b84ab');
      this.fillLight.intensity = 0.62;
      this.bloomPass.strength = 0.40;
      this.renderer.toneMappingExposure = 1.08;
    } else if (tod === 'dusk') {
      top = '#13203d';
      horizon = '#d96e52';
      sunCol = '#ff925c';
      fogColor = '#3c3045';
      fogDensity = 0.00056;
      sunIntensity = 0.85;
      nightFactor = 0.45;
      this.sunLight.color.set('#ff9b66');
      this.sunLight.intensity = 2.0;
      this.hemiLight.color.set('#9bb4df');
      this.hemiLight.groundColor.set('#1f1d24');
      this.hemiLight.intensity = 0.84;
      this.fillLight.color.set('#fff4dc');
      this.fillLight.intensity = 0.82;
      this.bloomPass.strength = 0.48;
      this.renderer.toneMappingExposure = 1.18;
    } else {
      top = '#040712';
      horizon = '#142038';
      sunCol = '#b8d4ff';
      fogColor = '#0c1322';
      fogDensity = 0.00078;
      sunIntensity = 0.0;
      nightFactor = 1.0;
      this.sunLight.color.set('#fff6e8');
      this.sunLight.intensity = 2.15;
      this.hemiLight.color.set('#7fa0d6');
      this.hemiLight.groundColor.set('#1e222a');
      this.hemiLight.intensity = 0.96;
      this.fillLight.color.set('#9ec5ff');
      this.fillLight.intensity = 0.9;
      this.bloomPass.strength = 0.56;
      this.renderer.toneMappingExposure = 1.28;
    }

    this.skyUniforms.uTopColor.value.set(top);
    this.skyUniforms.uHorizonColor.value.set(horizon);
    this.skyUniforms.uSunColor.value.set(sunCol);
    this.skyUniforms.uSunIntensity.value = sunIntensity;
    this.skyUniforms.uNightFactor.value = nightFactor;

    this.scene.background = new THREE.Color(fogColor);
    this.scene.fog = new THREE.FogExp2(fogColor, fogDensity);
    this.generateEnvTexture(top, fogColor, horizon);
  }

  private createGradientTex(top: string, bottom: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, top);
    grad.addColorStop(0.6, bottom);
    grad.addColorStop(1, bottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private generateEnvTexture(top: string, bottom: string, horizon: string): void {
    const envScene = new THREE.Scene();
    const g = new THREE.SphereGeometry(20, 16, 12);
    const m = new THREE.MeshBasicMaterial({ map: this.createGradientTex(top, horizon), side: THREE.BackSide });
    envScene.add(new THREE.Mesh(g, m));

    // Bright studio/sun overhead reflection strips for unmistakable clearcoat car reflections
    const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.4, 2.6) });
    for (let i = -1; i <= 1; i++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.2, 16), stripMat);
      strip.position.set(i * 5, 11, 0);
      envScene.add(strip);
    }

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshBasicMaterial({ color: bottom, side: THREE.DoubleSide })
    );
    ground.rotation.x = Math.PI / 2;
    ground.position.y = -8;
    envScene.add(ground);

    if (this.currentEnvRT) this.currentEnvRT.dispose();
    this.currentEnvRT = this.pmrem.fromScene(envScene);
    this.scene.environment = this.currentEnvRT.texture;
    g.dispose();
    m.dispose();
    m.map?.dispose();
  }

  public emitSparks(x: number, y: number, z: number, vx: number, vy: number, vz: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= this.maxSparks) this.sparks.shift();
      this.sparks.push({
        x: x + (Math.random() - 0.5) * 0.45,
        y: y + 0.08,
        z: z + (Math.random() - 0.5) * 0.45,
        vx: -vx * (0.22 + Math.random() * 0.35) + (Math.random() - 0.5) * 5.5,
        vy: 1.5 + Math.random() * 4.8 + vy * 0.2,
        vz: -vz * (0.22 + Math.random() * 0.35) + (Math.random() - 0.5) * 5.5,
        life: 0.16 + Math.random() * 0.28,
        maxLife: 0.4,
      });
    }
  }

  public emitSmoke(x: number, y: number, z: number, vx: number, vz: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.smoke.length >= this.maxSmoke) this.smoke.shift();
      this.smoke.push({
        x: x + (Math.random() - 0.5) * 1.1,
        y: y + 0.22,
        z: z + (Math.random() - 0.5) * 0.8,
        vx: -vx * 0.06 + (Math.random() - 0.5) * 1.8,
        vy: 0.9 + Math.random() * 1.4,
        vz: -vz * 0.06 + (Math.random() - 0.5) * 1.8,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
      });
    }
  }

  public updateSparks(dt: number): void {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.vy -= 14 * dt;
      if (s.y < 0.04) {
        s.y = 0.04;
        s.vy *= -0.35;
      }
    }
    for (let i = 0; i < this.maxSparks; i++) {
      if (i < this.sparks.length) {
        const s = this.sparks[i];
        this.sparkPositions[i * 3] = s.x;
        this.sparkPositions[i * 3 + 1] = s.y;
        this.sparkPositions[i * 3 + 2] = s.z;
      } else {
        this.sparkPositions[i * 3 + 1] = -9999;
      }
    }
    this.sparkGeo.attributes.position.needsUpdate = true;

    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const s = this.smoke[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.smoke.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
    }
    for (let i = 0; i < this.maxSmoke; i++) {
      if (i < this.smoke.length) {
        const s = this.smoke[i];
        this.smokePositions[i * 3] = s.x;
        this.smokePositions[i * 3 + 1] = s.y;
        this.smokePositions[i * 3 + 2] = s.z;
      } else {
        this.smokePositions[i * 3 + 1] = -9999;
      }
    }
    this.smokeGeo.attributes.position.needsUpdate = true;
  }

  public updateShowroomCamera(elapsed: number): void {
    const r = 6.0;
    const angle = elapsed * 0.34 + 0.7;
    this.camera.fov = 38;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(Math.sin(angle) * r, 1.9, Math.cos(angle) * r);
    this.camera.lookAt(0, 0.52, 0.1);
  }

  public updateRaceCamera(
    mode: CameraMode,
    carX: number,
    carY: number,
    carZ: number,
    yaw: number,
    pitch: number,
    speedKmh: number,
    shake: number,
    dt: number
  ): void {
    this.sunLight.position.set(carX + 95, carY + 150, carZ + 85);
    this.sunLight.target.position.set(carX, carY, carZ);
    this.sunLight.target.updateMatrixWorld();

    const speedFactor = Math.min(1, speedKmh / 355);
    const targetFov =
      mode === 'nose' ? 72 + speedFactor * 14 : mode === 'cockpit' ? 66 + speedFactor * 10 : mode === 'tcam' ? 60 + speedFactor * 12 : 58 + speedFactor * 13;
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 7);
    this.camera.updateProjectionMatrix();

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const shakeX = (Math.random() - 0.5) * shake * 0.11;
    const shakeY = (Math.random() - 0.5) * shake * 0.08;

    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();

    if (mode === 'tcam') {
      desiredPos.set(carX - sinY * 1.1, carY + 1.54, carZ - cosY * 1.1);
      desiredLook.set(carX + sinY * 18, carY + 0.65 - pitch * 12, carZ + cosY * 18);
      this.camera.position.set(desiredPos.x + shakeX, desiredPos.y + shakeY, desiredPos.z);
      this.camera.lookAt(desiredLook);
      this.camInit = false;
      return;
    }

    if (mode === 'cockpit') {
      desiredPos.set(carX - sinY * 0.08, carY + 0.90, carZ - cosY * 0.08);
      desiredLook.set(carX + sinY * 22, carY + 0.68 - pitch * 15, carZ + cosY * 22);
      this.camera.position.set(desiredPos.x + shakeX * 0.6, desiredPos.y + shakeY * 0.6, desiredPos.z);
      this.camera.lookAt(desiredLook);
      this.camInit = false;
      return;
    }

    if (mode === 'nose') {
      desiredPos.set(carX + sinY * 2.45, carY + 0.46, carZ + cosY * 2.45);
      desiredLook.set(carX + sinY * 32, carY + 0.36 - pitch * 12, carZ + cosY * 32);
      this.camera.position.set(desiredPos.x + shakeX, desiredPos.y + shakeY, desiredPos.z);
      this.camera.lookAt(desiredLook);
      this.camInit = false;
      return;
    }

    const backDist = 6.0 + speedFactor * 1.0;
    desiredPos.set(carX - sinY * backDist, carY + 2.25, carZ - cosY * backDist);
    desiredLook.set(carX + sinY * 9, carY + 0.82, carZ + cosY * 9);

    if (!this.camInit) {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
      this.camInit = true;
    } else {
      const followRate = Math.min(1, dt * 11);
      this.camPos.lerp(desiredPos, followRate);
      this.camLook.lerp(desiredLook, Math.min(1, dt * 16));
    }

    this.camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);
    this.camera.lookAt(this.camLook);
  }

  public render(): void {
    this.composer.render();
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.currentEnvRT?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
