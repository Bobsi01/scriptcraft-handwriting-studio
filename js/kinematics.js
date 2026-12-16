/**
 * Neuromuscular Kinematics & Variable-Width Ink Ribbon Engine (v3)
 *
 * Implements a zero-allocation approximation of Plamondon's Sigma-Lognormal
 * motor-control law and the Two-Thirds Power Law (velocity <-> curvature):
 *   - Tight curves / reversals slow down -> heavier ink pooling & wider stroke
 *   - Straight fast strokes accelerate -> thinner, slightly drier ink
 *   - Downstrokes carry natural finger-flexion pressure bias
 *   - Entry dwell & ballistic lift-off flick taper replace blunt uniform caps
 *   - Supports captured pressure [x, y, p] from stylus/Glyph Lab or CV Distance Transform
 */

// Pre-allocated typed scratch buffers (zero GC pressure inside Web Worker)
export const MAX_KIN_POINTS = 512;
export const WIDTH_BUF = new Float32Array(MAX_KIN_POINTS);
export const ALPHA_BUF = new Float32Array(MAX_KIN_POINTS);
const LEFT_X = new Float32Array(MAX_KIN_POINTS);
const LEFT_Y = new Float32Array(MAX_KIN_POINTS);
const RIGHT_X = new Float32Array(MAX_KIN_POINTS);
const RIGHT_Y = new Float32Array(MAX_KIN_POINTS);

/**
 * Deterministic smooth 1D value noise for correlated paragraph-scale
 * baseline drift, slant rhythm, and biomechanical fatigue.
 */
export function valueNoise1D(x, seed = 1337) {
  const xi = Math.floor(x);
  const xf = x - xi;
  // Quintic Hermite smoothstep
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);

  const hash = (n) => {
    let h = Math.imul(n ^ seed, 0x27d4eb2d);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = h ^ (h >>> 13);
    return ((h >>> 0) / 4294967296) * 2 - 1;
  };

  return hash(xi) * (1 - u) + hash(xi + 1) * u;
}

/**
 * Computes physically grounded per-sample stroke width and ink deposition alpha.
 *
 * @param {Float32Array} pts - Interleaved [x0, y0, x1, y1, ...]
 * @param {number} count - Number of points (<= MAX_KIN_POINTS)
 * @param {Float32Array} outWidth - Output half-widths or full widths (full px width)
 * @param {Float32Array} outAlpha - Output normalized deposition [0..1]
 * @param {object} ink - Effective ink preset ({ baseWidth, alpha, dryness, pooling, flex })
 * @param {number} pressureVar - User pressure variance slider [0..1]
 * @param {number} strokeScale - Font scale multiplier
 * @param {function} rand - Seeded PRNG
 * @param {Float32Array|null} capturedPressure - Optional per-sample normalized pressure [0.3..1.7]
 */
export function computeStrokeKinematics(
  pts,
  count,
  outWidth,
  outAlpha,
  ink,
  pressureVar,
  strokeScale,
  rand,
  capturedPressure = null
) {
  const n = Math.min(count, MAX_KIN_POINTS);
  if (n <= 0) return 0;

  const baseW = Math.max(0.45, ink.baseWidth * strokeScale);
  const flex = ink.flex ?? 0.28;
  const dryness = ink.dryness ?? 0.12;
  const baseAlpha = ink.alpha ?? 0.94;
  const hasNib = typeof ink.nibAngle === 'number';
  const nibRad = hasNib ? (ink.nibAngle * Math.PI) / 180 : 0;
  const nibCos = hasNib ? Math.cos(nibRad) : 1;
  const nibSin = hasNib ? Math.sin(nibRad) : 0;
  const nibContrast = ink.nibContrast ?? 0.54;
  const shading = ink.shading ?? 0;
  // Per-stroke hand pressure baseline (organic stroke-to-stroke variation)
  const strokePressureBias = 1.0 + (rand() - 0.5) * (0.14 + pressureVar * 0.28);

  let smoothW = baseW * strokePressureBias;
  let smoothA = baseAlpha;

  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0.5;
    const iPrev = Math.max(0, i - 1) * 2;
    const iCurr = i * 2;
    const iNext = Math.min(n - 1, i + 1) * 2;

    const dx1 = pts[iCurr] - pts[iPrev];
    const dy1 = pts[iCurr + 1] - pts[iPrev + 1];
    const dx2 = pts[iNext] - pts[iCurr];
    const dy2 = pts[iNext + 1] - pts[iCurr + 1];

    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);

    // Turning curvature proxy in [0..1]: 0 = fast straightaway, 1 = sharp cusp/reversal
    let curvature = 0;
    if (len1 > 1e-4 && len2 > 1e-4) {
      const cosTurn = Math.max(-1, Math.min(1, (dx1 * dx2 + dy1 * dy2) / (len1 * len2)));
      curvature = (1 - cosTurn) * 0.5;
    }

    // Two-Thirds Power Law proxy: longer segment spacing & lower curvature => faster pen speed
    const avgStep = (len1 + len2) * 0.5;
    const speedFactor = Math.min(1.4, avgStep / Math.max(1.2, baseW * 1.4));

    // Downstroke (dy > 0) carries stronger finger flexion pressure; fast upstrokes lighten
    const avgDx = dx1 + dx2;
    const avgDy = dy1 + dy2;
    const avgLen = Math.hypot(avgDx, avgDy) + 1e-4;
    const dirY = avgDy / avgLen; // +1 straight down, -1 straight up
    const downPressure = dirY * (0.18 + flex * 0.42) * (0.45 + pressureVar * 0.75);

    // Oblique calligraphic nib width modulation: |sin(strokeAngle - nibAngle)|
    // 0 = moving parallel to nib edge (crisp hairline), 1 = perpendicular to nib edge (broad stroke)
    let nibFactor = 1.0;
    let nibCross = 0.5;
    if (hasNib) {
      const ux = avgDx / avgLen;
      const uy = avgDy / avgLen;
      nibCross = Math.abs(ux * nibSin - uy * nibCos);
      nibFactor = (1.0 - nibContrast * 0.85) + nibCross * (nibContrast * 1.72);
    }

    // Ballistic attack (landing dwell) & release (flick lift-off taper; softer nib lift for liquid fountain ink)
    const entryEnv = u < 0.09 ? 0.76 + (u / 0.09) * 0.28 : 1.0;
    const exitFloor = shading > 0.1 ? 0.56 : 0.24;
    const exitEnv = u > 0.84 ? Math.max(exitFloor, 1.0 - ((u - 0.84) / 0.16) * (1.0 - exitFloor)) : 1.0;

    // Curvature slowing increases ink deposition & slight spread
    const curveGain = 1.0 + curvature * (0.20 + flex * 0.30) * (0.4 + pressureVar * 0.7);
    const speedThin = 1.0 - Math.max(0, speedFactor - 0.55) * (0.10 + dryness * 0.14);

    // Optional captured stylus or CV-extracted thickness multiplier
    const capP = capturedPressure ? Math.max(0.45, Math.min(1.65, capturedPressure[i] || 1.0)) : 1.0;

    // Subtle cellulose paper-tooth micro-tremor
    const toothJitter = 1.0 + (rand() - 0.5) * (0.04 + dryness * 0.16);

    const rawW =
      baseW *
      strokePressureBias *
      capP *
      nibFactor *
      entryEnv *
      exitEnv *
      curveGain *
      speedThin *
      Math.max(hasNib ? 0.78 : 0.68, 1.0 + downPressure * (hasNib ? 0.62 : 1.0)) *
      toothJitter;

    // Liquid fountain-pen dye shading: lighter on parallel hairlines, richer at broad strokes & stroke-end pool
    const nibShade = hasNib ? (nibCross - 0.45) * 0.18 : 0;
    const endPoolShade = shading > 0.05 && u > 0.72 ? ((u - 0.72) / 0.28) * shading * 0.22 : 0;

    const rawA = Math.min(
      0.99,
      Math.max(
        0.18,
        baseAlpha *
          (0.86 + curvature * 0.14 + Math.max(-0.14, downPressure * 0.55) + nibShade + endPoolShade) *
          Math.min(1.0, exitEnv * 1.15) *
          (1.0 - Math.max(0, -dirY) * dryness * 0.28)
      )
    );

    // Low-pass filter width/alpha along stroke to prevent spiky geometric artifacts
    smoothW = i === 0 ? rawW : smoothW * (hasNib ? 0.32 : 0.42) + rawW * (hasNib ? 0.68 : 0.58);
    smoothA = i === 0 ? rawA : smoothA * 0.45 + rawA * 0.55;

    outWidth[i] = Math.max(0.32, Math.min(baseW * (hasNib ? 2.45 : 2.15), smoothW));
    outAlpha[i] = smoothA;
  }

  return n;
}

/**
 * Emits a closed variable-width ink ribbon polygon into batched Path2D layers.
 * Splits light / medium / firm core density while adding subtle capillary wicking,
 * downstroke pressure accents, and ballpoint/pencil dry-spot micro-skips.
 */
export function emitKinematicRibbon(
  batch,
  pts,
  count,
  widths,
  alphas,
  ink,
  rand,
  pressureVar = 0.42,
  strokePass = 0
) {
  if (count < 2) return;

  // Compute clamped unit normals and left/right ribbon offset vertices
  for (let i = 0; i < count; i++) {
    const iPrev = Math.max(0, i - 1) * 2;
    const iNext = Math.min(count - 1, i + 1) * 2;
    let tx = pts[iNext] - pts[iPrev];
    let ty = pts[iNext + 1] - pts[iPrev + 1];
    let tLen = Math.hypot(tx, ty);
    if (tLen < 1e-4) {
      tx = 1;
      ty = 0;
      tLen = 1;
    }
    // Perpendicular unit normal
    const nx = -ty / tLen;
    const ny = tx / tLen;
    const hw = widths[i] * 0.5;

    const px = pts[i * 2];
    const py = pts[i * 2 + 1];
    LEFT_X[i] = px + nx * hw;
    LEFT_Y[i] = py + ny * hw;
    RIGHT_X[i] = px - nx * hw;
    RIGHT_Y[i] = py - ny * hw;
  }

  // Pick overall density tier AND alternating overlap pass so crossing strokes
  // (e.g. 't' crossbar over stem, 'x', 'a'/'d' bowl-stem joins) naturally darken like real layered ink!
  let alphaSum = 0;
  for (let i = 0; i < count; i++) alphaSum += alphas[i];
  const avgAlpha = alphaSum / count;
  const usePassB = strokePass % 2 === 1 && batch.ribbonMedB && batch.ribbonFirmB;
  const targetFill =
    avgAlpha < ink.alpha * 0.87
      ? batch.ribbonLight
      : avgAlpha > ink.alpha * 0.96
      ? (usePassB ? batch.ribbonFirmB : batch.ribbonFirm)
      : (usePassB ? batch.ribbonMedB : batch.ribbonMed);

  // Build closed polygon: forward along LEFT edge -> rounded end -> backward along RIGHT edge
  targetFill.moveTo(LEFT_X[0], LEFT_Y[0]);
  for (let i = 1; i < count; i++) {
    targetFill.lineTo(LEFT_X[i], LEFT_Y[i]);
  }

  // Small tangent cap at stroke tip so tapered ends look rounded, never chiseled
  const last = count - 1;
  const endTx = pts[last * 2] - pts[(last - 1) * 2];
  const endTy = pts[last * 2 + 1] - pts[(last - 1) * 2 + 1];
  const endLen = Math.hypot(endTx, endTy) || 1;
  const capEnd = widths[last] * 0.38;
  targetFill.lineTo(
    pts[last * 2] + (endTx / endLen) * capEnd,
    pts[last * 2 + 1] + (endTy / endLen) * capEnd
  );

  for (let i = last; i >= 0; i--) {
    targetFill.lineTo(RIGHT_X[i], RIGHT_Y[i]);
  }

  // Rounded landing cap at stroke start
  const startTx = pts[0] - pts[2];
  const startTy = pts[1] - pts[3];
  const startLen = Math.hypot(startTx, startTy) || 1;
  const capStart = widths[0] * 0.42;
  targetFill.lineTo(
    pts[0] + (startTx / startLen) * capStart,
    pts[1] + (startTy / startLen) * capStart
  );
  targetFill.closePath();

  // Capillary cellulose wicking halo (gel & fountain pens feather subtly into paper fibers)
  const wicking = ink.wicking ?? 0;
  if (wicking > 0.04 && batch.wickHalo) {
    batch.wickHalo.moveTo(pts[0], pts[1]);
    for (let i = 1; i < count; i++) {
      batch.wickHalo.lineTo(pts[i * 2], pts[i * 2 + 1]);
    }
  }

  // Fountain pen liquid-dye shading & stroke-end meniscus pooling
  const shading = ink.shading ?? 0;
  if (shading > 0.05 && batch.shading && count >= 3) {
    const shadeStart = Math.max(0, Math.floor(count * 0.70));
    if (last > shadeStart) {
      batch.shading.moveTo(LEFT_X[shadeStart], LEFT_Y[shadeStart]);
      for (let i = shadeStart + 1; i <= last; i++) {
        batch.shading.lineTo(LEFT_X[i], LEFT_Y[i]);
      }
      batch.shading.lineTo(
        pts[last * 2] + (endTx / endLen) * capEnd,
        pts[last * 2 + 1] + (endTy / endLen) * capEnd
      );
      for (let i = last; i >= shadeStart; i--) {
        batch.shading.lineTo(RIGHT_X[i], RIGHT_Y[i]);
      }
      batch.shading.closePath();
    }
  }

  // Start-of-stroke ballpoint / gel / fountain ink pooling dot
  if (ink.pooling > 0.05) {
    const pr = widths[0] * (0.44 + ink.pooling * 0.25);
    const sx = pts[0];
    const sy = pts[1];
    batch.pools.moveTo(sx + pr, sy);
    batch.pools.arc(sx, sy, pr, 0, Math.PI * 2);

    // Stroke-end ink meniscus pooling (always subtly present for liquid fountain pen shading, probabilistic for gel/ballpoint)
    if (shading > 0.1 || (rand() < ink.pooling * 0.45 && widths[last] > widths[0] * 0.55)) {
      const er = widths[last] * (shading > 0.1 ? 0.52 : 0.42);
      const ex = pts[last * 2];
      const ey = pts[last * 2 + 1];
      batch.pools.moveTo(ex + er, ey);
      batch.pools.arc(ex, ey, er, 0, Math.PI * 2);
    }
  }

  // Per-segment pressure accents (heavy downstrokes) & ballpoint/pencil dry-tooth striations
  const isPencil = ink.id === 'pencil';
  const skipRate = ink.skipRate ?? (ink.dryness * 0.45);
  for (let i = 1; i < count; i++) {
    const p0x = pts[(i - 1) * 2];
    const p0y = pts[(i - 1) * 2 + 1];
    const p1x = pts[i * 2];
    const p1y = pts[i * 2 + 1];
    const dy = p1y - p0y;

    // Downstroke ink saturation accent
    if (dy > 1.6 && rand() < 0.34 + pressureVar * 0.22) {
      batch.pressureAccent.moveTo(p0x, p0y);
      batch.pressureAccent.lineTo(p1x, p1y);
    }

    // Pencil grain streaks OR ballpoint railroading micro-skip on fast light upstrokes
    if (isPencil && rand() < 0.55) {
      const ox = (rand() - 0.5) * 0.95;
      const oy = (rand() - 0.5) * 0.95;
      batch.dry.moveTo(p0x + ox, p0y + oy);
      batch.dry.lineTo(p1x + ox, p1y + oy);
    } else if (!isPencil && skipRate > 0.04 && dy < -0.5 && rand() < skipRate * 0.32) {
      // Micro-gap/lightening cut via drySkip (rendered with destination-out low alpha!)
      const mx = (p0x + p1x) * 0.5;
      const my = (p0y + p1y) * 0.5;
      const r = Math.max(0.35, widths[i] * 0.34);
      batch.drySkip.moveTo(mx + r, my);
      batch.drySkip.arc(mx, my, r, 0, Math.PI * 2);
    }
  }
}
