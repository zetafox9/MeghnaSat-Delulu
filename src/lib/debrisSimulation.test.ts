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
  getSimSatellitePos,
  len3,
} from './debrisSimulation';
import { BASE_ORBIT_RADIUS, BURN_ORBIT_RADIUS } from './orbital';

test('Debris simulation defines 7 debris pieces with 1 conjunction object and 6 flyby misses', () => {
  assert.equal(DEBRIS_SIM_ITEMS.length, 7);
  const hits = DEBRIS_SIM_ITEMS.filter((d) => d.hitsSatellite);
  const misses = DEBRIS_SIM_ITEMS.filter((d) => !d.hitsSatellite);
  assert.equal(hits.length, 1);
  assert.equal(misses.length, 6);
  assert.equal(hits[0].satHitSec, SAT_COLLAPSE_SEC);
});

test('Zero debris hit Earth — all 7 stay safely above the atmosphere boundary throughout', () => {
  for (const item of DEBRIS_SIM_ITEMS) {
    let minR = Infinity;
    for (let t = 0; t <= SIM_TOTAL_DURATION_SEC; t += 0.05) {
      const r = len3(getDebrisPositionAt(item, t));
      if (r < minR) minR = r;
    }
    assert.ok(
      minR > SIM_ATMOSPHERE_RADIUS,
      `${item.id} must stay above atmosphere (${SIM_ATMOSPHERE_RADIUS} R⊕), got minR=${minR.toFixed(3)}`
    );
  }
});

test('DEB-02 intersects unburned Meghna-Sat 1 and clearly misses when orbit is raised (Move)', () => {
  for (const item of DEBRIS_SIM_ITEMS) {
    if (item.hitsSatellite && item.satHitSec !== null) {
      const satPos = getSimSatellitePos(item.satHitSec);
      const debPos = getDebrisPositionAt(item, item.satHitSec);
      assert.ok(
        Math.abs(len3(satPos) - BASE_ORBIT_RADIUS) < 1e-6,
        'Satellite stays on Live Tracking orbit radius'
      );
      assert.ok(
        dist3(satPos, debPos) < 1e-5,
        `${item.id} must intersect unburned Meghna-Sat 1 precisely at satHitSec=${item.satHitSec}`
      );
      const movedSatPos = getSimSatellitePos(item.satHitSec, BURN_ORBIT_RADIUS);
      assert.ok(
        dist3(movedSatPos, debPos) > 0.1,
        'Avoidance burn raises orbit so DEB-02 clearly misses'
      );
    } else {
      let minDist = Infinity;
      for (let t = 0; t <= SAT_COLLAPSE_SEC; t += 0.05) {
        const d = dist3(getDebrisPositionAt(item, t), getSimSatellitePos(t));
        if (d < minDist) minDist = d;
      }
      assert.ok(
        minDist > 0.25,
        `${item.id} must visibly miss the satellite (minDist=${minDist.toFixed(3)})`
      );
    }
  }
});

test('evaluateDebrisSnapshot transitions cleanly into impacted_sat at SAT_COLLAPSE_SEC', () => {
  const hitter = DEBRIS_SIM_ITEMS.find((d) => d.hitsSatellite)!;
  const early = evaluateDebrisSnapshot(hitter, 0.2);
  assert.equal(early.phase, 'approaching');
  assert.equal(early.satHitActive, false);

  const postSat = evaluateDebrisSnapshot(hitter, SAT_COLLAPSE_SEC + 0.35);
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
        `${item.id} speed ${tel.currentSpeedKms} exceeds ${LEO_ORBITAL_SPEED_MAX_KMS} km/s`
      );
      assert.equal(tel.currentSpeedKmh, Math.round(tel.currentSpeedKms * 3600));
      assert.equal('postImpactSpeedKms' in tel, false);
      assert.equal('deltaVLossKms' in tel, false);
      assert.equal('preImpactSpeedKms' in tel, false);
    }
  }
});
