import test from 'node:test';
import assert from 'node:assert/strict';
import { computeStrokeKinematics, valueNoise1D } from '../js/kinematics.js';

function seededRand(seed = 42) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('computeStrokeKinematics produces bounded finite widths with ballistic exit taper', () => {
  const count = 20;
  const pts = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    pts[i * 2] = i * 4;
    pts[i * 2 + 1] = i * 2; // smooth down-right stroke
  }
  const widths = new Float32Array(count);
  const alphas = new Float32Array(count);
  const ink = { baseWidth: 1.65, alpha: 0.95, dryness: 0.14, pooling: 0.34, flex: 0.35 };

  const outN = computeStrokeKinematics(pts, count, widths, alphas, ink, 0.5, 1.0, seededRand(7));
  assert.equal(outN, count);

  for (let i = 0; i < count; i++) {
    assert.ok(Number.isFinite(widths[i]) && widths[i] >= 0.32 && widths[i] <= 4.0, `width[${i}] out of bounds: ${widths[i]}`);
    assert.ok(Number.isFinite(alphas[i]) && alphas[i] >= 0.18 && alphas[i] <= 1.0, `alpha[${i}] out of bounds: ${alphas[i]}`);
  }

  // Ballistic exit taper: final point must be narrower than mid-stroke average
  const midAvg = (widths[8] + widths[9] + widths[10]) / 3;
  assert.ok(widths[count - 1] < midAvg * 0.85, `expected exit taper (${widths[count - 1]}) < midAvg (${midAvg})`);
});

test('computeStrokeKinematics applies heavier pressure on downstrokes vs upstrokes and respects captured pressure', () => {
  const count = 16;
  const downPts = new Float32Array(count * 2);
  const upPts = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    downPts[i * 2] = 10;
    downPts[i * 2 + 1] = i * 3; // straight down
    upPts[i * 2] = 10;
    upPts[i * 2 + 1] = (count - 1 - i) * 3; // straight up
  }
  const wDown = new Float32Array(count);
  const aDown = new Float32Array(count);
  const wUp = new Float32Array(count);
  const aUp = new Float32Array(count);
  const ink = { baseWidth: 1.7, alpha: 0.92, dryness: 0.05, pooling: 0.4, flex: 0.65 };

  computeStrokeKinematics(downPts, count, wDown, aDown, ink, 0.6, 1.0, seededRand(99));
  computeStrokeKinematics(upPts, count, wUp, aUp, ink, 0.6, 1.0, seededRand(99));

  const meanDown = wDown.slice(4, 12).reduce((a, b) => a + b, 0) / 8;
  const meanUp = wUp.slice(4, 12).reduce((a, b) => a + b, 0) / 8;
  assert.ok(meanDown > meanUp * 1.12, `expected fountain downstroke (${meanDown}) > upstroke (${meanUp})`);

  // Captured stylus/CV pressure passthrough
  const heavyPress = new Float32Array(count).fill(1.5);
  const lightPress = new Float32Array(count).fill(0.55);
  const wHeavy = new Float32Array(count);
  const wLight = new Float32Array(count);
  computeStrokeKinematics(downPts, count, wHeavy, aDown, ink, 0.3, 1.0, seededRand(5), heavyPress);
  computeStrokeKinematics(downPts, count, wLight, aUp, ink, 0.3, 1.0, seededRand(5), lightPress);
  assert.ok(wHeavy[8] > wLight[8] * 1.5, 'captured pressure must modulate ribbon width');
});

test('valueNoise1D is deterministic, continuous, and bounded in [-1, 1]', () => {
  const a = valueNoise1D(2.35, 123);
  const b = valueNoise1D(2.35, 123);
  const c = valueNoise1D(2.36, 123);
  assert.equal(a, b);
  assert.ok(Math.abs(a - c) < 0.1, '1D noise should be smooth across small deltas');
  for (let x = -10; x < 10; x += 0.37) {
    const v = valueNoise1D(x, 777);
    assert.ok(v >= -1.0001 && v <= 1.0001);
  }
});

test('computeStrokeKinematics applies oblique fountain pen nibAngle thick/thin calligraphic modulation', () => {
  const count = 16;
  const parallelPts = new Float32Array(count * 2); // moving up-right at -38 deg (parallel to nib edge -> thin hairline)
  const perpPts = new Float32Array(count * 2);     // moving down-right at +52 deg (perpendicular to nib edge -> broad)
  const parAngle = (-38 * Math.PI) / 180;
  const perpAngle = (52 * Math.PI) / 180;
  for (let i = 0; i < count; i++) {
    parallelPts[i * 2] = 20 + Math.cos(parAngle) * i * 3;
    parallelPts[i * 2 + 1] = 80 + Math.sin(parAngle) * i * 3;
    perpPts[i * 2] = 20 + Math.cos(perpAngle) * i * 3;
    perpPts[i * 2 + 1] = 20 + Math.sin(perpAngle) * i * 3;
  }
  const wPar = new Float32Array(count);
  const aPar = new Float32Array(count);
  const wPerp = new Float32Array(count);
  const aPerp = new Float32Array(count);
  const fountainInk = {
    baseWidth: 1.76,
    alpha: 0.88,
    dryness: 0.03,
    pooling: 0.50,
    flex: 0.72,
    nibAngle: -38,
    nibContrast: 0.56,
    shading: 0.48
  };

  computeStrokeKinematics(parallelPts, count, wPar, aPar, fountainInk, 0.4, 1.0, seededRand(11));
  computeStrokeKinematics(perpPts, count, wPerp, aPerp, fountainInk, 0.4, 1.0, seededRand(11));

  const meanPar = wPar.slice(4, 11).reduce((a, b) => a + b, 0) / 7;
  const meanPerp = wPerp.slice(4, 11).reduce((a, b) => a + b, 0) / 7;
  assert.ok(
    meanPerp > meanPar * 1.9,
    `expected fountain nib perpendicular stroke (${meanPerp.toFixed(2)}) >> parallel hairline (${meanPar.toFixed(2)})`
  );
});
