import { CarInput, CarPhysicsState, TrackSample, COMPOUND_PARAMS } from './physics';
import { DriverData, TeamData } from '../data/teams';

export interface AIDriverProfile {
  speedProfile: number[]; // precomputed cornering target speed (m/s) per track sample
  preferredLine: number;  // subtle lateral line variation (-0.8..+0.8 m)
  aggression: number;     // 0.85..1.05
  lastPassSwitch: number;
  passOffset: number;
}

/**
 * Precomputes an authentic physics-based racing speed profile for a track
 * using forward + backward braking passes based on corner curvature,
 * aerodynamic downforce, and tire grip.
 */
export function buildAISpeedProfile(
  samples: TrackSample[],
  trackWidth: number,
  downforceLevelMult: number,
  compoundGrip: number
): number[] {
  const n = samples.length;
  const maxCornerSpeed = new Array<number>(n);

  // Cornering speed limit: v^2 * kappa <= mu * (g + 0.5*rho*Cl*A*v^2/m)
  // Solve for v^2 cleanly:
  for (let i = 0; i < n; i++) {
    const k = Math.max(0.0001, Math.abs(samples[i].curvature));
    // Effective curvature smoothing over nearby window
    const kPrev = Math.abs(samples[(i - 2 + n) % n].curvature);
    const kNext = Math.abs(samples[(i + 2) % n].curvature);
    const kEff = Math.max(k, (kPrev + k + kNext) / 3);

    const mu = 1.48 * compoundGrip;
    const aeroTerm = 0.5 * 1.225 * 3.25 * downforceLevelMult * 1.48 / 800; // ~0.0036
    const denom = Math.max(0.0008, kEff - mu * aeroTerm);
    const vSq = (mu * 9.81) / denom;
    // Cap straight speed around 96 m/s (345 km/h) so braking zones trigger realistically
    maxCornerSpeed[i] = Math.max(17, Math.min(96, Math.sqrt(Math.max(100, vSq))));
  }

  // Backward braking pass: ensure car can always decelerate before every apex
  const maxBrakeDecel = 38.0; // ~3.9G safe AI braking margin
  for (let pass = 0; pass < 3; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = (i + 1) % n;
      const ds = Math.hypot(
        samples[next].x - samples[i].x,
        samples[next].z - samples[i].z
      );
      const allowed = Math.sqrt(maxCornerSpeed[next] * maxCornerSpeed[next] + 2 * maxBrakeDecel * ds);
      if (allowed < maxCornerSpeed[i]) {
        maxCornerSpeed[i] = allowed;
      }
    }
  }

  // Forward acceleration pass for smooth corner exit profiles
  const maxAccel = 14.5;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const prev = (i - 1 + n) % n;
      const ds = Math.hypot(
        samples[i].x - samples[prev].x,
        samples[i].z - samples[prev].z
      );
      const allowed = Math.sqrt(maxCornerSpeed[prev] * maxCornerSpeed[prev] + 2 * maxAccel * ds);
      if (allowed < maxCornerSpeed[i]) {
        maxCornerSpeed[i] = allowed;
      }
    }
  }

  // Keep slightly wider line margin on narrow street tracks
  if (trackWidth < 12.2) {
    for (let i = 0; i < n; i++) {
      maxCornerSpeed[i] *= 0.94;
    }
  }

  return maxCornerSpeed;
}

export function createAIProfile(
  samples: TrackSample[],
  trackWidth: number,
  downforceLevelMult: number,
  index: number
): AIDriverProfile {
  return {
    speedProfile: buildAISpeedProfile(samples, trackWidth, downforceLevelMult, COMPOUND_PARAMS.medium.grip),
    preferredLine: ((index % 3) - 1) * 0.6,
    aggression: 0.92 + (index % 5) * 0.03,
    lastPassSwitch: 0,
    passOffset: 0,
  };
}

export interface OtherCarSummary {
  x: number;
  z: number;
  trackIndex: number;
  lateralOffset: number;
  speed: number;
  totalProgress: number;
}

export function computeAIInput(
  state: CarPhysicsState,
  driver: DriverData,
  team: TeamData,
  profile: AIDriverProfile,
  samples: TrackSample[],
  trackWidth: number,
  difficulty: number, // 0.72 .. 1.04
  allCars: OtherCarSummary[],
  myIdx: number,
  dt: number
): CarInput {
  const n = samples.length;
  const idx = state.trackIndex;

  // Dynamic lookahead distance scales with speed for smooth high-speed arcs and sharp hairpins
  const lookAheadSamples = Math.max(4, Math.min(20, Math.round(4 + state.forwardSpeed * 0.16)));
  const targetIdx = (idx + lookAheadSamples) % n;
  const targetSample = samples[targetIdx];

  // Overtaking / spacing awareness
  profile.lastPassSwitch = Math.max(0, profile.lastPassSwitch - dt);
  let targetLateral = profile.preferredLine + profile.passOffset;
  let blockSpeedFactor = 1.0;

  for (let i = 0; i < allCars.length; i++) {
    if (i === myIdx) continue;
    const other = allCars[i];
    const distIdx = (other.trackIndex - idx + n) % n;
    if (distIdx > 0 && distIdx < 9) {
      const latDiff = other.lateralOffset - state.lateralOffset;
      if (Math.abs(latDiff) < 3.0) {
        // Car directly ahead -> pick overtaking lane
        if (profile.lastPassSwitch <= 0) {
          const goRight = other.lateralOffset < 0;
          const lane = Math.min(trackWidth * 0.34, 3.6);
          profile.passOffset = goRight ? lane : -lane;
          profile.lastPassSwitch = 1.1;
        }
        if (Math.abs(latDiff) < 2.2 && distIdx < 4 && state.forwardSpeed > other.speed + 2) {
          blockSpeedFactor = Math.min(blockSpeedFactor, 0.88);
        }
      }
    }
  }

  // Decay pass offset smoothly when clear
  if (profile.lastPassSwitch <= 0) {
    profile.passOffset *= Math.pow(0.25, dt);
  }

  // Cut apex slightly based on upcoming curvature
  const k = samples[(idx + 6) % n].curvature;
  const apexBias = Math.max(-1, Math.min(1, k * 28)) * (trackWidth * 0.24);
  const finalLat = Math.max(
    -trackWidth * 0.38,
    Math.min(trackWidth * 0.38, targetLateral + apexBias)
  );

  const tx = targetSample.x + targetSample.nx * finalLat;
  const tz = targetSample.z + targetSample.nz * finalLat;

  const dx = tx - state.x;
  const dz = tz - state.z;
  const desiredYaw = Math.atan2(dx, dz);
  let yawErr = desiredYaw - state.yaw;
  while (yawErr > Math.PI) yawErr -= Math.PI * 2;
  while (yawErr < -Math.PI) yawErr += Math.PI * 2;

  const steer = Math.max(-1, Math.min(1, yawErr * 2.6));

  // Target speed from precomputed physics profile scaled by driver skill & AI difficulty
  const skillScale = difficulty * (0.91 + (driver.pace - 0.96) * 1.9) * (0.97 + team.performance.powerMult * 0.03);
  const vTarget = profile.speedProfile[(idx + 3) % n] * skillScale * blockSpeedFactor;
  const vErr = vTarget - state.forwardSpeed;

  let throttle = 0;
  let brake = 0;

  if (vErr > 2.5) {
    throttle = 1.0;
    brake = 0;
  } else if (vErr > -1.0) {
    throttle = Math.max(0.25, Math.min(1, 0.55 + vErr * 0.2));
    brake = 0;
  } else {
    throttle = 0;
    brake = Math.min(1, (-vErr - 0.8) / 14);
  }

  // Reduce throttle slightly if turning sharply at high slip
  if (Math.abs(steer) > 0.65 && state.forwardSpeed > 38) {
    throttle *= 0.82;
  }

  const useOvertake = state.drsAvailable || (state.ersBattery > 0.55 && state.forwardSpeed > 52);

  return {
    throttle,
    brake,
    steer,
    shiftUp: false,
    shiftDown: false,
    drsToggle: state.drsAvailable && brake < 0.1,
    ersMode: useOvertake ? 'hotlap' : state.ersBattery < 0.25 ? 'harvest' : 'balanced',
    ersHold: false,
  };
}
