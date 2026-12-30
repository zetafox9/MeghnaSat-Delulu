import {
  BASE_ORBIT_RADIUS,
  CONJUNCTION_HOUR,
  EARTH_RADIUS,
  SAT_PERIOD_HOURS,
  SAT_TANGENT,
  Vec3Tuple,
  computeOrbitPoint,
  vecFromLonLat,
} from './orbital';

export const SIM_EARTH_RADIUS = EARTH_RADIUS;
export const SIM_ATMOSPHERE_RADIUS = 1.13;
export const SIM_TOTAL_DURATION_SEC = 14.5;
export const SIM_HOURS_PER_SEC = 0.026;
export const SIM_SAT_START_HOUR = CONJUNCTION_HOUR - 0.14;
export const SAT_COLLAPSE_SEC = 5.2;

export const SIM_SPEED_PRESETS = [0, 0.5, 1, 2, 3] as const;

export const LEO_ORBITAL_SPEED_MAX_KMS = 7.6;

export type DebrisPassMode = 'hit' | 'close' | 'far';

export interface DebrisSimItem {
  id: string;
  displayName: string;
  label: string;
  hitsSatellite: boolean;
  satHitSec: number | null;
  closestSec: number;
  startPos: Vec3Tuple;
  controlPos: Vec3Tuple;
  exitPos: Vec3Tuple;
  closestApproachRadius: number;
  passRegion: string;
  trajectoryType: string;
  missReason: string;
  trajectorySummary: string;
  colorHex: number;
  baseSpeedKms: number;
  massKg: number;
}

export interface DebrisSpeedTelemetry {
  orbitalSpeedKms: number;
  currentSpeedKms: number;
  currentSpeedKmh: number;
  impactOccurred: boolean;
  massKg: number;
}

export type DebrisPhase = 'approaching' | 'closest' | 'departing' | 'impacted_sat';

export interface DebrisSimSnapshot {
  pos: Vec3Tuple;
  radius: number;
  phase: DebrisPhase;
  satHitActive: boolean;
  satHitAge: number;
  passedClosest: boolean;
}

function add3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale3(a: Vec3Tuple, s: number): Vec3Tuple {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function sub3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm3(a: Vec3Tuple): Vec3Tuple {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

function quadBezier(p0: Vec3Tuple, p1: Vec3Tuple, p2: Vec3Tuple, u: number): Vec3Tuple {
  const m = 1 - u;
  return [
    m * m * p0[0] + 2 * m * u * p1[0] + u * u * p2[0],
    m * m * p0[1] + 2 * m * u * p1[1] + u * u * p2[1],
    m * m * p0[2] + 2 * m * u * p1[2] + u * u * p2[2],
  ];
}

export function dist3(a: Vec3Tuple, b: Vec3Tuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function len3(a: Vec3Tuple): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/**
 * Computes Meghna-Sat 1's position in Debris Simulation mode using the exact
 * same orbital law, radius, and period as Live Tracking (shifts to BURN_ORBIT_RADIUS when moved).
 */
export function getSimSatellitePos(simSec: number, radius = BASE_ORBIT_RADIUS): Vec3Tuple {
  const clamped = Math.max(0, Math.min(SIM_TOTAL_DURATION_SEC, simSec));
  const tHours = SIM_SAT_START_HOUR + clamped * SIM_HOURS_PER_SEC;
  return computeOrbitPoint(tHours, SAT_TANGENT, SAT_PERIOD_HOURS, radius);
}

/**
 * Computes Meghna-Sat 1's forward look-target point along the same orbit.
 */
export function getSimSatelliteNextPos(simSec: number, radius = BASE_ORBIT_RADIUS): Vec3Tuple {
  const clamped = Math.max(0, Math.min(SIM_TOTAL_DURATION_SEC, simSec));
  const tHours = SIM_SAT_START_HOUR + clamped * SIM_HOURS_PER_SEC + 0.015;
  return computeOrbitPoint(tHours, SAT_TANGENT, SAT_PERIOD_HOURS, radius);
}

/**
 * Unit tangent velocity direction of Meghna-Sat 1 at the exact moment of impact.
 */
export function getSimImpactVelocityDir(): Vec3Tuple {
  const p0 = getSimSatellitePos(SAT_COLLAPSE_SEC - 0.05);
  const p1 = getSimSatellitePos(SAT_COLLAPSE_SEC);
  return norm3(sub3(p1, p0));
}

const SAT_HIT_POS: Vec3Tuple = getSimSatellitePos(SAT_COLLAPSE_SEC);

interface RawFlybySpec {
  id: string;
  displayName?: string;
  label: string;
  hitsSatellite: boolean;
  satHitSec: number | null;
  closestSec: number;
  startLon: number;
  startLat: number;
  startRadius: number;
  closestLon: number;
  closestLat: number;
  closestRadius: number;
  exitLon: number;
  exitLat: number;
  exitRadius: number;
  passRegion: string;
  trajectoryType: string;
  missReason: string;
  trajectorySummary: string;
  colorHex: number;
  baseSpeedKms: number;
  massKg: number;
}

/**
 * 7 incoming orbital debris objects:
 * - ZERO hit Earth (every trajectory stays cleanly above 1.13 R⊕ atmosphere boundary).
 * - ONLY SL-16 DEB (internal id DEB-02) intersects Meghna-Sat 1 directly at t = 5.2 s in stay-hit mode.
 * - In all other modes, SL-16 DEB passes smoothly beside the satellite with no touch or bounce.
 * - The remaining 6 fly past Earth and Meghna-Sat 1 into deep space.
 */
const RAW_DEBRIS_SPECS: RawFlybySpec[] = [
  {
    id: 'DEB-01',
    label: 'Upper-stage fairing shard',
    hitsSatellite: false,
    satHitSec: null,
    closestSec: 4.1,
    startLon: 32,
    startLat: 36,
    startRadius: 3.15,
    closestLon: 62,
    closestLat: 26,
    closestRadius: 1.56,
    exitLon: 112,
    exitLat: 4,
    exitRadius: 3.25,
    passRegion: 'Arabian Sea → Bay of Bengal',
    trajectoryType: 'High western orbital pass',
    missReason: 'Passed above and west of Meghna-Sat 1 before continuing east over the Indian Ocean.',
    trajectorySummary: 'Illustrative curved west-to-east LEO pass staying comfortably above Earth’s atmosphere.',
    colorHex: 0xf2805c,
    baseSpeedKms: 7.35,
    massKg: 6.2,
  },
  {
    id: 'DEB-02',
    displayName: 'SL-16 DEB',
    label: 'SL-16 bracket fragment',
    hitsSatellite: true,
    satHitSec: SAT_COLLAPSE_SEC,
    closestSec: SAT_COLLAPSE_SEC,
    startLon: 132,
    startLat: 18,
    startRadius: 3.05,
    closestLon: 90,
    closestLat: 24,
    closestRadius: BASE_ORBIT_RADIUS,
    exitLon: 48,
    exitLat: 30,
    exitRadius: 3.1,
    passRegion: 'South Asia (Conjunction Zone)',
    trajectoryType: 'Orbital plane crossing',
    missReason: 'Crosses Meghna-Sat 1’s track at t = 5.2 s in the illustrative worst-case pass.',
    trajectorySummary: 'Converges onto Meghna-Sat 1’s orbital coordinates unless an avoidance burn raises the orbit.',
    colorHex: 0xffd275,
    baseSpeedKms: 7.55,
    massKg: 14.5,
  },
  {
    id: 'DEB-03',
    label: 'Spent nozzle collar',
    hitsSatellite: false,
    satHitSec: null,
    closestSec: 6.4,
    startLon: 146,
    startLat: 48,
    startRadius: 3.28,
    closestLon: 114,
    closestLat: 36,
    closestRadius: 1.68,
    exitLon: 72,
    exitLat: 62,
    exitRadius: 3.35,
    passRegion: 'Northern Asia Arc',
    trajectoryType: 'High-latitude northern flyby',
    missReason: 'Steeper northern inclination kept it well clear of both Meghna-Sat 1 and the atmosphere.',
    trajectorySummary: 'High-inclination sweep curving north of the Himalayas and escaping back into high orbit.',
    colorHex: 0xf2805c,
    baseSpeedKms: 7.28,
    massKg: 4.8,
  },
  {
    id: 'DEB-04',
    label: 'Avionics panel shard',
    hitsSatellite: false,
    satHitSec: null,
    closestSec: 7.5,
    startLon: 40,
    startLat: -28,
    startRadius: 3.12,
    closestLon: 74,
    closestLat: -20,
    closestRadius: 1.64,
    exitLon: 126,
    exitLat: -34,
    exitRadius: 3.25,
    passRegion: 'Southern Indian Ocean',
    trajectoryType: 'Equatorial southern pass',
    missReason: 'Crossed the southern hemisphere far below Meghna-Sat 1’s latitude and orbital plane.',
    trajectorySummary: 'Wide southern arc passing safely past Earth’s sunlit limb without entering the atmosphere.',
    colorHex: 0xf2805c,
    baseSpeedKms: 7.42,
    massKg: 3.1,
  },
  {
    id: 'DEB-05',
    label: 'Thermal MLI canister',
    hitsSatellite: false,
    satHitSec: null,
    closestSec: 8.6,
    startLon: 52,
    startLat: 62,
    startRadius: 3.35,
    closestLon: 98,
    closestLat: 54,
    closestRadius: 1.82,
    exitLon: 148,
    exitLat: 40,
    exitRadius: 3.4,
    passRegion: 'Central Siberia → Pacific',
    trajectoryType: 'High-altitude polar skirt',
    missReason: 'Altitude separation of +0.50 R⊕ placed it far above Meghna-Sat 1’s orbital shell.',
    trajectorySummary: 'Fast elevated pass sweeping high above the northern hemisphere and out toward the Pacific.',
    colorHex: 0xf2805c,
    baseSpeedKms: 7.18,
    massKg: 2.4,
  },
  {
    id: 'DEB-06',
    label: 'Composite strut piece',
    hitsSatellite: false,
    satHitSec: null,
    closestSec: 9.8,
    startLon: 148,
    startLat: -18,
    startRadius: 3.22,
    closestLon: 124,
    closestLat: -2,
    closestRadius: 1.72,
    exitLon: 102,
    exitLat: -42,
    exitRadius: 3.3,
    passRegion: 'Maritime Southeast Asia',
    trajectoryType: 'Eastern oblique flyby',
    missReason: 'Eastern lead-angle offset carried it safely past Earth’s limb after the satellite breakup.',
    trajectorySummary: 'Curved oblique trajectory skimming high east of Indonesia before slingshotting south.',
    colorHex: 0xf2805c,
    baseSpeedKms: 7.22,
    massKg: 5.5,
  },
  {
    id: 'DEB-07',
    label: 'Propellant baffle scrap',
    hitsSatellite: false,
    satHitSec: null,
    closestSec: 11.1,
    startLon: 64,
    startLat: -42,
    startRadius: 3.38,
    closestLon: 98,
    closestLat: -36,
    closestRadius: 1.92,
    exitLon: 142,
    exitLat: -12,
    exitRadius: 3.42,
    passRegion: 'Eastern Indian Ocean',
    trajectoryType: 'Outer retrograde flyby',
    missReason: 'Large cross-track and altitude clearance kept it completely away from Earth and the satellite.',
    trajectorySummary: 'Outer deep-space curve passing smoothly past Australia’s horizon.',
    colorHex: 0xf2805c,
    baseSpeedKms: 7.12,
    massKg: 3.9,
  },
];

/**
 * Computes the quadratic Bezier control point so the curve passes through `midPoint` at u = 0.5.
 */
function controlPointForMid(start: Vec3Tuple, mid: Vec3Tuple, end: Vec3Tuple): Vec3Tuple {
  return [
    2 * mid[0] - 0.5 * (start[0] + end[0]),
    2 * mid[1] - 0.5 * (start[1] + end[1]),
    2 * mid[2] - 0.5 * (start[2] + end[2]),
  ];
}

/**
 * Computes the quadratic Bezier control point so P(u0) === mid exactly on a single smooth curve.
 */
function controlPointForU(
  start: Vec3Tuple,
  mid: Vec3Tuple,
  end: Vec3Tuple,
  u0: number
): Vec3Tuple {
  const m = 1 - u0;
  const denom = 2 * m * u0;
  return [
    (mid[0] - m * m * start[0] - u0 * u0 * end[0]) / denom,
    (mid[1] - m * m * start[1] - u0 * u0 * end[1]) / denom,
    (mid[2] - m * m * start[2] - u0 * u0 * end[2]) / denom,
  ];
}

export const DEBRIS_SIM_ITEMS: DebrisSimItem[] = RAW_DEBRIS_SPECS.map((spec) => {
  const startPos = vecFromLonLat(spec.startLon, spec.startLat, spec.startRadius);
  const midTarget: Vec3Tuple = spec.hitsSatellite
    ? SAT_HIT_POS
    : vecFromLonLat(spec.closestLon, spec.closestLat, spec.closestRadius);
  const exitPos = vecFromLonLat(spec.exitLon, spec.exitLat, spec.exitRadius);
  const controlPos = controlPointForMid(startPos, midTarget, exitPos);

  return {
    id: spec.id,
    displayName: spec.displayName ?? spec.id,
    label: spec.label,
    hitsSatellite: spec.hitsSatellite,
    satHitSec: spec.satHitSec,
    closestSec: spec.closestSec,
    startPos,
    controlPos,
    exitPos,
    closestApproachRadius: spec.closestRadius,
    passRegion: spec.passRegion,
    trajectoryType: spec.trajectoryType,
    missReason: spec.missReason,
    trajectorySummary: spec.trajectorySummary,
    colorHex: spec.colorHex,
    baseSpeedKms: spec.baseSpeedKms,
    massKg: spec.massKg,
  };
});

/**
 * Computes illustrative LEO orbital speed telemetry (capped at ~7.6 km/s orbital speed
 * around 540 km altitude; no fabricated post-impact velocity).
 */
export function computeDebrisSpeedTelemetry(
  item: DebrisSimItem,
  simSec: number
): DebrisSpeedTelemetry {
  const t = Math.max(0, Math.min(SIM_TOTAL_DURATION_SEC, simSec));
  const distFromClosest = Math.abs(t - item.closestSec);
  const perigeeVariation = 0.04 * Math.exp(-(distFromClosest * distFromClosest) / 5.5);
  const curr = Number(
    Math.min(LEO_ORBITAL_SPEED_MAX_KMS, item.baseSpeedKms + perigeeVariation).toFixed(2)
  );
  const impactOccurred = item.hitsSatellite && item.satHitSec !== null && t >= item.satHitSec;

  return {
    orbitalSpeedKms: item.baseSpeedKms,
    currentSpeedKms: curr,
    currentSpeedKmh: Math.round(curr * 3600),
    impactOccurred,
    massKg: item.massKg,
  };
}

const SL16_UP = norm3(SAT_HIT_POS);
const SL16_PASS_U = SAT_COLLAPSE_SEC / SIM_TOTAL_DURATION_SEC;
const SL16_ITEM_START = DEBRIS_SIM_ITEMS.find((d) => d.hitsSatellite)!.startPos;
const SL16_ITEM_EXIT = DEBRIS_SIM_ITEMS.find((d) => d.hitsSatellite)!.exitPos;
const SL16_CLOSE_CTRL = controlPointForU(
  SL16_ITEM_START,
  add3(SAT_HIT_POS, scale3(SL16_UP, 0.22)),
  SL16_ITEM_EXIT,
  SL16_PASS_U
);
const SL16_FAR_CTRL = controlPointForU(
  SL16_ITEM_START,
  add3(SAT_HIT_POS, scale3(SL16_UP, 0.62)),
  SL16_ITEM_EXIT,
  SL16_PASS_U
);

/**
 * Evaluates a debris fragment's exact 3D position at `simSec`:
 * - Non-hitting debris smoothly fly from `startPos` past Earth to `exitPos`.
 * - SL-16 DEB in `'hit'` mode intersects Meghna-Sat 1 at `t = SAT_COLLAPSE_SEC`, then deflects outward.
 * - SL-16 DEB in `'close'` or `'far'` mode follows a single smooth curve passing visibly beside the
 *   satellite with no touch or bounce.
 */
export function getDebrisPositionAt(
  item: DebrisSimItem,
  simSec: number,
  passMode: DebrisPassMode = 'hit'
): Vec3Tuple {
  const t = Math.max(0, Math.min(SIM_TOTAL_DURATION_SEC, simSec));

  if (item.hitsSatellite && item.satHitSec !== null) {
    if (passMode === 'close') {
      return quadBezier(item.startPos, SL16_CLOSE_CTRL, item.exitPos, t / SIM_TOTAL_DURATION_SEC);
    }
    if (passMode === 'far') {
      return quadBezier(item.startPos, SL16_FAR_CTRL, item.exitPos, t / SIM_TOTAL_DURATION_SEC);
    }
    if (t <= item.satHitSec) {
      const u = t / item.satHitSec;
      const mid = scale3(add3(item.startPos, SAT_HIT_POS), 0.5);
      const midLen = len3(mid) || 1;
      const ctrl = scale3(mid, ((len3(item.startPos) + BASE_ORBIT_RADIUS) * 0.53) / midLen);
      return quadBezier(item.startPos, ctrl, SAT_HIT_POS, u);
    }
    const postDur = Math.max(0.1, SIM_TOTAL_DURATION_SEC - item.satHitSec);
    const u = (t - item.satHitSec) / postDur;
    // Deflect outward away from Earth so the ricochet never hits Earth
    const mid = scale3(add3(SAT_HIT_POS, item.exitPos), 0.5);
    const midLen = len3(mid) || 1;
    const ctrl = scale3(mid, Math.max(2.15, midLen * 1.15) / midLen);
    return quadBezier(SAT_HIT_POS, ctrl, item.exitPos, u);
  }

  const u = t / SIM_TOTAL_DURATION_SEC;
  return quadBezier(item.startPos, item.controlPos, item.exitPos, u);
}

export function evaluateDebrisSnapshot(
  item: DebrisSimItem,
  simSec: number,
  passMode: DebrisPassMode = 'hit'
): DebrisSimSnapshot {
  const t = Math.max(0, simSec);
  const pos = getDebrisPositionAt(item, t, passMode);
  const radius = len3(pos);
  const isHitPath = passMode === 'hit';
  const satHitActive =
    isHitPath && item.hitsSatellite && item.satHitSec !== null && t >= item.satHitSec;
  const satHitAge = satHitActive && item.satHitSec !== null ? t - item.satHitSec : -1;
  const passedClosest = t >= item.closestSec;

  const phase: DebrisPhase = satHitActive
    ? 'impacted_sat'
    : Math.abs(t - item.closestSec) <= 0.65
      ? 'closest'
      : passedClosest
        ? 'departing'
        : 'approaching';

  return {
    pos,
    radius,
    phase,
    satHitActive,
    satHitAge,
    passedClosest,
  };
}
