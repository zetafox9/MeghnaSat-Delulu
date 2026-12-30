export type Vec3Tuple = [number, number, number];

export type CameraMode = 'orbit' | 'satellite' | 'topdown';

export const TEAM_INFO = {
  teamName: 'Supernova-21',
  authors: ['Rahib', 'Niloy', 'Salman'] as const,
  coAuthors: ['Ifty', 'Tanvir', 'Yousuf'] as const,
} as const;

export const ACTION_PC_THRESHOLD = 1e-4;
export const COMBINED_RADIUS_SQ = 100; // 10 m combined collision radius squared (illustration)
export const CONJUNCTION_HOUR = 26;
export const MIN_RADAR_DEADLINE_BUFFER_HOURS = 2;
export const DEFAULT_MISS_DISTANCE_M = 420;
export const DEFAULT_UNCERTAINTY_M = 650;
export const DEFAULT_CDM_PC_RAW = '0.00085';
export const DEFAULT_RADAR_HOUR = 5;
export const DEFAULT_DEADLINE_HOUR = 14;
export const DEFAULT_FUEL_PCT = 18;
export const ONE_BURN_LIFE_MONTHS = 2;
export const DEFAULT_FLOOD_HOUR = 18;
export const DEFAULT_SATELLITE_SPEED = 0.14;
export const EARTH_RADIUS = 1.0;
export const BASE_ORBIT_RADIUS = 1.32;
export const BURN_ORBIT_RADIUS = 1.44;
export const SAT_PERIOD_HOURS = 1.59;
export const DEB_PERIOD_HOURS = 1.62;

export function clampHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return Math.max(0, Math.min(CONJUNCTION_HOUR, hour));
}

/**
 * Converts geographic longitude/latitude (degrees) to Cartesian coordinates
 * matching Three.js SphereGeometry UV mapping (prime meridian at u = 0.5 -> +X).
 */
export function vecFromLonLat(lonDeg: number, latDeg: number, radius = 1): Vec3Tuple {
  const phi = ((lonDeg + 180) * Math.PI) / 180;
  const theta = ((90 - latDeg) * Math.PI) / 180;
  return [
    -radius * Math.sin(theta) * Math.cos(phi),
    radius * Math.cos(theta),
    radius * Math.sin(theta) * Math.sin(phi),
  ];
}

export function dot3(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function projectTangentUnit(anchor: Vec3Tuple, direction: Vec3Tuple): Vec3Tuple {
  const k = dot3(direction, anchor);
  const ox = direction[0] - k * anchor[0];
  const oy = direction[1] - k * anchor[1];
  const oz = direction[2] - k * anchor[2];
  const len = Math.hypot(ox, oy, oz) || 1;
  return [ox / len, oy / len, oz / len];
}

/**
 * Predicted closest-approach anchor point directly over Bangladesh / Meghna delta (90°E, 24°N).
 */
export const CONJUNCTION_POINT: Vec3Tuple = vecFromLonLat(90, 24, 1);

/**
 * Tangent unit direction vectors for Meghna-Sat 1 and the debris fragment so they
 * intersect at CONJUNCTION_POINT when t = 26 hours.
 */
export const SAT_TANGENT: Vec3Tuple = projectTangentUnit(CONJUNCTION_POINT, [0.24, 0.9, -0.14]);
export const DEB_TANGENT: Vec3Tuple = projectTangentUnit(CONJUNCTION_POINT, [0.82, 0.25, 0.22]);

export function computeOrbitPoint(
  tHours: number,
  tangentDir: Vec3Tuple,
  periodHours: number,
  radius: number,
  anchor: Vec3Tuple = CONJUNCTION_POINT
): Vec3Tuple {
  const angle = (2 * Math.PI * (tHours - CONJUNCTION_HOUR)) / periodHours;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    radius * (anchor[0] * c + tangentDir[0] * s),
    radius * (anchor[1] * c + tangentDir[1] * s),
    radius * (anchor[2] * c + tangentDir[2] * s),
  ];
}

export interface PcEstimate {
  pc: number;
  hitsPerTenThousand: number;
  aboveThreshold: boolean;
}

/**
 * Illustration model: circular isotropic 2D Gaussian error with 10 m combined radius.
 */
export function estimateCollisionProbability(missDistanceM: number, sigmaM: number): PcEstimate {
  const safeSigma = Math.max(1, sigmaM);
  const safeMiss = Math.max(0, missDistanceM);
  const raw = (COMBINED_RADIUS_SQ / (2 * safeSigma * safeSigma)) * Math.exp(-(safeMiss * safeMiss) / (2 * safeSigma * safeSigma));
  const pc = Math.min(1, Math.max(0, Number.isFinite(raw) ? raw : 0));
  return {
    pc,
    hitsPerTenThousand: Math.round(pc * 10000),
    aboveThreshold: pc >= ACTION_PC_THRESHOLD,
  };
}

export function formatHitsPerTenThousand(pc: number): string {
  const safePc = Number.isFinite(pc) ? Math.max(0, Math.min(1, pc)) : 0;
  const hits = Math.round(safePc * 10000);
  if (hits < 1) {
    return 'Fewer than 1 of 10,000';
  }
  return `About ${hits.toLocaleString()} of 10,000`;
}

export const MIN_ENCOUNTER_SEPARATION = 1.15;

export interface EncounterOverlapState {
  overlapStrength: number; // 0..1 intensity of invisible uncertainty-shell overlap
  debrisShellRadius: number; // 1-sigma translucent radius around debris
  satShellRadius: number; // translucent radius around Meghna-Sat 1
  minPhysicalSeparation: number; // guaranteed core-to-core clearance (no physical collision)
  targetCenterGap: number; // target separation between centers (always >= minPhysicalSeparation)
  uncertaintyExceedsMiss: boolean;
}

/**
 * Models invisible uncertainty-shell overlap for the Data & Analytics 3D encounter view.
 * When uncertainty (1σ) exceeds miss distance, collision probability and translucent shell
 * overlap ("invisible touch") increase smoothly while physical cores stay safely separated.
 */
export function computeEncounterOverlapState(
  missDistanceM: number,
  sigmaM: number
): EncounterOverlapState {
  const safeMiss = Math.max(0, Number.isFinite(missDistanceM) ? missDistanceM : 0);
  const safeSigma = Math.max(1, Number.isFinite(sigmaM) ? sigmaM : 1);

  const overlapStrength = Math.max(
    0,
    Math.min(1, (safeSigma - safeMiss * 0.45) / (safeSigma + safeMiss * 0.45))
  );

  // Larger uncertainty expands both translucent envelopes so they enter each other whenever sigma > miss
  const debrisShellRadius = Math.max(0.2, Math.min(2.25, safeSigma / 620));
  const satShellRadius = Math.max(0.26, Math.min(1.55, debrisShellRadius * 0.78));

  // Center gap shrinks as miss shrinks, but NEVER drops below physical mesh clearance
  const rawGap = MIN_ENCOUNTER_SEPARATION + (safeMiss / 1400) * 1.35;
  const targetCenterGap = Math.max(MIN_ENCOUNTER_SEPARATION, rawGap);

  return {
    overlapStrength,
    debrisShellRadius,
    satShellRadius,
    minPhysicalSeparation: MIN_ENCOUNTER_SEPARATION,
    targetCenterGap,
    uncertaintyExceedsMiss: safeSigma > safeMiss,
  };
}

/**
 * Returns the 1-sigma uncertainty (m) without any post-radar shrink so Dashboard
 * always matches Alerts.
 */
export function computeEffectiveUncertaintyM(
  sigmaM: number,
  _currentHour?: number,
  _radarHour?: number
): number {
  const safeSigma = Math.max(1, Number.isFinite(sigmaM) ? sigmaM : DEFAULT_UNCERTAINTY_M);
  return Math.round(safeSigma);
}

export type BurnDirection = 'prograde' | 'retrograde';

export const AVOIDANCE_DV_MIN_CMS = 0;
export const AVOIDANCE_DV_MAX_CMS = 10;
export const AVOIDANCE_DV_STEP_CMS = 0.01;

export interface AvoidanceBurnInput {
  missDistanceM: number;
  sigmaM: number;
  cdmPc: number;
  burnHour: number;
  deltaVCmS: number;
  direction: BurnDirection;
}

export interface AvoidanceBurnResult {
  deltaVCmS: number;
  direction: BurnDirection;
  burnHour: number;
  xM: number;
  yM: number;
  newMissM: number;
  newPc: number;
  safe: boolean;
  alreadySafe: boolean;
}

/**
 * Simplified Clohessy-Wiltshire along-track burn model (SI units).
 * Assumes circular orbit, instant along-track burn, shift perpendicular to original miss.
 */
export function computeAvoidanceBurn(input: AvoidanceBurnInput): AvoidanceBurnResult {
  const miss = Math.max(0, Number.isFinite(input.missDistanceM) ? input.missDistanceM : 0);
  const sigma = Math.max(1, Number.isFinite(input.sigmaM) ? input.sigmaM : 1);
  const cdmPc = Number.isFinite(input.cdmPc) ? Math.max(0, Math.min(1, input.cdmPc)) : 0;
  const burnHour = clampHour(input.burnHour);
  const dvCmS = Math.max(
    AVOIDANCE_DV_MIN_CMS,
    Math.min(AVOIDANCE_DV_MAX_CMS, Number.isFinite(input.deltaVCmS) ? input.deltaVCmS : 0)
  );
  const signedDv = (dvCmS / 100) * (input.direction === 'retrograde' ? -1 : 1);
  const n = (2 * Math.PI) / (SAT_PERIOD_HOURS * 3600);
  const t = (CONJUNCTION_HOUR - burnHour) * 3600;
  const xM = ((2 * signedDv) / n) * (1 - Math.cos(n * t));
  const yM = (signedDv / n) * (4 * Math.sin(n * t) - 3 * n * t);
  const newMissM = Math.sqrt(miss * miss + xM * xM + yM * yM);
  const rawNewPc = cdmPc * Math.exp(-(newMissM * newMissM - miss * miss) / (2 * sigma * sigma));
  const newPc = Math.max(0, Math.min(1, Number.isFinite(rawNewPc) ? rawNewPc : 0));

  return {
    deltaVCmS: dvCmS,
    direction: input.direction,
    burnHour,
    xM,
    yM,
    newMissM,
    newPc,
    safe: newPc < ACTION_PC_THRESHOLD,
    alreadySafe: cdmPc < ACTION_PC_THRESHOLD,
  };
}

/**
 * Finds the smallest along-track delta-v (cm/s, step 0.01) in [0, 10] that lowers Pc below 1e-4.
 */
export function findSmallestSafeBurn(
  missDistanceM: number,
  sigmaM: number,
  cdmPc: number,
  burnHour: number,
  direction: BurnDirection = 'prograde'
): AvoidanceBurnResult | null {
  if (!Number.isFinite(cdmPc) || cdmPc < 0 || cdmPc > 1) return null;
  const steps = Math.round(AVOIDANCE_DV_MAX_CMS / AVOIDANCE_DV_STEP_CMS);
  for (let i = 0; i <= steps; i++) {
    const dvCmS = Number((i * AVOIDANCE_DV_STEP_CMS).toFixed(2));
    const result = computeAvoidanceBurn({
      missDistanceM,
      sigmaM,
      cdmPc,
      burnHour,
      deltaVCmS: dvCmS,
      direction,
    });
    if (result.safe) return result;
  }
  return null;
}

export type VerdictKey = 'invalid' | 'stay' | 'wait' | 'move' | 'escalate';

export interface DecisionInput {
  pcRaw: string;
  radarHour: number;
  deadlineHour: number;
  currentHour: number;
  floodMapping: boolean;
  floodHour?: number;
  fuelPct?: number;
  updatedPcConfirmed?: boolean;
  smallestSafeBurnCmS?: number | null;
}

export interface DecisionCheck {
  label: string;
  detail: string;
  tone: 'ok' | 'warn' | 'alert' | 'neutral';
}

export interface DecisionResult {
  key: VerdictKey;
  verdict: string;
  reason: string;
  checks: DecisionCheck[];
  valid: boolean;
  needsPostRadarPc: boolean;
}

export function evaluateDecision(input: DecisionInput): DecisionResult {
  const trimmed = input.pcRaw.trim();
  const pc = trimmed === '' ? NaN : Number(trimmed);
  const radar = clampHour(input.radarHour);
  const deadline = clampHour(input.deadlineHour);
  const t = clampHour(input.currentHour);
  const flood = input.floodMapping;
  const floodHour = clampHour(input.floodHour ?? DEFAULT_FLOOD_HOUR);
  const fuelPct = Number.isFinite(input.fuelPct)
    ? Math.max(0, Math.min(100, input.fuelPct as number))
    : DEFAULT_FUEL_PCT;
  const updatedPcConfirmed = Boolean(input.updatedPcConfirmed);
  const afterRadar = t >= radar;
  const needsPostRadarPc = afterRadar && !updatedPcConfirmed;

  if (!Number.isFinite(pc) || pc < 0 || pc > 1) {
    return {
      key: 'invalid',
      verdict: 'Check the Pc',
      reason: 'Enter a valid collision probability between 0 and 1 from the CDM.',
      checks: [
        {
          label: 'Risk',
          detail: 'Pc is empty or outside 0 to 1 — cannot evaluate safely.',
          tone: 'alert',
        },
      ],
      valid: false,
      needsPostRadarPc,
    };
  }

  const highRisk = pc >= ACTION_PC_THRESHOLD;
  const windowOpen = t <= deadline;
  const roomToWait = deadline - radar >= MIN_RADAR_DEADLINE_BUFFER_HOURS;
  const canWaitForRadar = t < radar && roomToWait;
  const fuelExhausted = fuelPct <= 0;
  const fuelLow = fuelPct <= 25;

  const checks: DecisionCheck[] = [
    {
      label: 'Risk',
      detail: highRisk
        ? `Official CDM Pc (${pc.toExponential(1)}) is at or above 10⁻⁴ threshold`
        : `Official CDM Pc (${pc.toExponential(1)}) is below 10⁻⁴ threshold`,
      tone: highRisk ? 'alert' : 'ok',
    },
    {
      label: 'Time',
      detail: windowOpen
        ? `Burn upload window is open (${Math.max(0, deadline - t).toFixed(1)} h left before hour ${deadline})`
        : `Burn upload window closed at hour ${deadline}`,
      tone: windowOpen ? 'ok' : 'alert',
    },
    {
      label: 'Radar',
      detail: afterRadar
        ? needsPostRadarPc
          ? `Hour ${radar} radar pass arrived — enter and confirm updated Pc`
          : `Fresh radar update applied (hour ${radar})`
        : roomToWait
          ? `Update at hour ${radar} leaves ${(deadline - radar).toFixed(1)} h before deadline`
          : `Update at hour ${radar} comes too late to wait for`,
      tone: afterRadar ? (needsPostRadarPc ? 'warn' : 'ok') : roomToWait ? 'warn' : 'alert',
    },
    {
      label: 'Fuel',
      detail: fuelExhausted
        ? 'No fuel remaining (0%) — avoidance burn unavailable'
        : fuelLow
          ? `${fuelPct.toFixed(0)}% remaining (low) — one burn costs ~${ONE_BURN_LIFE_MONTHS} months of mission life`
          : `${fuelPct.toFixed(0)}% remaining — one burn costs ~${ONE_BURN_LIFE_MONTHS} months of mission life`,
      tone: fuelExhausted ? 'alert' : fuelLow ? 'warn' : 'ok',
    },
    {
      label: 'Mission',
      detail: flood
        ? `Flood mapping at hour ${floodHour} may be affected by a burn`
        : 'No scheduled mapping conflict',
      tone: flood ? 'warn' : 'neutral',
    },
  ];

  if (needsPostRadarPc && windowOpen) {
    return {
      key: 'wait',
      verdict: 'Wait for radar',
      reason: `Hour ${radar} radar has passed. Enter and confirm the updated CDM Pc before making a final Move or Stay decision.`,
      checks,
      valid: true,
      needsPostRadarPc: true,
    };
  }

  if (!highRisk) {
    return {
      key: 'stay',
      verdict: 'Stay',
      reason: 'Official CDM Pc is below the 10⁻⁴ threshold. Keep monitoring for new conjunction messages.',
      checks,
      valid: true,
      needsPostRadarPc,
    };
  }

  if (!windowOpen) {
    return {
      key: 'escalate',
      verdict: 'Escalate now',
      reason: 'Risk is high and the planned upload deadline has passed. Notify flight operations immediately.',
      checks,
      valid: true,
      needsPostRadarPc,
    };
  }

  if (fuelExhausted) {
    return {
      key: 'escalate',
      verdict: 'Escalate now',
      reason: 'Risk is high, but fuel is exhausted (0%). Notify flight operations immediately.',
      checks,
      valid: true,
      needsPostRadarPc,
    };
  }

  if (canWaitForRadar) {
    return {
      key: 'wait',
      verdict: 'Wait for radar',
      reason: `Check again at hour ${radar}. At least ${MIN_RADAR_DEADLINE_BUFFER_HOURS} hours remain to upload before hour ${deadline}.`,
      checks,
      valid: true,
      needsPostRadarPc,
    };
  }

  const burnHint =
    typeof input.smallestSafeBurnCmS === 'number' && Number.isFinite(input.smallestSafeBurnCmS)
      ? ` Smallest safe burn: ${input.smallestSafeBurnCmS.toFixed(2)} cm/s.`
      : '';

  return {
    key: 'move',
    verdict: 'Move',
    reason: `Upload the avoidance burn before hour ${deadline} (~${ONE_BURN_LIFE_MONTHS} months of mission life).${burnHint}${flood ? ` Warn the flood mapping team (hour ${floodHour}).` : ''}`,
    checks,
    valid: true,
    needsPostRadarPc,
  };
}

export function formatTimelineStatus(tHours: number, radarHour: number, deadlineHour: number): string {
  const remaining = Math.max(0, CONJUNCTION_HOUR - tHours).toFixed(1);
  const phase =
    tHours < radarHour
      ? 'Waiting for fresh radar.'
      : tHours <= deadlineHour
        ? 'Radar is in; a burn can still be uploaded.'
        : 'The upload deadline has passed.';
  return `Hour ${tHours.toFixed(1)}. ${remaining} h to closest approach. ${phase}`;
}

export function formatElapsedClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export interface TimelineMark {
  hour: number;
  label: string;
  pct: number;
}

export function buildTimelineMarks(
  radarHour: number,
  deadlineHour: number,
  floodHour = DEFAULT_FLOOD_HOUR
): TimelineMark[] {
  return [
    { hour: 0, label: 'Alert', pct: 0 },
    { hour: clampHour(radarHour), label: 'Radar', pct: (clampHour(radarHour) / CONJUNCTION_HOUR) * 100 },
    { hour: clampHour(deadlineHour), label: 'Upload deadline', pct: (clampHour(deadlineHour) / CONJUNCTION_HOUR) * 100 },
    { hour: clampHour(floodHour), label: 'Flood mapping', pct: (clampHour(floodHour) / CONJUNCTION_HOUR) * 100 },
    { hour: CONJUNCTION_HOUR, label: 'Closest approach', pct: 100 },
  ];
}

export function clampPitch(pitch: number, min = -1.35, max = 1.35): number {
  return Math.max(min, Math.min(max, pitch));
}

export function clampZoom(zoom: number, min = 0.52, max = 2.1): number {
  return Math.max(min, Math.min(max, zoom));
}

export const SPEED_MIN_NONZERO = 0.001;
export const SPEED_MAX = 4;

export const SPEED_PRESETS = [
  { label: '0.005×', value: 0.005 },
  { label: '0.02×', value: 0.02 },
  { label: '0.1×', value: 0.1 },
  { label: '0.5×', value: 0.5 },
  { label: '1×', value: 1 },
  { label: '3×', value: 3 },
] as const;

/**
 * Maps linear slider position [0..100] to logarithmic speed multiplier:
 * 0 -> 0 (frozen), 1 -> 0.001x (ultra-slow), ~83 -> 1.0x, 100 -> 4.0x.
 */
export function sliderToSpeed(sliderPos: number): number {
  const clamped = Math.max(0, Math.min(100, sliderPos));
  if (clamped <= 0) return 0;
  const t = (clamped - 1) / 99;
  const logMin = Math.log10(SPEED_MIN_NONZERO);
  const logMax = Math.log10(SPEED_MAX);
  const raw = Math.pow(10, logMin + t * (logMax - logMin));
  if (raw < 0.01) return Number(raw.toFixed(4));
  if (raw < 0.1) return Number(raw.toFixed(3));
  return Number(raw.toFixed(2));
}

export function speedToSlider(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  const clamped = Math.max(SPEED_MIN_NONZERO, Math.min(SPEED_MAX, speed));
  const logMin = Math.log10(SPEED_MIN_NONZERO);
  const logMax = Math.log10(SPEED_MAX);
  const t = (Math.log10(clamped) - logMin) / (logMax - logMin);
  return Math.round(1 + t * 99);
}

export function formatSpeedLabel(speed: number): string {
  if (!Number.isFinite(speed) || speed <= 0) return '0× (paused)';
  if (speed < 0.01) return `${speed.toFixed(4)}×`;
  if (speed < 0.1) return `${speed.toFixed(3)}×`;
  if (speed < 1) return `${speed.toFixed(2)}×`;
  return `${speed.toFixed(speed % 1 === 0 ? 0 : 1)}×`;
}

export type AppPage =
  | 'homepage'
  | 'alerts'
  | 'dashboard'
  | 'satellites'
  | 'tracking'
  | 'debris-sim'
  | 'analytics';

export type NavTarget = AppPage;

export interface ParsedRoute {
  page: AppPage;
  nav: NavTarget;
}

export function parseHashRoute(hash: string): ParsedRoute {
  const cleaned = hash.replace(/^#\/?/, '').trim().toLowerCase();
  switch (cleaned) {
    case 'alerts':
      return { page: 'alerts', nav: 'alerts' };
    case 'dashboard':
      return { page: 'dashboard', nav: 'dashboard' };
    case 'satellites':
      return { page: 'satellites', nav: 'satellites' };
    case 'tracking':
    case 'live-tracking':
      return { page: 'tracking', nav: 'tracking' };
    case 'debris-sim':
    case 'debris-simulation':
      return { page: 'debris-sim', nav: 'debris-sim' };
    case 'analytics':
    case 'data-analytics':
      return { page: 'analytics', nav: 'analytics' };
    case 'team':
    case 'homepage':
    default:
      return { page: 'homepage', nav: 'homepage' };
  }
}

export function routeToHash(nav: NavTarget): string {
  switch (nav) {
    case 'homepage':
      return '#/team';
    case 'alerts':
      return '#/alerts';
    case 'dashboard':
      return '#/dashboard';
    case 'satellites':
      return '#/satellites';
    case 'tracking':
      return '#/tracking';
    case 'debris-sim':
      return '#/debris-simulation';
    case 'analytics':
      return '#/analytics';
  }
}

/**
 * Returns 1 when Pc is valid and at or above the 10^-4 action threshold, otherwise 0.
 */
export function getAlertBadgeCount(pcRaw: string): number {
  const trimmed = pcRaw.trim();
  if (trimmed === '') return 0;
  const pc = Number(trimmed);
  if (!Number.isFinite(pc) || pc < 0 || pc > 1) return 0;
  return pc >= ACTION_PC_THRESHOLD ? 1 : 0;
}

export interface ChartPoint {
  x: number;
  pc: number;
}

export function buildPcVsMissSeries(sigmaM: number, steps = 40): ChartPoint[] {
  const pts: ChartPoint[] = [];
  const maxMiss = 2000;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * maxMiss;
    pts.push({ x, pc: estimateCollisionProbability(x, sigmaM).pc });
  }
  return pts;
}

export function buildPcVsSigmaSeries(missDistanceM: number, steps = 40): ChartPoint[] {
  const pts: ChartPoint[] = [];
  const minSigma = 20;
  const maxSigma = 1500;
  for (let i = 0; i <= steps; i++) {
    const x = minSigma + (i / steps) * (maxSigma - minSigma);
    pts.push({ x, pc: estimateCollisionProbability(missDistanceM, x).pc });
  }
  return pts;
}

export interface MissionRecord {
  id: string;
  name: string;
  date: string;
  notes: string;
}

