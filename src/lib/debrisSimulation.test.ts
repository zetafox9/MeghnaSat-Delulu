import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEBRIS_SIM_ITEMS,
  LEO_ORBITAL_SPEED_MAX_KMS,
  SAT_COLLAPSE_SEC,
  SIM_ATMOSPHERE_RADIUS,
  SIM_TOTAL_DURATION_SEC,
  computeDebrisSpeedTelemetry,
  dist3,
  evaluateDebrisSnapshot,
  getDebrisPositionAt,
  getSimSatelliteNextPos,
  getSimSatellitePos,
  len3,
} from './debrisSimulation';
import { BASE_ORBIT_RADIUS, BURN_ORBIT_RADIUS } from './orbital';

test('Debris simulation defines 7 debris pieces with 1 conjunction object (SL-16 DEB) and 6 flyby misses', () => {
  assert.equal(DEBRIS_SIM_ITEMS.length, 7);
  const hits = DEBRIS_SIM_ITEMS.filter((d) => d.hitsSatellite);
  const misses = DEBRIS_SIM_ITEMS.filter((d) => !d.hitsSatellite);
  assert.equal(hits.length, 1);
  assert.equal(misses.length, 6);
  assert.equal(hits[0].displayName, 'SL-16 DEB');
  assert.equal(hits[0].satHitSec, SAT_COLLAPSE_SEC);
});

test('getSimSatellitePos and getSimSatelliteNextPos keep moving past 5.2 s until SIM_TOTAL_DURATION_SEC', () => {
  const at52 = getSimSatellitePos(SAT_COLLAPSE_SEC);
  const at90 = getSimSatellitePos(9.0);
  const atEnd = getSimSatellitePos(SIM_TOTAL_DURATION_SEC);
  const pastEnd = getSimSatellitePos(SIM_TOTAL_DURATION_SEC + 5);
  assert.ok(dist3(at52, at90) > 0.2, 'Satellite must continue moving after 5.2 s');
  assert.ok(dist3(at90, atEnd) > 0.2, 'Satellite must continue moving until SIM_TOTAL_DURATION_SEC');
  assert.ok(dist3(atEnd, pastEnd) < 1e-9, 'Satellite clamps at SIM_TOTAL_DURATION_SEC');

  const nextAt52 = getSimSatelliteNextPos(SAT_COLLAPSE_SEC);
  const nextAt90 = getSimSatelliteNextPos(9.0);
  assert.ok(dist3(nextAt52, nextAt90) > 0.2, 'Next look-target must continue moving after 5.2 s');
});

test('Zero debris hit Earth — all 7 stay safely above the atmosphere boundary throughout', () => {
  for (const item of DEBRIS_SIM_ITEMS) {
    let minR = Infinity;
    for (let t = 0; t <= SIM_TOTAL_DURATION_SEC; t += 0.05) {
      const r = len3(getDebrisPositionAt(item, t, item.hitsSatellite ? 'close' : 'hit'));
      if (r < minR) minR = r;
    }
    assert.ok(
      minR > SIM_ATMOSPHERE_RADIUS,
      `${item.displayName} must stay above atmosphere (${SIM_ATMOSPHERE_RADIUS} R⊕), got minR=${minR.toFixed(3)}`
    );
  }
});

test('SL-16 DEB intersects in hit mode and passes smoothly with no touch in close and far modes', () => {
  const sl16 = DEBRIS_SIM_ITEMS.find((d) => d.hitsSatellite)!;
  const satPos = getSimSatellitePos(SAT_COLLAPSE_SEC);
  const debHitPos = getDebrisPositionAt(sl16, SAT_COLLAPSE_SEC, 'hit');
  assert.ok(Math.abs(len3(satPos) - BASE_ORBIT_RADIUS) < 1e-6);
  assert.ok(dist3(satPos, debHitPos) < 1e-5);

  let minCloseDist = Infinity;
  let minFarDist = Infinity;
  for (let t = 0; t <= SIM_TOTAL_DURATION_SEC; t += 0.05) {
    const dc = dist3(getDebrisPositionAt(sl16, t, 'close'), getSimSatellitePos(t, BASE_ORBIT_RADIUS));
    const df = dist3(getDebrisPositionAt(sl16, t, 'far'), getSimSatellitePos(t, BURN_ORBIT_RADIUS));
    if (dc < minCloseDist) minCloseDist = dc;
    if (df < minFarDist) minFarDist = df;
  }
  assert.ok(minCloseDist > 0.15, `close pass must never touch (minCloseDist=${minCloseDist.toFixed(3)})`);
  assert.ok(minFarDist > minCloseDist + 0.2, `far pass (${minFarDist.toFixed(3)}) must clear close pass (${minCloseDist.toFixed(3)})`);

  const closeSnap = evaluateDebrisSnapshot(sl16, SAT_COLLAPSE_SEC + 0.35, 'close');
  assert.equal(closeSnap.satHitActive, false);
  assert.notEqual(closeSnap.phase, 'impacted_sat');

  for (const item of DEBRIS_SIM_ITEMS) {
    if (item.hitsSatellite) continue;
    let minDist = Infinity;
    for (let t = 0; t <= SAT_COLLAPSE_SEC; t += 0.05) {
      const d = dist3(getDebrisPositionAt(item, t), getSimSatellitePos(t));
      if (d < minDist) minDist = d;
    }
    assert.ok(minDist > 0.25, `${item.id} must visibly miss the satellite (minDist=${minDist.toFixed(3)})`);
  }
});

test('evaluateDebrisSnapshot transitions cleanly into impacted_sat at SAT_COLLAPSE_SEC only in hit mode', () => {
  const hitter = DEBRIS_SIM_ITEMS.find((d) => d.hitsSatellite)!;
  const early = evaluateDebrisSnapshot(hitter, 0.2, 'hit');
  assert.equal(early.phase, 'approaching');
  assert.equal(early.satHitActive, false);

  const postSat = evaluateDebrisSnapshot(hitter, SAT_COLLAPSE_SEC + 0.35, 'hit');
  assert.equal(postSat.satHitActive, true);
  assert.equal(postSat.phase, 'impacted_sat');
  assert.ok(postSat.satHitAge >= 0.34);
});

test('computeDebrisSpeedTelemetry stays at or below realistic LEO speed (7.6 km/s) without invented post-impact speed', () => {
  for (const item of DEBRIS_SIM_ITEMS) {
    assert.ok(item.baseSpeedKms <= LEO_ORBITAL_SPEED_MAX_KMS);
    assert.equal('postImpactSpeedKms' in item, false);
    assert.equal('deltaVLossKms' in item, false);
    for (let t = 0; t <= SIM_TOTAL_DURATION_SEC; t += 1.2) {
      const tel = computeDebrisSpeedTelemetry(item, t);
      assert.ok(
        tel.currentSpeedKms <= LEO_ORBITAL_SPEED_MAX_KMS,
        `${item.displayName} speed ${tel.currentSpeedKms} exceeds ${LEO_ORBITAL_SPEED_MAX_KMS} km/s`
      );
      assert.equal(tel.currentSpeedKmh, Math.round(tel.currentSpeedKms * 3600));
      assert.equal('postImpactSpeedKms' in tel, false);
      assert.equal('deltaVLossKms' in tel, false);
      assert.equal('preImpactSpeedKms' in tel, false);
    }
  }
});
