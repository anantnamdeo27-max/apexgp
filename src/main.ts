import './style.css';
import { getCircuitById } from './data/circuits';
import { findDriverEntry, getAllDrivers, GridEntry } from './data/teams';
import { F1AudioEngine } from './engine/audio';
import { AIDriverProfile, OtherCarSummary, computeAIInput, createAIProfile } from './engine/ai';
import { F1CarRig, buildF1Car } from './engine/carBuilder';
import {
  CarInput,
  CarPhysicsState,
  ErsMode,
  PHYSICS_CONSTANTS,
  StepTrackContext,
  TireCompound,
  createInitialCarState,
  stepCarPhysics,
} from './engine/physics';
import { CameraMode, F1Renderer } from './engine/scene';
import { BuiltTrack, buildCircuit } from './engine/trackBuilder';
import { HudCarItem, RaceHud } from './ui/hud';
import { PaddockMenu, RaceConfig } from './ui/menu';

type AppState = 'menu' | 'formation' | 'starting' | 'racing' | 'paused' | 'finished';

interface Racer {
  entry: GridEntry;
  rig: F1CarRig;
  state: CarPhysicsState;
  aiProfile: AIDriverProfile;
  isPlayer: boolean;
}

class ApexGpApp {
  private renderer: F1Renderer;
  private audio: F1AudioEngine;
  private hud: RaceHud;
  private menu: PaddockMenu;

  private appState: AppState = 'menu';
  private showroomCar: F1CarRig | null = null;
  private track: BuiltTrack | null = null;
  private trackCtx: StepTrackContext | null = null;
  private racers: Racer[] = [];
  private activeConfig: RaceConfig | null = null;

  private camMode: CameraMode = 'tcam';
  private camOrder: CameraMode[] = ['tcam', 'chase', 'cockpit', 'nose'];

  // Keyboard state
  private keys = new Set<string>();
  private pendingShiftUp = false;
  private pendingShiftDown = false;
  private pendingDrsToggle = false;
  private playerErsMode: ErsMode = 'balanced';
  private steerSmooth = 0;

  // Start sequence & FIA Race Control timers
  private startSeqTimer = 0;
  private startLightsLit = 0;
  private lightsOutAt = 4.6;
  private goBannerTimer = 0;
  private lastDrsState = false;
  private lastImpactAlert = 0;
  private recoveryBannerTimer = 0;
  private fiaPenaltyNoticeTimer = 0;
  private fiaPenaltyNoticeText = '';
  private lastSeenStrikes = 0;
  private lastSeenPenalties = 0;

  // Loop timing
  private lastFrameTime = performance.now();
  private elapsed = 0;
  private rafId = 0;

  constructor() {
    const canvasRoot = document.getElementById('canvas-root')!;
    const uiRoot = document.getElementById('ui-root')!;

    this.renderer = new F1Renderer(canvasRoot);
    this.audio = new F1AudioEngine();

    this.hud = new RaceHud(uiRoot, {
      onResume: () => this.togglePause(),
      onRestart: () => {
        if (this.activeConfig) this.startRace(this.activeConfig);
      },
      onQuitToMenu: () => this.returnToMenu(),
      onToggleMute: () => this.toggleMute(),
      onSwitchCamera: () => this.cycleCamera(),
      onSkipFormation: () => this.snapToStartingGrid(),
    });

    this.menu = new PaddockMenu(uiRoot, {
      onCarChange: (team, driver, compound) => this.updateShowroomCar(team.id, driver.id, compound),
      onStartRace: (cfg) => this.startRace(cfg),
    });

    this.bindInput();
    this.renderer.setShowroomMode(true);
    this.updateShowroomCar(
      this.menu.getSelectedTeam().id,
      this.menu.getSelectedDriver().id,
      this.menu.config.compound
    );

    this.loop(performance.now());
  }

  private updateShowroomCar(teamId: string, driverId: string, compound: TireCompound): void {
    if (this.showroomCar) {
      this.renderer.scene.remove(this.showroomCar.root);
      this.showroomCar.dispose();
      this.showroomCar = null;
    }
    const entry = findDriverEntry(driverId);
    const rig = buildF1Car(entry.team, entry.driver, compound, true);
    rig.root.position.set(0, 0, 0);
    rig.root.rotation.set(0, 0.35, 0);
    this.renderer.scene.add(rig.root);
    this.showroomCar = rig;
  }

  private clearRace(): void {
    for (const r of this.racers) {
      this.renderer.scene.remove(r.rig.root);
      r.rig.dispose();
    }
    this.racers = [];
    if (this.track) {
      this.renderer.scene.remove(this.track.group);
      this.track.dispose();
      this.track = null;
    }
    this.trackCtx = null;
  }

  private async startRace(config: RaceConfig): Promise<void> {
    await this.audio.init();
    this.activeConfig = config;
    this.clearRace();

    if (this.showroomCar) {
      this.renderer.scene.remove(this.showroomCar.root);
      this.showroomCar.dispose();
      this.showroomCar = null;
    }

    const circuit = getCircuitById(config.circuitId);
    this.renderer.setShowroomMode(false);
    this.renderer.applyLighting(circuit.timeOfDay);

    // Build real-world scaled 3D circuit
    this.track = buildCircuit(circuit);
    this.track.racingLineMesh.visible = config.assists.racingLine;
    this.renderer.scene.add(this.track.group);

    const dfMap = {
      Low: 0.78,
      'Medium-Low': 0.89,
      Medium: 1.0,
      'Medium-High': 1.1,
      High: 1.2,
    };
    const dragMap = {
      Low: 0.76,
      'Medium-Low': 0.88,
      Medium: 1.0,
      'Medium-High': 1.09,
      High: 1.18,
    };

    this.trackCtx = {
      samples: this.track.samples,
      totalLength: this.track.totalLength,
      trackWidth: this.track.trackWidth,
      sectorSplits: circuit.sectorSplits,
      downforceLevelMult: dfMap[circuit.downforceLevel],
      dragLevelMult: dragMap[circuit.downforceLevel],
      queryTrack: this.track.queryTrack,
      totalLaps: config.laps,
      altitudeDensityMult: circuit.id === 'mexico' ? 0.79 : 1.0,
    };

    // Assemble full 22-car 2026 grid (11 teams including Audi & Cadillac!)
    const all = getAllDrivers();
    const playerEntry = findDriverEntry(config.driverId);
    const others = all
      .filter((e) => e.driver.id !== playerEntry.driver.id)
      .sort((a, b) => b.driver.pace * b.team.performance.powerMult - a.driver.pace * a.team.performance.powerMult);

    const gridIdx = Math.max(0, Math.min(all.length - 1, config.gridPos - 1));
    const ordered: GridEntry[] = [...others.slice(0, gridIdx), playerEntry, ...others.slice(gridIdx)];

    const nSamples = this.track.samples.length;
    const sampleStep = this.track.totalLength / nSamples;

    ordered.forEach((entry, slot) => {
      const isPlayer = entry.driver.id === playerEntry.driver.id;
      const distBack = 14 + slot * 7.5;
      const sIdx = (nSamples - (Math.round(distBack / sampleStep) % nSamples)) % nSamples;
      const sp = this.track!.samples[sIdx];
      const latOffset = slot % 2 === 0 ? -this.track!.trackWidth * 0.2 : this.track!.trackWidth * 0.2;

      const aiComp: TireCompound = slot < 8 ? 'soft' : slot < 15 ? 'medium' : 'hard';
      const compound = isPlayer ? config.compound : aiComp;
      const rig = buildF1Car(entry.team, entry.driver, compound, isPlayer || slot < 12);
      const state = createInitialCarState(sp, sIdx, latOffset, compound);
      const aiProfile = createAIProfile(
        this.track!.samples,
        this.track!.trackWidth,
        this.trackCtx!.downforceLevelMult,
        slot
      );

      rig.root.position.set(state.x, state.y, state.z);
      rig.root.rotation.set(0, state.yaw, 0);
      this.renderer.scene.add(rig.root);

      this.racers.push({ entry, rig, state, aiProfile, isPlayer });
    });

    // Reset start lights & begin REAL FIA Formation Lap!
    this.startSeqTimer = 0;
    this.startLightsLit = 0;
    this.lightsOutAt = 5.4 + Math.random() * 1.1;
    this.goBannerTimer = 0;
    this.recoveryBannerTimer = 0;
    this.fiaPenaltyNoticeTimer = 0;
    this.lastSeenStrikes = 0;
    this.lastSeenPenalties = 0;
    this.playerErsMode = 'balanced';
    this.lastDrsState = false;
    this.steerSmooth = 0;

    this.menu.show(false);
    this.hud.hideFinish();
    this.hud.setPaused(false);
    this.hud.setCameraLabel(this.camMode);
    this.hud.setStartLights(0, false);
    this.hud.setFormationMode(true);
    this.hud.showAlert('FORMATION LAP — WEAVE TO WARM TIRES (ENTER TO SKIP)', 'info');
    this.hud.show(true);
    this.appState = 'formation';
  }

  private snapToStartingGrid(): void {
    if (this.appState !== 'formation' || !this.track || !this.trackCtx) return;
    const nSamples = this.track.samples.length;
    const sampleStep = this.track.totalLength / nSamples;

    this.racers.forEach((r, slot) => {
      const distBack = 14 + slot * 7.5;
      const sIdx = (nSamples - (Math.round(distBack / sampleStep) % nSamples)) % nSamples;
      const sp = this.track!.samples[sIdx];
      const latOffset = slot % 2 === 0 ? -this.track!.trackWidth * 0.2 : this.track!.trackWidth * 0.2;
      const warmTemp: [number, number, number, number] = [94, 94, 96, 96];

      const st = r.state;
      st.x = sp.x + sp.nx * latOffset;
      st.y = sp.y;
      st.z = sp.z + sp.nz * latOffset;
      st.yaw = Math.atan2(sp.tx, sp.tz);
      st.pitch = 0;
      st.roll = 0;
      st.vx = 0;
      st.vz = 0;
      st.angularVel = 0;
      st.forwardSpeed = 0;
      st.lateralSpeed = 0;
      st.speedKmh = 0;
      st.gear = 1;
      st.rpm = 6500;
      st.ersBattery = 1.0;
      st.tireTemp = warmTemp;
      st.trackIndex = sIdx;
      st.trackT = sp.t;
      st.lateralOffset = latOffset;
      st.crossedStartLine = false;
      st.passedS1 = false;
      st.passedS2 = false;
      st.passedLateSector = false;
      st.lap = 1;
      st.totalProgress = sp.t > 0.5 ? sp.t - 1.0 : -0.005;
      st.lapTime = 0;
      st.lapInvalid = false;
      st.sector = 0;
      st.sectorStart = 0;
      st.lastSafeX = st.x;
      st.lastSafeY = st.y;
      st.lastSafeZ = st.z;
      st.lastSafeYaw = st.yaw;
      st.lastSafeTrackIndex = sIdx;
      this.syncCarVisuals(r, 0.016);
    });

    this.startSeqTimer = 0;
    this.startLightsLit = 0;
    this.lightsOutAt = 5.4 + Math.random() * 1.1;
    this.steerSmooth = 0;
    this.hud.setFormationMode(false);
    this.hud.setStartLights(0, true);
    this.hud.showAlert('GRID SET — WATCH THE 5 RED LIGHTS', 'info');
    this.appState = 'starting';
  }

  private recoverPlayerToTrack(): void {
    if (this.appState !== 'racing' && this.appState !== 'formation') return;
    const player = this.racers.find((r) => r.isPlayer);
    if (!player) return;
    const st = player.state;
    st.x = st.lastSafeX;
    st.y = st.lastSafeY;
    st.z = st.lastSafeZ;
    st.yaw = st.lastSafeYaw;
    st.pitch = 0;
    st.roll = 0;
    st.vx = 0;
    st.vz = 0;
    st.angularVel = 0;
    st.forwardSpeed = 0;
    st.lateralSpeed = 0;
    st.speedKmh = 0;
    st.gear = 1;
    st.trackIndex = st.lastSafeTrackIndex;
    st.offTrack = false;
    st.surface = 'asphalt';
    st.recoveryGhostTimer = 1.6;
    this.steerSmooth = 0;
    this.recoveryBannerTimer = 1.8;
    this.hud.showAlert('RECOVERED TO TRACK (R)', 'info');
  }

  private returnToMenu(): void {
    this.clearRace();
    this.audio.silence();
    this.hud.show(false);
    this.hud.hideFinish();
    this.hud.setPaused(false);
    this.hud.setStartLights(0, false);
    this.menu.show(true);
    this.renderer.setShowroomMode(true);
    this.updateShowroomCar(
      this.menu.getSelectedTeam().id,
      this.menu.getSelectedDriver().id,
      this.menu.config.compound
    );
    this.appState = 'menu';
  }

  private togglePause(): void {
    if (this.appState === 'racing') {
      this.appState = 'paused';
      this.hud.setPaused(true);
      this.audio.silence();
    } else if (this.appState === 'paused') {
      this.appState = 'racing';
      this.hud.setPaused(false);
      this.lastFrameTime = performance.now();
    }
  }

  private toggleMute(): void {
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.hud.setMutedLabel(next);
  }

  private cycleCamera(): void {
    const idx = (this.camOrder.indexOf(this.camMode) + 1) % this.camOrder.length;
    this.camMode = this.camOrder[idx];
    this.hud.setCameraLabel(this.camMode);
  }

  private bindInput(): void {
    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);

      if (e.code === 'KeyC') this.cycleCamera();
      if (e.code === 'KeyM') this.toggleMute();
      if (e.code === 'KeyR') this.recoverPlayerToTrack();
      if (e.code === 'Enter' && this.appState === 'formation') this.snapToStartingGrid();
      if (e.code === 'Escape' || e.code === 'KeyP') this.togglePause();
      if (e.code === 'KeyE') this.pendingDrsToggle = true;
      if (e.code === 'KeyQ') this.pendingShiftUp = true;
      if (e.code === 'KeyZ') this.pendingShiftDown = true;
      if (e.code === 'Digit1') this.playerErsMode = 'harvest';
      if (e.code === 'Digit2') this.playerErsMode = 'balanced';
      if (e.code === 'Digit3') this.playerErsMode = 'hotlap';
      if (e.code === 'Digit4') this.playerErsMode = 'overtake';
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  private getPlayerInput(dt: number): CarInput {
    const throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    const brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.keys.has('Space') ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;

    // Smooth keyboard steering (remember: right = -yaw rotation in right-handed Y-up where forward is +Z)
    const rawSteer = left - right;
    const steerSpeed = rawSteer === 0 ? 11 : 6.2;
    this.steerSmooth += (rawSteer - this.steerSmooth) * Math.min(1, dt * steerSpeed);

    const input: CarInput = {
      throttle,
      brake,
      steer: this.steerSmooth,
      shiftUp: this.pendingShiftUp,
      shiftDown: this.pendingShiftDown,
      drsToggle: this.pendingDrsToggle,
      ersMode: this.playerErsMode,
      ersHold: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyF'),
    };
    this.pendingShiftUp = false;
    this.pendingShiftDown = false;
    this.pendingDrsToggle = false;
    return input;
  }

  private syncCarVisuals(racer: Racer, dt: number): void {
    const { rig, state } = racer;
    rig.root.position.set(state.x, state.y, state.z);
    rig.root.rotation.set(0, state.yaw, 0);
    rig.bodyGroup.rotation.set(state.pitch, 0, state.roll);

    // Front wheel steering (FL & FR)
    rig.frontWheelPivots[0].rotation.y = state.steerAngle;
    rig.frontWheelPivots[1].rotation.y = state.steerAngle;

    // Wheel spin
    for (let i = 0; i < 4; i++) {
      rig.wheelMeshes[i].rotation.x = state.wheelSpinAngle;
      // Glowing carbon brake discs under heavy braking (> 500°C)!
      const heat = Math.max(0, (state.brakeTemp[i] - 480) / 480);
      rig.brakeDiscs[i].emissiveIntensity = Math.min(3.5, heat * 3.2);
    }

    // 2026 Dual Active Aero: BOTH rear & front wing flaps shift between Z-Mode & X-Mode!
    const targetRearFlap = state.aeroMode === 'X' ? -0.58 : 0;
    const targetFrontFlap = state.aeroMode === 'X' ? -0.34 : 0;
    rig.drsFlap.rotation.x += (targetRearFlap - rig.drsFlap.rotation.x) * Math.min(1, dt * 18);
    rig.activeFrontFlap.rotation.x += (targetFrontFlap - rig.activeFrontFlap.rotation.x) * Math.min(1, dt * 18);

    // ERS Harvesting rear blinking LED + 2026 rear endplate safety lights
    const blink = Math.sin(this.elapsed * 22) > 0;
    rig.rearLightMat.emissiveIntensity = state.ersRegen && blink ? 3.8 : 0.7;
    const epGlow = state.aeroMode === 'X' ? 0.55 : state.brakeOut > 0.3 ? 3.2 : 1.4;
    for (const em of rig.endplateLightMats) em.emissiveIntensity = epGlow;

    // Tire smoke under heavy lockup / wheelspin
    if (state.tireSlip > 0.55 && state.speedKmh > 35 && Math.random() < (racer.isPlayer ? 0.55 : 0.14)) {
      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      this.renderer.emitSmoke(
        state.x - sinY * 1.4,
        state.y,
        state.z - cosY * 1.4,
        state.vx,
        state.vz,
        racer.isPlayer ? 2 : 1
      );
    }

    // Steering wheel shift LEDs (for Cockpit Halo cam!)
    if (racer.isPlayer) {
      const rpmFrac = Math.max(0, (state.rpm - 8800) / (PHYSICS_CONSTANTS.MAX_RPM - 8800));
      const lit = Math.round(rpmFrac * 10);
      rig.steeringShiftLeds.forEach((m, i) => {
        const base = i < 4 ? 0x00ff55 : i < 7 ? 0xff2a2a : 0x2a8cff;
        m.color.setHex(base);
        if (i >= lit) m.color.multiplyScalar(0.14);
      });
    }

    // Titanium underfloor sparks
    if (state.sparkIntensity > 0.25 && state.speedKmh > 120) {
      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      this.renderer.emitSparks(
        state.x - sinY * 1.4,
        state.y + 0.08,
        state.z - cosY * 1.4,
        state.vx,
        0,
        state.vz,
        racer.isPlayer ? 4 : 1
      );
    }
  }

  /**
   * Solid 3-sphere capsule collision system matching real 2026 F1 dimensions (5.0m × 1.92m).
   * Zero passing through cars — includes positional separation, bounce impulse,
   * rotational yaw spin deflection on rear-wheel/front-wing clips, sparks & FIA collision strikes!
   */
  private resolveCarCollisions(): void {
    const sphereOffsets = [-1.62, 0, 1.62]; // Rear axle, Cockpit, Front wing/nose
    const radius = 0.96;                    // 1.92m exact real 2026 car width!
    const minDist = radius * 2;
    const minDistSq = minDist * minDist;

    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < this.racers.length; i++) {
        const ra = this.racers[i];
        const a = ra.state;
        if (a.recoveryGhostTimer > 0) continue;
        const sinA = Math.sin(a.yaw);
        const cosA = Math.cos(a.yaw);

        for (let j = i + 1; j < this.racers.length; j++) {
          const rb = this.racers[j];
          const b = rb.state;
          if (b.recoveryGhostTimer > 0) continue;

          // Broadphase fast reject (cars farther than 5.6m cannot touch)
          const bdx = b.x - a.x;
          const bdz = b.z - a.z;
          if (bdx * bdx + bdz * bdz > 31.5) continue;

          const sinB = Math.sin(b.yaw);
          const cosB = Math.cos(b.yaw);

          for (const offA of sphereOffsets) {
            const ax = a.x + sinA * offA;
            const az = a.z + cosA * offA;
            for (const offB of sphereOffsets) {
              const bx = b.x + sinB * offB;
              const bz = b.z + cosB * offB;
              const dx = bx - ax;
              const dz = bz - az;
              const dSq = dx * dx + dz * dz;

              if (dSq > 0.0001 && dSq < minDistSq) {
                const d = Math.sqrt(dSq);
                const nx = dx / d;
                const nz = dz / d;
                const overlap = minDist - d;

                // Firm positional separation — cars CANNOT pass through each other!
                a.x -= nx * overlap * 0.52;
                a.z -= nz * overlap * 0.52;
                b.x += nx * overlap * 0.52;
                b.z += nz * overlap * 0.52;

                // Momentum exchange along collision normal
                const rvx = b.vx - a.vx;
                const rvz = b.vz - a.vz;
                const velN = rvx * nx + rvz * nz;
                if (velN < 0) {
                  const restitution = 0.28;
                  const imp = -(1 + restitution) * velN * 0.5;
                  a.vx -= nx * imp;
                  a.vz -= nz * imp;
                  b.vx += nx * imp;
                  b.vz += nz * imp;

                  // Subtle friction & yaw deflection on sidepod/wing clips
                  const torqueA = (offA * (cosA * -nx + sinA * nz)) * imp * 0.045;
                  const torqueB = (offB * (cosB * nx - sinB * nz)) * imp * 0.045;
                  a.angularVel = Math.max(-2.6, Math.min(2.6, a.angularVel + torqueA));
                  b.angularVel = Math.max(-2.6, Math.min(2.6, b.angularVel + torqueB));

                  const impact = Math.min(1, Math.abs(velN) / 14);
                  if (iter === 0 && impact > 0.16) {
                    a.lastImpact = Math.max(a.lastImpact, impact);
                    b.lastImpact = Math.max(b.lastImpact, impact);
                    a.sparkIntensity = 1;
                    b.sparkIntensity = 1;

                    // FIA Stewards: track repeated hard collisions by player
                    if (
                      this.appState === 'racing' &&
                      impact > 0.42 &&
                      (ra.isPlayer || rb.isPlayer) &&
                      performance.now() - this.lastImpactAlert > 1200
                    ) {
                      const pSt = ra.isPlayer ? a : b;
                      pSt.collisionStrikes += 1;
                      if (pSt.collisionStrikes >= 3 && pSt.collisionStrikes % 2 === 1) {
                        pSt.penaltySeconds += 5;
                        this.fiaPenaltyNoticeText = 'FIA STEWARDS: +5s PENALTY (CAUSING A COLLISION)';
                        this.fiaPenaltyNoticeTimer = 3.2;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.elapsed += dt;

    if (this.appState === 'menu') {
      if (this.showroomCar) {
        this.showroomCar.root.rotation.y += dt * 0.25;
      }
      this.renderer.updateShowroomCamera(this.elapsed);
      this.renderer.render();
      return;
    }

    if (this.appState === 'paused') {
      this.renderer.render();
      return;
    }

    const player = this.racers.find((r) => r.isPlayer)!;
    const track = this.track!;
    const trackCtx = this.trackCtx!;

    // 5-Red-Light Start Sequence
    if (this.appState === 'starting') {
      this.startSeqTimer += dt;
      const targetLights = Math.min(5, Math.floor(this.startSeqTimer / 0.92));
      if (targetLights > this.startLightsLit) {
        this.startLightsLit = targetLights;
        this.audio.triggerStartBeep(false);
        this.hud.setStartLights(this.startLightsLit, true);
        track.startLights.forEach((m, i) => {
          m.emissiveIntensity = i < this.startLightsLit ? 4.5 : 0;
        });
      }
      if (this.startSeqTimer >= this.lightsOutAt) {
        this.audio.triggerStartBeep(true);
        this.hud.setStartLights(0, false);
        track.startLights.forEach((m) => (m.emissiveIntensity = 0));
        this.appState = 'racing';
        this.goBannerTimer = 1.4;
        this.hud.showAlert('LIGHTS OUT AND AWAY WE GO!', 'good');
      }
    }

    const isFormation = this.appState === 'formation';
    const racingActive = isFormation || this.appState === 'racing' || this.appState === 'finished';

    // Build compact car summary for slipstream & AI overtaking
    const summaries: OtherCarSummary[] = this.racers.map((r) => ({
      x: r.state.x,
      z: r.state.z,
      trackIndex: r.state.trackIndex,
      lateralOffset: r.state.lateralOffset,
      speed: r.state.forwardSpeed,
      totalProgress: r.state.totalProgress,
    }));

    const playerInput = this.getPlayerInput(dt);

    // Step physics for all 22 F1 cars
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      // Check slipstream tow behind any car within 28m directly ahead
      let tow = 0;
      if (racingActive && !isFormation && r.state.forwardSpeed > 45) {
        for (let j = 0; j < this.racers.length; j++) {
          if (i === j) continue;
          const o = this.racers[j].state;
          const dx = o.x - r.state.x;
          const dz = o.z - r.state.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 3 && dist < 32) {
            const forwardDot = (dx * Math.sin(r.state.yaw) + dz * Math.cos(r.state.yaw)) / dist;
            if (forwardDot > 0.94) {
              tow = Math.max(tow, 1 - dist / 32);
            }
          }
        }
      }
      r.state.slipstream = tow;

      const aiDiff = isFormation ? 0.50 : this.activeConfig!.difficulty;
      const input: CarInput = r.isPlayer
        ? playerInput
        : computeAIInput(
            r.state,
            r.entry.driver,
            r.entry.team,
            r.aiProfile,
            track.samples,
            track.trackWidth,
            aiDiff,
            summaries,
            i,
            dt
          );

      // Gentle weaving for AI cars on formation lap to warm Pirelli slicks!
      if (isFormation && !r.isPlayer && r.state.trackT > 0.08 && r.state.trackT < 0.85) {
        input.steer = Math.max(-0.55, Math.min(0.55, input.steer + Math.sin(this.elapsed * 3.2 + i * 1.1) * 0.22));
      }

      stepCarPhysics(
        r.state,
        input,
        r.entry.team,
        r.isPlayer ? this.activeConfig!.assists : { abs: true, tractionControl: true, autoGearbox: true, racingLine: false },
        trackCtx,
        dt,
        r.isPlayer,
        racingActive,
        isFormation
      );
      this.syncCarVisuals(r, dt);
    }

    if (racingActive) {
      this.resolveCarCollisions();
    }

    // Complete Formation Lap automatically when player returns to final straight!
    if (isFormation && player.state.passedS1 && player.state.passedS2 && player.state.trackT >= 0.94) {
      this.snapToStartingGrid();
    }

    // Audio & feedback alerts for player
    if (player.state.drsActive !== this.lastDrsState) {
      this.audio.triggerDrsBeep(player.state.drsActive);
      this.lastDrsState = player.state.drsActive;
    }

    if (player.state.lastImpact > 0.3 && now - this.lastImpactAlert > 400) {
      this.lastImpactAlert = now;
      this.audio.triggerImpact(player.state.lastImpact);
    }

    this.audio.update({
      rpm: player.state.rpm,
      maxRpm: PHYSICS_CONSTANTS.MAX_RPM,
      gear: player.state.gear,
      throttle: player.state.throttleOut,
      brake: player.state.brakeOut,
      speedKmh: player.state.speedKmh,
      ersDeploy: player.state.ersDeploying,
      ersRegen: player.state.ersRegen,
      tireSlip: player.state.tireSlip,
      onKerb: player.state.onKerb,
      offTrack: player.state.offTrack,
      active: true,
      dt,
      cameraMode: this.camMode,
    });

    // Track FIA Strike / Penalty notifications
    if (player.state.penaltySeconds > this.lastSeenPenalties) {
      this.lastSeenPenalties = player.state.penaltySeconds;
      this.fiaPenaltyNoticeText = `FIA PENALTY: +5s TIME PENALTY (TOTAL +${player.state.penaltySeconds}s)`;
      this.fiaPenaltyNoticeTimer = 3.2;
    } else if (player.state.trackLimitStrikes > this.lastSeenStrikes) {
      this.lastSeenStrikes = player.state.trackLimitStrikes;
      if (player.state.trackLimitStrikes === 3) {
        this.fiaPenaltyNoticeText = 'BLACK & WHITE FLAG — FINAL TRACK LIMITS WARNING (3/3)';
      } else if (player.state.trackLimitStrikes < 3) {
        this.fiaPenaltyNoticeText = `TRACK LIMITS VIOLATION (${player.state.trackLimitStrikes}/3)`;
      }
      this.fiaPenaltyNoticeTimer = 2.6;
    }

    // Check FIA Blue Flag (faster lapping car behind) & Yellow Flag (stopped car ahead)
    let blueFlag = false;
    let yellowFlag = false;
    if (this.appState === 'racing') {
      for (const r of this.racers) {
        if (r.isPlayer) continue;
        const dx = r.state.x - player.state.x;
        const dz = r.state.z - player.state.z;
        const dist = Math.hypot(dx, dz);
        if (r.state.totalProgress - player.state.totalProgress > 0.78 && dist < 55) {
          blueFlag = true;
        }
        if (dist > 6 && dist < 75 && r.state.speedKmh < 42 && r.state.lapTime > 6) {
          yellowFlag = true;
        }
      }
    }

    // Dynamic contextual FIA Race Control HUD alert
    if (this.recoveryBannerTimer > 0) {
      this.recoveryBannerTimer -= dt;
    } else if (this.fiaPenaltyNoticeTimer > 0) {
      this.fiaPenaltyNoticeTimer -= dt;
      this.hud.showAlert(this.fiaPenaltyNoticeText, 'warn');
    } else if (this.goBannerTimer > 0) {
      this.goBannerTimer -= dt;
      if (this.goBannerTimer <= 0) this.hud.showAlert(null);
    } else if (isFormation) {
      this.hud.showAlert('FORMATION LAP — WEAVE TO WARM TIRES (ENTER TO SKIP)', 'info');
    } else if (this.appState === 'racing') {
      if (yellowFlag) {
        this.hud.showAlert('YELLOW FLAG — CAUTION / NO OVERTAKING', 'info');
      } else if (blueFlag) {
        this.hud.showAlert('BLUE FLAG — LET FASTER CAR PASS', 'info');
      } else if (player.state.offTrack) {
        this.hud.showAlert('OFF TRACK — PRESS R TO RECOVER', 'warn');
      } else if (player.state.aeroMode === 'X') {
        this.hud.showAlert('X-MODE ACTIVE — LOW DRAG WINGS OPEN', 'good');
      } else if (player.state.drsAvailable) {
        this.hud.showAlert('X-MODE READY — PRESS E', 'info');
      } else if (player.state.slipstream > 0.35) {
        this.hud.showAlert('SLIPSTREAM TOW', 'good');
      } else {
        this.hud.showAlert(null);
      }
    }

    // Check race finish (apply FIA time penalties to classification!)
    if (player.state.finished && this.appState === 'racing') {
      this.appState = 'finished';
      const sorted: HudCarItem[] = this.racers
        .map((r) => ({ entry: r.entry, state: r.state, isPlayer: r.isPlayer }))
        .sort((a, b) => {
          const penA = a.state.penaltySeconds * 0.015;
          const penB = b.state.penaltySeconds * 0.015;
          return (b.state.totalProgress - penB) - (a.state.totalProgress - penA);
        });
      const pos = sorted.findIndex((c) => c.isPlayer) + 1;
      this.hud.showFinish(getCircuitById(this.activeConfig!.circuitId), sorted, pos);
    }

    // Update particles & camera
    this.renderer.updateSparks(dt);
    const shake =
      player.state.lastImpact * 1.4 +
      (player.state.onKerb ? Math.min(0.45, player.state.speedKmh / 480) : 0) +
      (player.state.offTrack ? 0.55 : 0);

    this.renderer.updateRaceCamera(
      this.camMode,
      player.state.x,
      player.state.y,
      player.state.z,
      player.state.yaw,
      player.state.pitch,
      player.state.speedKmh,
      shake,
      dt
    );

    const hudItems: HudCarItem[] = this.racers.map((r) => ({
      entry: r.entry,
      state: r.state,
      isPlayer: r.isPlayer,
    }));
    this.hud.update(hudItems, player.state, this.activeConfig!.laps, track.samples, track.minimapBounds, now);

    this.renderer.render();
  };
}

// Boot the simulator!
new ApexGpApp();
