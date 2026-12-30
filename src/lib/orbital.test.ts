import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONJUNCTION_POINT,
  DEFAULT_CDM_PC_RAW,
  DEFAULT_DEADLINE_HOUR,
  DEFAULT_FLOOD_HOUR,
  DEFAULT_FUEL_PCT,
  DEFAULT_MISS_DISTANCE_M,
  DEFAULT_RADAR_HOUR,
  DEFAULT_UNCERTAINTY_M,
  SAT_TANGENT,
  DEB_TANGENT,
  BASE_ORBIT_RADIUS,
  MIN_ENCOUNTER_SEPARATION,
  clampHour,
  computeAvoidanceBurn,
  computeEffectiveUncertaintyM,
  computeEncounterOverlapState,
  computeOrbitPoint,
  estimateCollisionProbability,
  evaluateDecision,
  findSmallestSafeBurn,
  formatElapsedClock,
  formatHitsPerTenThousand,
  formatTimelineStatus,
  vecFromLonLat,
  buildTimelineMarks,
  sliderToSpeed,
  speedToSlider,
  formatSpeedLabel,
  parseHashRoute,
  routeToHash,
  getAlertBadgeCount,
  buildPcVsMissSeries,
  buildPcVsSigmaSeries,
} from './orbital';

test('official CDM-2026-884 defaults match specification', () => {
  assert.equal(DEFAULT_MISS_DISTANCE_M, 420);
  assert.equal(DEFAULT_UNCERTAINTY_M, 650);
  assert.equal(DEFAULT_CDM_PC_RAW, '0.00085');
  assert.equal(DEFAULT_RADAR_HOUR, 5);
  assert.equal(DEFAULT_DEADLINE_HOUR, 14);
  assert.equal(DEFAULT_FUEL_PCT, 18);
  assert.equal(DEFAULT_FLOOD_HOUR, 18);
});

test('vecFromLonLat matches Three.js SphereGeometry UV orientation', () => {
  const prime = vecFromLonLat(0, 0, 1);
  assert.ok(Math.abs(prime[0] - 1) < 1e-9);
  assert.ok(Math.abs(prime[1]) < 1e-9);
  assert.ok(Math.abs(prime[2]) < 1e-9);

  const east90 = vecFromLonLat(90, 0, 1);
  assert.ok(Math.abs(east90[0]) < 1e-9);
  assert.ok(Math.abs(east90[1]) < 1e-9);
  assert.ok(Math.abs(east90[2] - -1) < 1e-9);

  const northPole = vecFromLonLat(0, 90, 2);
  assert.ok(Math.abs(northPole[1] - 2) < 1e-9);
});

test('clampHour keeps values within 0..26', () => {
  assert.equal(clampHour(-5), 0);
  assert.equal(clampHour(0), 0);
  assert.equal(clampHour(12.5), 12.5);
  assert.equal(clampHour(26), 26);
  assert.equal(clampHour(40), 26);
  assert.equal(clampHour(NaN), 0);
});

test('computeOrbitPoint preserves radius and converges at t = 26 hours', () => {
  const satAt26 = computeOrbitPoint(26, SAT_TANGENT, 1.59, BASE_ORBIT_RADIUS);
  const debAt26 = computeOrbitPoint(26, DEB_TANGENT, 1.62, BASE_ORBIT_RADIUS);

  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(satAt26[i] - CONJUNCTION_POINT[i] * BASE_ORBIT_RADIUS) < 1e-9);
    assert.ok(Math.abs(debAt26[i] - CONJUNCTION_POINT[i] * BASE_ORBIT_RADIUS) < 1e-9);
  }

  const satMid = computeOrbitPoint(12.3, SAT_TANGENT, 1.59, BASE_ORBIT_RADIUS);
  const r = Math.hypot(satMid[0], satMid[1], satMid[2]);
  assert.ok(Math.abs(r - BASE_ORBIT_RADIUS) < 1e-9);
});

test('estimateCollisionProbability and formatHitsPerTenThousand handle low probabilities honestly', () => {
  const def = estimateCollisionProbability(420, 650);
  assert.equal(def.aboveThreshold, false);
  assert.ok(def.pc > 5e-5 && def.pc < 1e-4);

  const high = estimateCollisionProbability(420, 300);
  assert.equal(high.aboveThreshold, true);
  assert.ok(high.pc > 1.8e-4 && high.pc < 2.5e-4);
  assert.ok(formatHitsPerTenThousand(high.pc).startsWith('About '));

  const far = estimateCollisionProbability(2000, 650);
  assert.equal(far.aboveThreshold, false);
  assert.equal(formatHitsPerTenThousand(far.pc), 'Fewer than 1 of 10,000');

  const direct = estimateCollisionProbability(0, 2);
  assert.ok(direct.pc <= 1 && direct.pc > 0.99);
});

test('evaluateDecision covers all 5 checks, invalid/empty Pc, post-radar prompt, and fuel exhaustion', () => {
  const empty = evaluateDecision({
    pcRaw: '',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 0,
    floodMapping: true,
  });
  assert.equal(empty.valid, false);
  assert.equal(empty.key, 'invalid');
  assert.equal(empty.verdict, 'Check the Pc');

  const invalid = evaluateDecision({
    pcRaw: '1.5',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 0,
    floodMapping: true,
  });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.key, 'invalid');
  assert.equal(invalid.verdict, 'Check the Pc');

  const stay = evaluateDecision({
    pcRaw: '0.00005',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 0,
    floodMapping: true,
  });
  assert.equal(stay.key, 'stay');
  assert.equal(stay.verdict, 'Stay');
  assert.deepEqual(
    stay.checks.map((c) => c.label),
    ['Risk', 'Time', 'Radar', 'Fuel', 'Mission']
  );

  const wait = evaluateDecision({
    pcRaw: '0.00085',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 2,
    floodMapping: true,
    fuelPct: 18,
    floodHour: 18,
  });
  assert.equal(wait.key, 'wait');
  assert.equal(wait.verdict, 'Wait for radar');

  const postRadarNeedsConfirm = evaluateDecision({
    pcRaw: '0.00085',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 6,
    floodMapping: true,
    updatedPcConfirmed: false,
  });
  assert.equal(postRadarNeedsConfirm.key, 'wait');
  assert.equal(postRadarNeedsConfirm.needsPostRadarPc, true);

  const moveFlood = evaluateDecision({
    pcRaw: '0.00085',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 6,
    floodMapping: true,
    floodHour: 18,
    fuelPct: 18,
    updatedPcConfirmed: true,
    smallestSafeBurnCmS: 1.03,
  });
  assert.equal(moveFlood.key, 'move');
  assert.ok(moveFlood.reason.includes('Warn the flood mapping team'));
  assert.ok(moveFlood.reason.includes('1.03 cm/s'));

  const exhaustedFuel = evaluateDecision({
    pcRaw: '0.00085',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 6,
    floodMapping: false,
    fuelPct: 0,
    updatedPcConfirmed: true,
  });
  assert.equal(exhaustedFuel.key, 'escalate');
  assert.equal(exhaustedFuel.verdict, 'Escalate now');

  const escalate = evaluateDecision({
    pcRaw: '0.00085',
    radarHour: 5,
    deadlineHour: 14,
    currentHour: 15,
    floodMapping: true,
    updatedPcConfirmed: true,
  });
  assert.equal(escalate.key, 'escalate');
  assert.equal(escalate.verdict, 'Escalate now');
});

test('formatElapsedClock and timeline helpers format reliably', () => {
  assert.equal(formatElapsedClock(0), '0:00');
  assert.equal(formatElapsedClock(65.9), '1:05');
  assert.equal(formatElapsedClock(754), '12:34');

  const status = formatTimelineStatus(3, 5, 14);
  assert.ok(status.includes('Hour 3.0.'));
  assert.ok(status.includes('23.0 h to closest approach.'));
  assert.ok(status.includes('Waiting for fresh radar.'));

  const marks = buildTimelineMarks(5, 14, 18);
  assert.equal(marks.length, 5);
  assert.equal(marks[0].pct, 0);
  assert.equal(marks[3].hour, 18);
  assert.equal(marks[4].pct, 100);
});

test('logarithmic satellite speed helpers cover frozen, ultra-slow, normal, and fast rates', () => {
  assert.equal(sliderToSpeed(0), 0);
  assert.equal(speedToSlider(0), 0);
  assert.equal(sliderToSpeed(1), 0.001);
  assert.equal(sliderToSpeed(100), 4);
  assert.ok(sliderToSpeed(25) < 0.01 && sliderToSpeed(25) > 0.004);
  assert.ok(sliderToSpeed(55) > 0.04 && sliderToSpeed(55) < 0.15);

  const slider1x = speedToSlider(1);
  assert.ok(sliderToSpeed(slider1x) >= 0.9 && sliderToSpeed(slider1x) <= 1.1);

  assert.equal(formatSpeedLabel(0), '0× (paused)');
  assert.equal(formatSpeedLabel(0.0025), '0.0025×');
  assert.equal(formatSpeedLabel(0.05), '0.050×');
  assert.equal(formatSpeedLabel(0.5), '0.50×');
  assert.equal(formatSpeedLabel(1), '1×');
});

test('parseHashRoute and routeToHash map all 7 navigation destinations including alerts', () => {
  assert.deepEqual(parseHashRoute(''), { page: 'homepage', nav: 'homepage' });
  assert.deepEqual(parseHashRoute('#/'), { page: 'homepage', nav: 'homepage' });
  assert.deepEqual(parseHashRoute('#/homepage'), { page: 'homepage', nav: 'homepage' });
  assert.deepEqual(parseHashRoute('#/team'), { page: 'homepage', nav: 'homepage' });
  assert.deepEqual(parseHashRoute('#/alerts'), { page: 'alerts', nav: 'alerts' });
  assert.deepEqual(parseHashRoute('#/dashboard'), { page: 'dashboard', nav: 'dashboard' });
  assert.deepEqual(parseHashRoute('#/satellites'), { page: 'satellites', nav: 'satellites' });
  assert.deepEqual(parseHashRoute('#/tracking'), { page: 'tracking', nav: 'tracking' });
  assert.deepEqual(parseHashRoute('#/live-tracking'), { page: 'tracking', nav: 'tracking' });
  assert.deepEqual(parseHashRoute('#/debris-sim'), { page: 'debris-sim', nav: 'debris-sim' });
  assert.deepEqual(parseHashRoute('#/debris-simulation'), { page: 'debris-sim', nav: 'debris-sim' });
  assert.deepEqual(parseHashRoute('#/analytics'), { page: 'analytics', nav: 'analytics' });
  assert.deepEqual(parseHashRoute('#/unknown'), { page: 'homepage', nav: 'homepage' });

  assert.equal(routeToHash('homepage'), '#/team');
  assert.equal(routeToHash('alerts'), '#/alerts');
  assert.equal(routeToHash('dashboard'), '#/dashboard');
  assert.equal(routeToHash('satellites'), '#/satellites');
  assert.equal(routeToHash('tracking'), '#/tracking');
  assert.equal(routeToHash('debris-sim'), '#/debris-simulation');
  assert.equal(routeToHash('analytics'), '#/analytics');
});

test('getAlertBadgeCount returns 1 when Pc >= 1e-4 and 0 for low/empty/invalid', () => {
  assert.equal(getAlertBadgeCount('0.00005'), 0);
  assert.equal(getAlertBadgeCount('0.000099'), 0);
  assert.equal(getAlertBadgeCount('0.0001'), 1);
  assert.equal(getAlertBadgeCount('0.00085'), 1);
  assert.equal(getAlertBadgeCount(''), 0);
  assert.equal(getAlertBadgeCount('   '), 0);
  assert.equal(getAlertBadgeCount('abc'), 0);
  assert.equal(getAlertBadgeCount('2.0'), 0);
});

test('chart series builders use estimateCollisionProbability across expected ranges', () => {
  const missSeries = buildPcVsMissSeries(650, 20);
  assert.equal(missSeries.length, 21);
  assert.equal(missSeries[0].x, 0);
  assert.equal(missSeries[20].x, 2000);
  assert.ok(missSeries[0].pc > missSeries[20].pc);

  const sigmaSeries = buildPcVsSigmaSeries(420, 20);
  assert.equal(sigmaSeries.length, 21);
  assert.equal(sigmaSeries[0].x, 20);
  assert.equal(sigmaSeries[20].x, 1500);
  assert.equal(
    sigmaSeries[0].pc,
    estimateCollisionProbability(420, 20).pc
  );
});

test('computeEncounterOverlapState increases invisible overlap when uncertainty exceeds miss distance while keeping cores separated', () => {
  const lowRisk = computeEncounterOverlapState(1600, 150);
  const medium = computeEncounterOverlapState(420, 650);
  const highOverlap = computeEncounterOverlapState(0, 1500);

  assert.equal(lowRisk.uncertaintyExceedsMiss, false);
  assert.equal(lowRisk.overlapStrength, 0);
  assert.equal(medium.uncertaintyExceedsMiss, true);
  assert.ok(medium.overlapStrength > lowRisk.overlapStrength);
  assert.ok(highOverlap.overlapStrength > medium.overlapStrength);
  assert.ok(highOverlap.overlapStrength === 1);

  for (const st of [lowRisk, medium, highOverlap]) {
    assert.ok(st.targetCenterGap >= MIN_ENCOUNTER_SEPARATION);
  }
  assert.ok(
    medium.debrisShellRadius + medium.satShellRadius > medium.targetCenterGap,
    'Translucent uncertainty shells overlap invisibly when sigma > miss'
  );
  assert.ok(
    lowRisk.debrisShellRadius + lowRisk.satShellRadius < lowRisk.targetCenterGap,
    'Translucent shells stay separated when miss >> sigma'
  );
});

test('computeEffectiveUncertaintyM keeps uncertainty unshrunk after radar', () => {
  assert.equal(computeEffectiveUncertaintyM(650, 0, 5), 650);
  assert.equal(computeEffectiveUncertaintyM(650, 4.9, 5), 650);
  assert.equal(computeEffectiveUncertaintyM(650, 5, 5), 650);
  assert.equal(computeEffectiveUncertaintyM(650, 12, 5), 650);
  assert.equal(computeEffectiveUncertaintyM(900, 2, 5), 900);
  assert.equal(computeEffectiveUncertaintyM(900, 8, 5), 900);
});

test('Avoidance Planner CW math matches specification (miss 420, sigma 650, Pc 0.00085)', () => {
  const b0 = computeAvoidanceBurn({
    missDistanceM: 420,
    sigmaM: 650,
    cdmPc: 0.00085,
    burnHour: 14,
    deltaVCmS: 0,
    direction: 'prograde',
  });
  assert.equal(Math.round(b0.newMissM), 420);
  assert.equal(b0.safe, false);

  const b05 = computeAvoidanceBurn({
    missDistanceM: 420,
    sigmaM: 650,
    cdmPc: 0.00085,
    burnHour: 14,
    deltaVCmS: 0.5,
    direction: 'prograde',
  });
  assert.ok(Math.abs(b05.newMissM - 777) < 2, `expected ~777 m, got ${b05.newMissM}`);
  assert.equal(b05.safe, false);

  const b2 = computeAvoidanceBurn({
    missDistanceM: 420,
    sigmaM: 650,
    cdmPc: 0.00085,
    burnHour: 14,
    deltaVCmS: 2,
    direction: 'prograde',
  });
  assert.ok(Math.abs(b2.newMissM - 2650) < 5, `expected ~2650 m, got ${b2.newMissM}`);
  assert.equal(b2.safe, true);

  const bRetro = computeAvoidanceBurn({
    missDistanceM: 420,
    sigmaM: 650,
    cdmPc: 0.00085,
    burnHour: 14,
    deltaVCmS: 2,
    direction: 'retrograde',
  });
  assert.ok(Math.abs(bRetro.newMissM - b2.newMissM) < 1e-6);
  assert.equal(Math.sign(bRetro.yM), -Math.sign(b2.yM));

  const safe14 = findSmallestSafeBurn(420, 650, 0.00085, 14, 'prograde');
  assert.ok(safe14 !== null);
  assert.ok(Math.abs(safe14.deltaVCmS - 1.03) < 0.02, `expected ~1.03, got ${safe14.deltaVCmS}`);

  const safe5 = findSmallestSafeBurn(420, 650, 0.00085, 5, 'prograde');
  assert.ok(safe5 !== null);
  assert.ok(Math.abs(safe5.deltaVCmS - 0.61) < 0.02, `expected ~0.61, got ${safe5.deltaVCmS}`);
});
