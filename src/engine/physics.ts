import { TeamData } from '../data/teams';

export type TireCompound = 'soft' | 'medium' | 'hard';
export type ErsMode = 'harvest' | 'balanced' | 'hotlap' | 'overtake';
export type AeroMode = 'Z' | 'X'; // Real 2026 F1 Active Aero: Z = High Downforce, X = Low Drag

export interface AssistsConfig {
  abs: boolean;
  tractionControl: boolean;
  autoGearbox: boolean;
  racingLine: boolean;
}

export interface CarInput {
  throttle: number; // 0..1
  brake: number;    // 0..1
  steer: number;    // -1 (right) .. +1 (left) in Y-up right-handed (+Z fwd)
  shiftUp: boolean;
  shiftDown: boolean;
  drsToggle: boolean; // toggles 2026 Active Aero X-Mode / Z-Mode
  ersMode?: ErsMode;
  ersHold?: boolean;  // 2026 Manual Override / Overtake boost
}

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  nx: number;
  nz: number;
  bank: number;
  curvature: number;
  s: number;
  t: number;
  inDrsZone: boolean;
}

export interface TrackQueryResult {
  sample: TrackSample;
  index: number;
  lateralOffset: number;
  elevationDiff: number;
  surface: 'asphalt' | 'kerb' | 'runoff' | 'offtrack';
}

export interface CarPhysicsState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;

  vx: number;
  vz: number;
  angularVel: number;

  forwardSpeed: number;
  lateralSpeed: number;
  speedKmh: number;
  longG: number;
  latG: number;

  // 2026 Powertrain (1.6L V6 + 350 kW MGU-K)
  rpm: number;
  gear: number; // -1=R, 0=N, 1..8
  shiftTimer: number;
  throttleOut: number;
  brakeOut: number;
  steerAngle: number;

  // 2026 ERS & Active Aero (X-Mode / Z-Mode)
  ersBattery: number; // 0..1
  ersMode: ErsMode;
  ersDeploying: boolean;
  ersRegen: boolean;
  drsAvailable: boolean; // Active Aero X-Mode zone available
  drsActive: boolean;    // true when X-Mode (low drag) engaged
  aeroMode: AeroMode;

  // Tires (FL, FR, RL, RR)
  compound: TireCompound;
  tireTemp: [number, number, number, number];
  tireWear: [number, number, number, number];
  tireSlip: number;
  brakeTemp: [number, number, number, number];
  wheelSpinAngle: number;

  // Track surface tracking
  trackIndex: number;
  trackT: number;
  lateralOffset: number;
  surface: 'asphalt' | 'kerb' | 'runoff' | 'offtrack';
  onKerb: boolean;
  offTrack: boolean;
  lastImpact: number;
  sparkIntensity: number;
  slipstream: number;

  // Bulletproof sequential checkpoint lap tracking (fixes premature finish bug!)
  crossedStartLine: boolean;
  passedS1: boolean;
  passedS2: boolean;
  passedLateSector: boolean;
  lap: number;
  totalProgress: number;
  lapTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  sector: number;
  sectorStart: number;
  sectorTimes: [number | null, number | null, number | null];
  bestSectorTimes: [number | null, number | null, number | null];
  lapInvalid: boolean;
  finished: boolean;
  finishTime: number | null;

  // FIA Rules & Penalties
  trackLimitStrikes: number;
  collisionStrikes: number;
  penaltySeconds: number;
  wasOffTrack: boolean;
  lastSafeX: number;
  lastSafeY: number;
  lastSafeZ: number;
  lastSafeYaw: number;
  lastSafeTrackIndex: number;
  recoveryGhostTimer: number;
}

export const COMPOUND_PARAMS: Record<
  TireCompound,
  {
    grip: number;
    peakTemp: number;
    wearRate: number;
    color: string;
    label: string;
    short: string;
  }
> = {
  soft: {
    grip: 1.19,
    peakTemp: 100,
    wearRate: 0.0078,
    color: '#FF2A2A',
    label: 'C5 SOFT',
    short: 'S',
  },
  medium: {
    grip: 1.11,
    peakTemp: 95,
    wearRate: 0.0044,
    color: '#FFD600',
    label: 'C3 MEDIUM',
    short: 'M',
  },
  hard: {
    grip: 1.04,
    peakTemp: 90,
    wearRate: 0.0025,
    color: '#F2F4F8',
    label: 'C1 HARD',
    short: 'H',
  },
};

// Authentic 2026 FIA Formula 1 Technical Regulations constants
const MASS_KG = 770;              // 2026 minimum weight: 770 kg (30 kg lighter than 2025!)
const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const WHEELBASE = 3.40;           // 2026 max wheelbase: 3400 mm (200 mm shorter!)
const FRONT_AREA = 1.38;          // narrower 1900 mm car body + smaller floor
const CG_HEIGHT = 0.28;
const MAX_RPM = 12800;
const IDLE_RPM = 4200;
const WHEEL_RADIUS = 0.355;       // slightly narrower 2026 18-inch Pirelli tires
const FINAL_DRIVE = 4.65;
// Real F1 8-speed seamless gearbox: G1~113, G2~147, G3~184, G4~222, G5~260, G6~297, G7~334, G8~373 km/h
const GEAR_RATIOS = [0, 3.10, 2.38, 1.90, 1.58, 1.35, 1.18, 1.05, 0.94];
const REVERSE_RATIO = -2.85;

function pacejka(slip: number, peakMu: number, stiffness = 9.2): number {
  const s = Math.max(-2.5, Math.min(2.5, slip));
  const B = stiffness;
  const C = 1.42;
  const E = -0.35;
  const bs = B * s;
  return peakMu * Math.sin(C * Math.atan(bs - E * (bs - Math.atan(bs))));
}

// 2026 1.6L V6 Sustainable-Fuel ICE torque curve (~400 kW / 540 hp ICE alone + 350 kW MGU-K!)
function getIceTorque(rpm: number): number {
  const n = Math.max(0, Math.min(1, (rpm - 3500) / (MAX_RPM - 3500)));
  if (rpm < 4000) return 290;
  const curve = 340 + 135 * Math.sin(Math.min(1, n * 1.15) * Math.PI * 0.62);
  const redlineCut = rpm > 12350 ? Math.max(0.2, 1 - (rpm - 12350) / 550) : 1;
  return curve * redlineCut;
}

export function createInitialCarState(
  sample: TrackSample,
  trackIndex: number,
  lateralOffset: number,
  compound: TireCompound
): CarPhysicsState {
  const x = sample.x + sample.nx * lateralOffset;
  const z = sample.z + sample.nz * lateralOffset;
  const yaw = Math.atan2(sample.tx, sample.tz);

  // If starting behind S/F line (t near 1.0), keep progress strictly negative until first forward crossing
  const initialProg = sample.t > 0.5 ? sample.t - 1.0 : -0.005;

  return {
    x,
    y: sample.y,
    z,
    yaw,
    pitch: 0,
    roll: 0,
    vx: 0,
    vz: 0,
    angularVel: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    speedKmh: 0,
    longG: 0,
    latG: 0,
    rpm: 6200,
    gear: 1,
    shiftTimer: 0,
    throttleOut: 0,
    brakeOut: 0,
    steerAngle: 0,
    ersBattery: 1.0,
    ersMode: 'balanced',
    ersDeploying: false,
    ersRegen: false,
    drsAvailable: false,
    drsActive: false,
    aeroMode: 'Z',
    compound,
    tireTemp: [86, 86, 88, 88],
    tireWear: [0, 0, 0, 0],
    tireSlip: 0,
    brakeTemp: [180, 180, 180, 180],
    wheelSpinAngle: 0,
    trackIndex,
    trackT: sample.t,
    lateralOffset,
    surface: 'asphalt',
    onKerb: false,
    offTrack: false,
    lastImpact: 0,
    sparkIntensity: 0,
    slipstream: 0,
    crossedStartLine: false,
    passedS1: false,
    passedS2: false,
    passedLateSector: false,
    lap: 1,
    totalProgress: initialProg,
    lapTime: 0,
    lastLapTime: null,
    bestLapTime: null,
    sector: 0,
    sectorStart: 0,
    sectorTimes: [null, null, null],
    bestSectorTimes: [null, null, null],
    lapInvalid: false,
    finished: false,
    finishTime: null,
    trackLimitStrikes: 0,
    collisionStrikes: 0,
    penaltySeconds: 0,
    wasOffTrack: false,
    lastSafeX: x,
    lastSafeY: sample.y,
    lastSafeZ: z,
    lastSafeYaw: yaw,
    lastSafeTrackIndex: trackIndex,
    recoveryGhostTimer: 0,
  };
}

export const PHYSICS_CONSTANTS = {
  MAX_RPM,
  IDLE_RPM,
  MASS_KG,
  WHEEL_RADIUS,
};

export interface StepTrackContext {
  samples: TrackSample[];
  totalLength: number;
  trackWidth: number;
  sectorSplits: [number, number];
  downforceLevelMult: number;
  dragLevelMult: number;
  queryTrack: (x: number, z: number, hintIndex: number) => TrackQueryResult;
  totalLaps: number;
  altitudeDensityMult: number;
}

export function stepCarPhysics(
  state: CarPhysicsState,
  input: CarInput,
  team: TeamData,
  assists: AssistsConfig,
  track: StepTrackContext,
  dt: number,
  isPlayer: boolean,
  racingActive: boolean,
  isFormationLap = false
): void {
  state.lastImpact = Math.max(0, state.lastImpact - dt * 3.5);
  state.sparkIntensity = Math.max(0, state.sparkIntensity - dt * 4.5);
  state.recoveryGhostTimer = Math.max(0, state.recoveryGhostTimer - dt);

  if (!racingActive) {
    state.throttleOut = input.throttle;
    state.brakeOut = 1;
    const targetRpm = IDLE_RPM + input.throttle * 7600;
    state.rpm += (targetRpm - state.rpm) * Math.min(1, dt * 10);
    state.forwardSpeed = 0;
    state.lateralSpeed = 0;
    state.speedKmh = 0;
    state.vx = 0;
    state.vz = 0;
    return;
  }

  const subSteps = 4;
  const subDt = dt / subSteps;

  if (input.ersMode) {
    state.ersMode = input.ersMode;
  }

  if (state.shiftTimer > 0) {
    state.shiftTimer = Math.max(0, state.shiftTimer - dt);
  }

  if (!assists.autoGearbox) {
    if (input.shiftUp && state.gear < 8 && state.shiftTimer <= 0) {
      state.gear += 1;
      state.shiftTimer = 0.04;
    } else if (input.shiftDown && state.gear > -1 && state.shiftTimer <= 0) {
      if (state.gear > 1 || (state.gear === 1 && state.forwardSpeed < 4)) {
        state.gear = state.gear === 1 ? -1 : state.gear - 1;
        state.shiftTimer = 0.042;
      } else if (state.gear === -1 && input.shiftUp) {
        state.gear = 1;
      }
    }
  }

  let tq = track.queryTrack(state.x, state.z, state.trackIndex);
  state.trackIndex = tq.index;
  const prevT = state.trackT;
  state.trackT = tq.sample.t;
  state.lateralOffset = tq.lateralOffset;
  state.surface = tq.surface;
  state.onKerb = tq.surface === 'kerb';
  state.offTrack = tq.surface === 'offtrack';

  // 2026 Active Aerodynamics: X-Mode (low drag) available on straights / active zones
  const straightEnough = Math.abs(tq.sample.curvature) < 0.0042 && Math.abs(input.steer) < 0.35;
  state.drsAvailable = (tq.sample.inDrsZone || straightEnough) && state.forwardSpeed > 34 && !state.offTrack;

  if (input.drsToggle && state.drsAvailable) {
    state.drsActive = !state.drsActive;
  }
  // Automatically snap back to Z-Mode (high downforce) on braking, lift, or sharp steering
  if (!state.drsAvailable || input.brake > 0.18 || input.throttle < 0.45) {
    state.drsActive = false;
  }
  if (!isPlayer && state.drsAvailable && input.throttle > 0.9 && input.brake < 0.08 && Math.abs(input.steer) < 0.28) {
    state.drsActive = true;
  }
  state.aeroMode = state.drsActive ? 'X' : 'Z';

  // 2026 Aero coefficients: Z-Mode high downforce, X-Mode slashes drag ~40% on both wings!
  const rho = AIR_DENSITY * track.altitudeDensityMult;
  const baseCl = 3.15 * track.downforceLevelMult * team.performance.downforceMult; // flatter floor, less extreme ground effect
  const baseCd = 0.94 * track.dragLevelMult * team.performance.dragMult;
  const cl = state.aeroMode === 'X' ? baseCl * 0.54 : baseCl;
  const cd = state.aeroMode === 'X' ? baseCd * 0.60 : baseCd;
  const slipstreamDragMult = 1 - state.slipstream * 0.18;

  const comp = COMPOUND_PARAMS[state.compound];
  const avgTemp = (state.tireTemp[0] + state.tireTemp[1] + state.tireTemp[2] + state.tireTemp[3]) * 0.25;
  const avgWear = (state.tireWear[0] + state.tireWear[1] + state.tireWear[2] + state.tireWear[3]) * 0.25;
  const tempDelta = Math.abs(avgTemp - comp.peakTemp);
  const tempFactor = Math.max(0.85, 1.0 - Math.max(0, tempDelta - 14) * 0.004);
  const wearFactor = Math.max(0.7, 1.0 - avgWear * 0.32);

  const surfaceGrip =
    state.surface === 'asphalt'
      ? 1.0
      : state.surface === 'kerb'
        ? 0.91
        : state.surface === 'runoff'
          ? 0.74
          : 0.46;

  const totalGripMult = comp.grip * team.performance.gripMult * tempFactor * wearFactor * surfaceGrip;

  // Agile 2026 steering response
  const speedRatio = Math.min(1, Math.abs(state.forwardSpeed) / 92);
  const maxSteerAngle = 0.58 - speedRatio * 0.43;
  const targetSteer = input.steer * maxSteerAngle;
  const steerResp = isPlayer ? 10.5 : 14.5;
  state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, dt * steerResp);

  let lastLongAccel = 0;
  let lastLatAccel = 0;

  for (let i = 0; i < subSteps; i++) {
    const sinY = Math.sin(state.yaw);
    const cosY = Math.cos(state.yaw);

    const vFwd = state.vx * sinY + state.vz * cosY;
    const vLat = state.vx * cosY - state.vz * sinY;
    const speed = Math.hypot(vFwd, vLat);

    const aeroQ = 0.5 * rho * speed * speed * FRONT_AREA;
    const downforce = aeroQ * cl;
    const dragForce = aeroQ * cd * slipstreamDragMult;

    const slopeForce = MASS_KG * GRAVITY * tq.sample.ty * -0.9;

    const totalNormalLoad = MASS_KG * GRAVITY + downforce;
    const longTransfer = (lastLongAccel * MASS_KG * CG_HEIGHT) / WHEELBASE;
    const frontLoad = Math.max(1200, totalNormalLoad * 0.465 - longTransfer);
    const rearLoad = Math.max(1200, totalNormalLoad * 0.535 + longTransfer);

    const ratio = state.gear === -1 ? REVERSE_RATIO : GEAR_RATIOS[Math.max(1, state.gear)];
    const wheelOmega = Math.abs(vFwd) / WHEEL_RADIUS;
    const engineRpmFromWheels = (wheelOmega * Math.abs(ratio) * FINAL_DRIVE * 60) / (2 * Math.PI);

    const effectiveThrottle = Math.max(0, Math.min(1, input.throttle));
    const effectiveBrake = Math.max(0, Math.min(1, input.brake));

    if (assists.autoGearbox && state.shiftTimer <= 0) {
      if (state.gear === -1 && effectiveThrottle > 0.2 && vFwd > -0.5) {
        state.gear = 1;
        state.shiftTimer = 0.038;
      } else if (state.gear >= 1 && state.gear < 8 && engineRpmFromWheels > 12150 && vFwd > 5) {
        state.gear += 1;
        state.shiftTimer = 0.04;
      } else if (state.gear > 1 && engineRpmFromWheels < 8250) {
        state.gear -= 1;
        state.shiftTimer = 0.04;
      } else if (state.gear === 1 && vFwd < 0.8 && effectiveBrake > 0.7 && effectiveThrottle < 0.1) {
        state.gear = -1;
        state.shiftTimer = 0.048;
      }
    }

    const gearRatioNow = state.gear === -1 ? REVERSE_RATIO : GEAR_RATIOS[Math.max(1, state.gear)];
    const clutchRpm = IDLE_RPM + effectiveThrottle * 5800;
    const targetRpm = Math.max(clutchRpm, engineRpmFromWheels);
    state.rpm += (Math.min(MAX_RPM + 150, targetRpm) - state.rpm) * Math.min(1, subDt * 24);

    // Formation lap speed limit (~165 km/h max so cars stay grouped and warm tires!)
    const formSpeedCap = isFormationLap && vFwd > 44 ? 0.15 : 1.0;

    // 2026 50/50 Hybrid: Massive 350 kW MGU-K electrical deployment & braking regen!
    const ersRequest =
      (input.ersHold || state.ersMode === 'overtake' || state.ersMode === 'hotlap') &&
      effectiveThrottle > 0.6 &&
      state.gear >= 2 &&
      state.ersBattery > 0.02;
    const balancedDeploy =
      state.ersMode === 'balanced' &&
      effectiveThrottle > 0.78 &&
      state.gear >= 3 &&
      state.ersBattery > 0.12;

    state.ersDeploying = ersRequest || balancedDeploy;
    state.ersRegen = (effectiveBrake > 0.12 || (effectiveThrottle < 0.1 && vFwd > 20)) && state.ersBattery < 1.0;

    if (state.ersDeploying) {
      const drain = input.ersHold || state.ersMode === 'overtake' ? 0.135 : state.ersMode === 'hotlap' ? 0.088 : 0.045;
      state.ersBattery = Math.max(0, state.ersBattery - drain * subDt);
    } else if (state.ersRegen) {
      const gain = state.ersMode === 'harvest' ? 0.18 : 0.125;
      state.ersBattery = Math.min(1, state.ersBattery + gain * (0.45 + effectiveBrake * 0.85) * subDt);
    }

    const iceTorque = getIceTorque(state.rpm) * team.performance.powerMult;
    // 2026 MGU-K legal max: 350 kW (470 hp!), tapering slightly above 335 km/h for Overtake Mode balance
    const speedTaper = input.ersHold || state.ersMode === 'overtake' ? 1.0 : Math.max(0.2, 1.0 - Math.max(0, vFwd - 82) / 22);
    const mguKPowerW = state.ersDeploying ? 350_000 * speedTaper : 0;
    const mguKForce = vFwd > 4 ? mguKPowerW / Math.max(24, vFwd) : 5200;
    const shiftCut = state.shiftTimer > 0 ? 0.18 : 1.0;

    let driveForce = 0;
    if (state.gear === -1) {
      driveForce = -effectiveThrottle * 4200;
    } else {
      driveForce =
        ((iceTorque * gearRatioNow * FINAL_DRIVE * 0.94) / WHEEL_RADIUS + mguKForce) *
        effectiveThrottle *
        shiftCut *
        formSpeedCap;
    }

    const maxBrakeForce = (12200 + downforce * 0.88) * (assists.abs ? 0.98 : 1.08);
    let brakeForce = effectiveBrake * maxBrakeForce;
    if (state.gear === -1 && vFwd < 0 && effectiveBrake > 0.1) {
      brakeForce = effectiveBrake * 5000;
    }

    const maxRearLong = rearLoad * totalGripMult * 1.85;
    const maxFrontLong = frontLoad * totalGripMult * 1.72;
    let rearSlipRatio = 0;

    if (driveForce > maxRearLong) {
      rearSlipRatio = (driveForce - maxRearLong) / maxRearLong;
      if (assists.tractionControl) {
        driveForce = maxRearLong * 0.97;
        rearSlipRatio *= 0.2;
      } else {
        driveForce = maxRearLong * (1.0 - Math.min(0.28, rearSlipRatio * 0.22));
      }
    }

    let brakeSlipRatio = 0;
    const totalMaxBrake = maxFrontLong + maxRearLong;
    if (brakeForce > totalMaxBrake) {
      brakeSlipRatio = (brakeForce - totalMaxBrake) / totalMaxBrake;
      if (assists.abs) {
        brakeForce = totalMaxBrake * 0.98;
        brakeSlipRatio *= 0.15;
      } else {
        brakeForce = totalMaxBrake * (1.0 - Math.min(0.3, brakeSlipRatio * 0.25));
      }
    }

    const rollingDrag =
      speed * (state.surface === 'offtrack' ? 28 : state.surface === 'runoff' ? 7 : 1.3) +
      (state.surface === 'offtrack' ? 2100 : 175);

    let netLongForce = driveForce + slopeForce - dragForce;
    if (vFwd > 0.2) {
      netLongForce -= brakeForce + rollingDrag;
    } else if (vFwd < -0.2) {
      netLongForce += brakeForce + rollingDrag;
    } else if (effectiveBrake > 0.1 && Math.abs(driveForce) < 500) {
      netLongForce = 0;
    }

    let latForce = 0;
    let yawTorque = 0;
    let peakLatSlip = 0;

    if (Math.abs(vFwd) > 1.2) {
      const aF = 1.62;
      const aR = 1.78;
      const safeV = Math.max(2.8, Math.abs(vFwd));
      const slipFront = state.steerAngle - Math.atan2(vLat + state.angularVel * aF, safeV);
      const slipRear = -Math.atan2(vLat - state.angularVel * aR, safeV);

      const longUsageF = Math.min(0.88, (brakeForce * 0.58) / Math.max(1000, maxFrontLong));
      const longUsageR = Math.min(0.88, Math.max(driveForce, brakeForce * 0.42) / Math.max(1000, maxRearLong));
      const availF = Math.sqrt(Math.max(0.12, 1 - longUsageF * longUsageF));
      const availR = Math.sqrt(Math.max(0.12, 1 - longUsageR * longUsageR));

      const muLat = 1.62 * totalGripMult;
      const FyFront = pacejka(slipFront, frontLoad * muLat * availF, 9.8);
      const FyRear = pacejka(slipRear, rearLoad * muLat * availR, 10.6);

      latForce = FyFront + FyRear;
      yawTorque = FyFront * aF - FyRear * aR;
      peakLatSlip = Math.max(Math.abs(slipFront), Math.abs(slipRear)) * 2.2;
    } else {
      state.angularVel *= 0.7;
    }

    const bankLatAssist = Math.sin(tq.sample.bank) * totalNormalLoad * 0.6;
    latForce += bankLatAssist;

    const accelLong = netLongForce / MASS_KG;
    const accelLat = latForce / MASS_KG;
    const inertiaYaw = 1480; // lighter 2026 short-wheelbase agility!

    const yawDamp = Math.abs(vFwd) > 5 ? 0.92 : 0.75;
    state.angularVel += (yawTorque / inertiaYaw) * subDt;
    state.angularVel *= Math.pow(yawDamp, subDt * 60);
    state.angularVel = Math.max(-2.9, Math.min(2.9, state.angularVel));

    const newVFwd = vFwd + accelLong * subDt;
    const newVLat = (vLat + accelLat * subDt) * Math.pow(0.988, subDt * 60);

    state.yaw += state.angularVel * subDt;
    const newSinY = Math.sin(state.yaw);
    const newCosY = Math.cos(state.yaw);

    if (state.onKerb && Math.abs(newVFwd) > 12) {
      state.yaw += Math.sin(performance.now() * 0.045) * 0.00042;
    }

    state.vx = newVFwd * newSinY + newVLat * newCosY;
    state.vz = newVFwd * newCosY - newVLat * newSinY;

    if (Math.abs(newVFwd) < 0.25 && effectiveThrottle < 0.05) {
      state.vx = 0;
      state.vz = 0;
    }

    state.x += state.vx * subDt;
    state.z += state.vz * subDt;

    tq = track.queryTrack(state.x, state.z, state.trackIndex);
    const wallLimit = track.trackWidth * 0.5 + 8.5;
    const narrowStreetWall = track.trackWidth * 0.5 + 1.85;
    const isBarrierTight = track.trackWidth < 12.2;
    const maxLat = isBarrierTight ? narrowStreetWall : wallLimit;

    if (Math.abs(tq.lateralOffset) > maxLat) {
      const sign = Math.sign(tq.lateralOffset);
      const penetration = Math.abs(tq.lateralOffset) - maxLat;
      state.x -= tq.sample.nx * sign * penetration;
      state.z -= tq.sample.nz * sign * penetration;

      const vDotN = state.vx * tq.sample.nx + state.vz * tq.sample.nz;
      if (vDotN * sign > 0) {
        const impactSpeed = Math.abs(vDotN);
        state.vx -= tq.sample.nx * vDotN * 1.25;
        state.vz -= tq.sample.nz * vDotN * 1.25;
        state.vx *= 0.88;
        state.vz *= 0.88;
        state.angularVel *= 0.5;
        if (impactSpeed > 2.2) {
          state.lastImpact = Math.max(state.lastImpact, Math.min(1, impactSpeed / 22));
          state.sparkIntensity = 1.0;
        }
      }
      tq = track.queryTrack(state.x, state.z, state.trackIndex);
    }

    lastLongAccel = accelLong;
    lastLatAccel = accelLat;
    state.forwardSpeed = newVFwd;
    state.lateralSpeed = newVLat;
    state.speedKmh = Math.abs(newVFwd) * 3.6;
    state.tireSlip = Math.max(peakLatSlip, rearSlipRatio * 0.9, brakeSlipRatio * 1.1);
    state.throttleOut = effectiveThrottle;
    state.brakeOut = effectiveBrake;
  }

  state.y += (tq.sample.y - state.y) * Math.min(1, dt * 18);
  const targetPitch = Math.max(-0.045, Math.min(0.045, -lastLongAccel * 0.0008)) - tq.sample.ty * 0.9;
  const targetRoll = Math.max(-0.055, Math.min(0.055, -lastLatAccel * 0.0009)) + tq.sample.bank * 0.7;
  state.pitch += (targetPitch - state.pitch) * Math.min(1, dt * 12);
  state.roll += (targetRoll - state.roll) * Math.min(1, dt * 12);

  state.longG = lastLongAccel / GRAVITY;
  state.latG = lastLatAccel / GRAVITY;
  state.wheelSpinAngle += (state.forwardSpeed / WHEEL_RADIUS) * dt;

  if (state.speedKmh > 270 && (state.onKerb || Math.abs(lastLatAccel) > 22 || Math.random() < 0.045)) {
    state.sparkIntensity = Math.max(state.sparkIntensity, 0.6);
  }

  const heatLoad = (Math.abs(lastLatAccel) * 0.5 + Math.abs(lastLongAccel) * 0.35 + state.tireSlip * 35) * (state.speedKmh / 240);
  const cooling = (state.speedKmh / 300) * 10 + 2.5;
  for (let w = 0; w < 4; w++) {
    const isRear = w >= 2;
    const isLeft = w % 2 === 0;
    const loadBias = (isRear ? 1.08 : 0.96) * (isLeft ? (lastLatAccel > 0 ? 1.15 : 0.9) : lastLatAccel < 0 ? 1.15 : 0.9);
    const targetTemp = 62 + heatLoad * 2.1 * loadBias - cooling;
    state.tireTemp[w] += (Math.max(55, Math.min(138, targetTemp)) - state.tireTemp[w]) * Math.min(1, dt * 0.45);
    state.tireWear[w] = Math.min(1, state.tireWear[w] + comp.wearRate * (0.25 + heatLoad * 0.055) * loadBias * dt);

    const brakeHeat = state.brakeOut * state.speedKmh * 6.8 * (isRear ? 0.72 : 1.05);
    const brakeCool = (state.brakeTemp[w] - 120) * (0.35 + state.speedKmh / 420);
    state.brakeTemp[w] = Math.max(110, Math.min(1150, state.brakeTemp[w] + (brakeHeat - brakeCool) * dt));
  }

  // Save last safe on-track coordinate for instant "R" key track recovery!
  if (!state.offTrack && state.surface !== 'runoff') {
    state.lastSafeX = tq.sample.x;
    state.lastSafeY = tq.sample.y;
    state.lastSafeZ = tq.sample.z;
    state.lastSafeYaw = Math.atan2(tq.sample.tx, tq.sample.tz);
    state.lastSafeTrackIndex = tq.index;
  }

  // ---- BULLETPROOF SEQUENTIAL CHECKPOINT LAP & FINISH SYSTEM ----
  // During Formation Lap, don't record lap times, track limit penalties, or race finish!
  if (isFormationLap) {
    if (state.trackT > 0.2 && state.trackT < 0.7) {
      state.passedS1 = true;
    }
    if (state.passedS1 && state.trackT > 0.7) {
      state.passedS2 = true;
    }
    // Slight extra tire warming when weaving on formation lap
    const weaveHeat = Math.abs(state.steerAngle) * 18 * dt;
    for (let w = 0; w < 4; w++) {
      state.tireTemp[w] = Math.min(102, state.tireTemp[w] + weaveHeat + dt * 0.9);
    }
    state.totalProgress = state.trackT - 1.0;
    return;
  }

  // FIA Track Limits enforcement (4-wheels off tarmac -> strike warning -> +5s penalty after 3!)
  if (state.surface === 'offtrack' && state.speedKmh > 45) {
    state.lapInvalid = true;
    if (!state.wasOffTrack && isPlayer && !state.finished) {
      state.trackLimitStrikes += 1;
      if (state.trackLimitStrikes > 3) {
        state.penaltySeconds += 5;
      }
    }
    state.wasOffTrack = true;
  } else if (state.surface === 'asphalt' || state.surface === 'kerb') {
    state.wasOffTrack = false;
  }

  if (!state.finished) {
    state.lapTime += dt;
  }

  // 1) Initial forward crossing of S/F line from starting grid
  if (!state.crossedStartLine) {
    if ((prevT > 0.8 && state.trackT < 0.25) || (state.trackT > 0.005 && state.trackT < 0.25 && state.forwardSpeed > 2)) {
      state.crossedStartLine = true;
      state.lap = 1;
      state.sector = 0;
      state.sectorStart = 0;
      state.lapTime = 0;
      state.passedS1 = false;
      state.passedS2 = false;
      state.passedLateSector = false;
    }
    // Keep progress strictly negative on starting grid before S/F line
    state.totalProgress = state.trackT > 0.5 ? state.trackT - 1.0 : -0.001;
    return;
  }

  // 2) Sequential sector gates — must drive S1 -> S2 -> S3 in order!
  const s1Split = track.sectorSplits[0];
  const s2Split = track.sectorSplits[1];

  if (!state.passedS1 && state.trackT >= s1Split && state.trackT < s2Split) {
    state.passedS1 = true;
    const s1 = state.lapTime - state.sectorStart;
    state.sectorTimes[0] = s1;
    if (!state.lapInvalid && (state.bestSectorTimes[0] === null || s1 < state.bestSectorTimes[0])) {
      state.bestSectorTimes[0] = s1;
    }
    state.sector = 1;
    state.sectorStart = state.lapTime;
  } else if (state.passedS1 && !state.passedS2 && state.trackT >= s2Split && state.trackT < 0.90) {
    state.passedS2 = true;
    const s2 = state.lapTime - state.sectorStart;
    state.sectorTimes[1] = s2;
    if (!state.lapInvalid && (state.bestSectorTimes[1] === null || s2 < state.bestSectorTimes[1])) {
      state.bestSectorTimes[1] = s2;
    }
    state.sector = 2;
    state.sectorStart = state.lapTime;
  } else if (state.passedS2 && state.trackT >= 0.80 && state.trackT <= 0.97) {
    state.passedLateSector = true;
  }

  // 3) Genuine lap completion ONLY when ALL sequential checkpoints + min lap duration are satisfied
  if (
    prevT > 0.82 &&
    state.trackT < 0.18 &&
    state.passedS1 &&
    state.passedS2 &&
    state.passedLateSector &&
    state.lapTime > 12.0
  ) {
    const s3 = state.lapTime - state.sectorStart;
    state.sectorTimes[2] = s3;
    if (!state.lapInvalid && (state.bestSectorTimes[2] === null || s3 < state.bestSectorTimes[2])) {
      state.bestSectorTimes[2] = s3;
    }
    state.lastLapTime = state.lapTime;
    if (!state.lapInvalid && (state.bestLapTime === null || state.lapTime < state.bestLapTime)) {
      state.bestLapTime = state.lapTime;
    }

    if (state.lap >= track.totalLaps && !state.finished) {
      state.finished = true;
      state.finishTime = (state.finishTime ?? 0) + state.lapTime;
    } else {
      state.lap += 1;
      state.lapTime = 0;
      state.sector = 0;
      state.sectorStart = 0;
      state.lapInvalid = false;
    }
    // Reset checkpoints for next lap
    state.passedS1 = false;
    state.passedS2 = false;
    state.passedLateSector = false;
  }

  // Smooth continuous progress (prevent wrap-back jump near t=0.99 when still on lap start)
  const effectiveT = !state.passedS1 && state.trackT > 0.8 ? 0 : state.trackT;
  state.totalProgress = state.lap - 1 + effectiveT;
}
