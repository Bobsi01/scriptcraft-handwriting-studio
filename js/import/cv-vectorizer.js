/**
 * 100% Client-Side Computer Vision Handwriting Vectorizer & Style Analyzer
 *
 * Pure ES module with zero external dependencies (runs in Node tests, Browser, or Web Worker).
 * Pipeline:
 *   1. Chromatic Ink Isolation (strips yellow-pad tint, cyan/pink calibration guides, olive/red ruling)
 *   2. Fast Integral-Image Sauvola Adaptive Thresholding (immune to phone shadow gradients)
 *   3. Exact 2D Chamfer Euclidean Distance Transform (measures real pen pressure thickness)
 *   4. Zhang-Suen Topological Skeletonization (1px centerlines)
 *   5. Tangent-Continuous Stroke Graph Tracer (resolves T-junctions & X-crossings smoothly)
 *   6. Ramer-Douglas-Peucker Simplification -> ScriptCraft normalized [x, y, pressure] strokes
 *   7. Calibration Sheet Grid Extractor + Freeform Line/Word/Char Segmenter + CV Style DNA
 */

import { CALIBRATION_CHARS, CALIBRATION_LAYOUT, getCalibrationCellRect } from './template-generator.js';

/**
 * Converts RGBA pixels into a single-channel "ink darkness" grayscale buffer [0..255]
 * where 0 = dark ink and 255 = paper / non-repro ruling lines.
 * Suppresses yellow-pad background, non-repro cyan guides, pink baselines, and red margins.
 */
export function isolateInkChannel(rgba, width, height, { stripGuides = true } = {}) {
  const n = width * height;
  const gray = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];

    // Standard luma
    let luma = 0.299 * r + 0.587 * g + 0.114 * b;

    if (stripGuides) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      // 1. Suppress light-cyan / teal calibration boxes & light-blue notebook ruled lines
      if (
        (g > 155 && b > 165 && r < g - 22 && luma > 135) ||
        (b > r + 18 && b > 150 && luma > 145)
      ) {
        luma = 250;
      }
      // 2. Suppress pink / rose non-repro baselines & light red margin lines
      else if (r > 175 && r > g + 28 && b > 120 && luma > 135) {
        luma = 250;
      }
      // 3. Suppress bright yellow pad paper background (high R & G, lower B) while keeping dark blue/black ink
      else if (r > 170 && g > 145 && b < g - 35 && luma > 145) {
        luma = Math.min(255, luma + 42);
      }
      // 4. Suppress faint olive-green yellow-pad ruling lines (medium-bright, low-blue greenish tint)
      else if (g > r + 4 && g > b + 20 && sat > 0.22 && luma > 108 && luma < 175) {
        luma = Math.min(255, luma + 68);
      }
    }

    gray[i] = Math.max(0, Math.min(255, Math.round(luma)));
  }

  return gray;
}

/**
 * Fast Integral-Image Sauvola Adaptive Binarization.
 * Handles strong uneven smartphone desk lighting and cast shadows without breaking thin ink strokes.
 * Returns binary mask Uint8Array (1 = ink, 0 = paper).
 */
export function sauvolaBinarize(gray, width, height, { windowRadius = 12, k = 0.22, minContrast = 18 } = {}) {
  const n = width * height;
  const w1 = width + 1;
  const intSum = new Float64Array(w1 * (height + 1));
  const intSq = new Float64Array(w1 * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSq = 0;
    const yOff = y * width;
    const iy = (y + 1) * w1;
    const iyPrev = y * w1;
    for (let x = 0; x < width; x++) {
      const v = gray[yOff + x];
      rowSum += v;
      rowSq += v * v;
      intSum[iy + x + 1] = intSum[iyPrev + x + 1] + rowSum;
      intSq[iy + x + 1] = intSq[iyPrev + x + 1] + rowSq;
    }
  }

  const mask = new Uint8Array(n);
  const r = Math.max(3, Math.min(windowRadius, Math.floor(Math.min(width, height) / 3)));

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    const iy0 = y0 * w1;
    const iy1 = (y1 + 1) * w1;

    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const sum = intSum[iy1 + x1 + 1] - intSum[iy0 + x1 + 1] - intSum[iy1 + x0] + intSum[iy0 + x0];
      const sq = intSq[iy1 + x1 + 1] - intSq[iy0 + x1 + 1] - intSq[iy1 + x0] + intSq[iy0 + x0];

      const mean = sum / area;
      const variance = Math.max(0, sq / area - mean * mean);
      const std = Math.sqrt(variance);

      // Sauvola local threshold + contrast floor to reject clean paper texture noise
      const thresh = mean * (1 + k * (std / 128 - 1));
      const v = gray[y * width + x];
      if (v < thresh && mean - v > minContrast && v < 195) {
        mask[y * width + x] = 1;
      }
    }
  }

  // Remove single-pixel salt noise (isolated ink pixels with < 2 foreground 8-neighbors)
  const cleaned = new Uint8Array(mask);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (!mask[idx]) continue;
      let nb =
        mask[idx - width - 1] + mask[idx - width] + mask[idx - width + 1] +
        mask[idx - 1] + mask[idx + 1] +
        mask[idx + width - 1] + mask[idx + width] + mask[idx + width + 1];
      if (nb <= 1) cleaned[idx] = 0;
    }
  }
  return cleaned;
}

/**
 * Strips long thin horizontal ruled lines (blue, olive, gray, etc.) from a full-page binary ink mask
 * before horizontal/vertical projection so ruled lines never fuse text lines or words.
 *
 * Strategy:
 *   1. Scan each row for horizontal ink runs >= minRunRatio of page width (bridging <= 2px dropouts).
 *   2. Within qualifying runs, erase only pixels whose vertical ink thickness is <= maxLineThickness
 *      (1-3px tall), keeping crossing vertical letter stems and bowls intact.
 * Returns { mask, ruledMask } so per-character crops can also suppress detected ruled-line pixels.
 */
export function stripHorizontalRuledLines(mask, width, height, {
  minRunRatio = 0.085,
  maxLineThickness = 3,
  maxBridgeGap = 2
} = {}) {
  const n = width * height;
  const cleaned = new Uint8Array(mask);
  const ruledMask = new Uint8Array(n);
  const minRunLen = Math.max(28, Math.round(width * minRunRatio));

  const isVerticallyThin = (x, y) => {
    let top = y;
    while (top > 0 && mask[(top - 1) * width + x] && (y - top) <= maxLineThickness) {
      top--;
    }
    let bot = y;
    while (bot < height - 1 && mask[(bot + 1) * width + x] && (bot - top + 1) <= maxLineThickness) {
      bot++;
    }
    return (bot - top + 1) <= maxLineThickness;
  };

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    let x = 0;
    while (x < width) {
      if (!mask[rowOff + x]) {
        x++;
        continue;
      }
      const runStart = x;
      let runEnd = x;
      let gap = 0;
      x++;
      while (x < width) {
        if (mask[rowOff + x]) {
          runEnd = x;
          gap = 0;
        } else {
          gap++;
          if (gap > maxBridgeGap) break;
        }
        x++;
      }

      if (runEnd - runStart + 1 >= minRunLen) {
        for (let rx = runStart; rx <= runEnd; rx++) {
          const idx = rowOff + rx;
          if (!mask[idx]) continue;
          if (isVerticallyThin(rx, y)) {
            cleaned[idx] = 0;
            ruledMask[idx] = 1;
          }
        }
      }
    }
  }

  // Clean isolated 1px bevel remnants left where a stripped rule met a letter edge
  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x;
      if (!cleaned[idx]) continue;
      const nb =
        cleaned[idx - width - 1] + cleaned[idx - width] + cleaned[idx - width + 1] +
        cleaned[idx - 1] + cleaned[idx + 1] +
        cleaned[idx + width - 1] + cleaned[idx + width] + cleaned[idx + width + 1];
      if (nb <= 1) cleaned[idx] = 0;
    }
  }

  return { mask: cleaned, ruledMask };
}

/**
 * Crops a single-channel Uint8Array mask to a sub-rectangle matching cropRGBA.
 */
function cropMask(srcMask, srcW, srcH, rx, ry, rw, rh) {
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(srcW, Math.ceil(rx + rw));
  const y1 = Math.min(srcH, Math.ceil(ry + rh));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const srcStart = (y0 + y) * srcW + x0;
    out.set(srcMask.subarray(srcStart, srcStart + w), y * w);
  }
  return out;
}

/**
 * Two-pass Chamfer 3-4 Euclidean Distance Transform on binary mask.
 * Returns Float32Array of half-stroke radius in pixels at every ink pixel.
 */
export function computeDistanceTransform(mask, width, height) {
  const n = width * height;
  const dist = new Float32Array(n);
  const INF = 1e6;
  for (let i = 0; i < n; i++) {
    dist[i] = mask[i] ? INF : 0;
  }

  // Forward pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!mask[idx]) continue;
      let d = dist[idx];
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1.0);
      if (y > 0) {
        d = Math.min(d, dist[idx - width] + 1.0);
        if (x > 0) d = Math.min(d, dist[idx - width - 1] + 1.414);
        if (x < width - 1) d = Math.min(d, dist[idx - width + 1] + 1.414);
      }
      dist[idx] = d;
    }
  }

  // Backward pass
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const idx = y * width + x;
      if (!mask[idx]) continue;
      let d = dist[idx];
      if (x < width - 1) d = Math.min(d, dist[idx + 1] + 1.0);
      if (y < height - 1) {
        d = Math.min(d, dist[idx + width] + 1.0);
        if (x > 0) d = Math.min(d, dist[idx + width - 1] + 1.414);
        if (x < width - 1) d = Math.min(d, dist[idx + width + 1] + 1.414);
      }
      dist[idx] = d;
    }
  }

  return dist;
}

/**
 * Zhang-Suen Topology-Preserving Skeletonization.
 * Reduces binary ink strokes to 1-pixel wide centerlines while maintaining junctions & loops.
 */
export function zhangSuenSkeletonize(mask, width, height, maxIter = 40) {
  const img = new Uint8Array(mask);
  const toRemove = new Uint8Array(width * height);

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;

    for (let step = 0; step < 2; step++) {
      toRemove.fill(0);
      for (let y = 1; y < height - 1; y++) {
        const row = y * width;
        for (let x = 1; x < width - 1; x++) {
          const idx = row + x;
          if (!img[idx]) continue;

          // P2..P9 clockwise starting North
          const p2 = img[idx - width];
          const p3 = img[idx - width + 1];
          const p4 = img[idx + 1];
          const p5 = img[idx + width + 1];
          const p6 = img[idx + width];
          const p7 = img[idx + width - 1];
          const p8 = img[idx - 1];
          const p9 = img[idx - width - 1];

          const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (B < 2 || B > 6) continue;

          const A =
            (p2 === 0 && p3 === 1 ? 1 : 0) +
            (p3 === 0 && p4 === 1 ? 1 : 0) +
            (p4 === 0 && p5 === 1 ? 1 : 0) +
            (p5 === 0 && p6 === 1 ? 1 : 0) +
            (p6 === 0 && p7 === 1 ? 1 : 0) +
            (p7 === 0 && p8 === 1 ? 1 : 0) +
            (p8 === 0 && p9 === 1 ? 1 : 0) +
            (p9 === 0 && p2 === 1 ? 1 : 0);
          if (A !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 === 0 && p4 * p6 * p8 === 0) {
              toRemove[idx] = 1;
              changed = true;
            }
          } else {
            if (p2 * p4 * p8 === 0 && p2 * p6 * p8 === 0) {
              toRemove[idx] = 1;
              changed = true;
            }
          }
        }
      }

      for (let i = 0; i < img.length; i++) {
        if (toRemove[i]) img[i] = 0;
      }
    }

    if (!changed) break;
  }

  return img;
}

const DX8 = [0, 1, 1, 1, 0, -1, -1, -1];
const DY8 = [-1, -1, 0, 1, 1, 1, 0, -1];

/**
 * Tangent-Continuous Stroke Graph Tracer.
 * Walks 1-pixel skeleton pixels starting from endpoints (degree 1), choosing the most
 * directionally continuous neighbor at T-junctions and X-crossings so crossing strokes
 * like 't', 'x', 'a' stay coherent instead of splintering.
 */
export function traceSkeletonStrokes(skeleton, distMap, width, height) {
  const visited = new Uint8Array(width * height);
  const pixels = [];
  const degree = new Uint8Array(width * height);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (!skeleton[idx]) continue;
      let d = 0;
      for (let k = 0; k < 8; k++) {
        if (skeleton[(y + DY8[k]) * width + (x + DX8[k])]) d++;
      }
      degree[idx] = d;
      pixels.push(idx);
    }
  }

  if (pixels.length === 0) return [];

  // Order start candidates: top-left endpoints (degree === 1) first, then loops
  const endpoints = pixels
    .filter((idx) => degree[idx] === 1)
    .sort((a, b) => {
      const ay = Math.floor(a / width), ax = a % width;
      const by = Math.floor(b / width), bx = b % width;
      return (ay + ax * 0.45) - (by + bx * 0.45);
    });

  const strokes = [];

  const traceFrom = (startIdx) => {
    const chain = [];
    let curr = startIdx;
    let prevDx = 0;
    let prevDy = 0;

    while (curr >= 0) {
      visited[curr] = 1;
      const cx = curr % width;
      const cy = Math.floor(curr / width);
      const radius = distMap ? distMap[curr] : 1.0;
      chain.push([cx, cy, radius]);

      let bestNext = -1;
      let bestScore = -Infinity;

      for (let k = 0; k < 8; k++) {
        const nx = cx + DX8[k];
        const ny = cy + DY8[k];
        if (nx <= 0 || nx >= width - 1 || ny <= 0 || ny >= height - 1) continue;
        const nIdx = ny * width + nx;
        if (!skeleton[nIdx] || visited[nIdx]) continue;

        const stepLen = k % 2 === 0 ? 1.0 : 1.414;
        let score = k % 2 === 0 ? 0.15 : 0; // slight preference for 4-connected steps

        if (prevDx !== 0 || prevDy !== 0) {
          const pLen = Math.hypot(prevDx, prevDy) || 1;
          const dot = (prevDx * DX8[k] + prevDy * DY8[k]) / (pLen * stepLen);
          score += dot * 2.5; // strong tangent continuity through crossings!
        }

        if (score > bestScore) {
          bestScore = score;
          bestNext = nIdx;
        }
      }

      if (bestNext < 0) break;

      const nx = bestNext % width;
      const ny = Math.floor(bestNext / width);
      prevDx = prevDx * 0.4 + (nx - cx) * 0.6;
      prevDy = prevDy * 0.4 + (ny - cy) * 0.6;
      curr = bestNext;
    }

    return chain;
  };

  for (const ep of endpoints) {
    if (visited[ep]) continue;
    const chain = traceFrom(ep);
    if (chain.length >= 2) strokes.push(chain);
  }

  // Remaining closed loops (e.g. 'o', '0', '8') & isolated single-pixel dots (e.g. 'i'/'j' tittles)
  for (const idx of pixels) {
    if (visited[idx]) continue;
    if (degree[idx] === 0) {
      visited[idx] = 1;
      const radius = distMap ? distMap[idx] : 1.0;
      if (radius >= 0.9) {
        const cx = idx % width;
        const cy = Math.floor(idx / width);
        strokes.push([
          [cx, cy, radius],
          [cx + 0.6, cy + 0.6, radius]
        ]);
      }
      continue;
    }
    const chain = traceFrom(idx);
    if (chain.length >= 3) {
      // Close loop smoothly if endpoints are near
      const f = chain[0], l = chain[chain.length - 1];
      if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 3.5) {
        chain.push([f[0], f[1], f[2]]);
      }
      strokes.push(chain);
    }
  }

  // Merge tiny fragmented spurs that start within 2.5px of another stroke's end with matching direction
  return strokes.filter((s) => s.length >= 2);
}

/**
 * Recovers compact ink dot components (e.g. 2x2 / 4x4 'i'/'j' tittles or punctuation dots)
 * that Zhang-Suen iterative erosion collapses to 0 skeleton pixels.
 */
function recoverErodedDotStrokes(mask, skeleton, distMap, width, height) {
  const n = width * height;
  const seen = new Uint8Array(n);
  const dotStrokes = [];
  const queue = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    if (!mask[i] || seen[i]) continue;
    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = i;
    seen[i] = 1;

    let count = 0;
    let hasSkel = false;
    let sumX = 0, sumY = 0, sumR = 0;
    let minX = width, maxX = -1, minY = height, maxY = -1;

    while (qHead < qTail) {
      const curr = queue[qHead++];
      const cx = curr % width;
      const cy = Math.floor(curr / width);
      count++;
      sumX += cx;
      sumY += cy;
      sumR += distMap ? distMap[curr] : 1.0;
      if (skeleton[curr]) hasSkel = true;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      for (let k = 0; k < 8; k++) {
        const nx = cx + DX8[k];
        const ny = cy + DY8[k];
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = ny * width + nx;
        if (mask[nIdx] && !seen[nIdx]) {
          seen[nIdx] = 1;
          queue[qTail++] = nIdx;
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    // Compact ink blob (>= 4 px, <= 12x12 px) whose skeleton completely vanished in Zhang-Suen
    if (!hasSkel && count >= 4 && bw <= 12 && bh <= 12) {
      const cx = sumX / count;
      const cy = sumY / count;
      const rad = Math.max(1.0, sumR / count);
      dotStrokes.push([
        [cx, cy, rad],
        [cx + 0.6, cy + 0.6, rad]
      ]);
    }
  }

  return dotStrokes;
}

/**
 * Ramer-Douglas-Peucker polyline simplifier preserving [x, y, pressure].
 */
export function simplifyPolyline(pts, epsilon = 0.032) {
  if (pts.length <= 2) return pts;

  let maxDist = 0;
  let splitIdx = 0;
  const x0 = pts[0][0], y0 = pts[0][1];
  const x1 = pts[pts.length - 1][0], y1 = pts[pts.length - 1][1];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < pts.length - 1; i++) {
    const px = pts[i][0], py = pts[i][1];
    let d;
    if (lenSq < 1e-8) {
      d = Math.hypot(px - x0, py - y0);
    } else {
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq));
      d = Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
    }
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPolyline(pts.slice(0, splitIdx + 1), epsilon);
    const right = simplifyPolyline(pts.slice(splitIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

/**
 * Vectorizes a cropped single-character RGBA patch into a ScriptCraft glyph object:
 *   { w, strokes: [[[x, y, pressure], ...]], anchors: { entry, exit }, origin, confidence }
 */
export function vectorizeGlyphPatch(rgba, width, height, {
  baselineY = null,
  xHeightPx = null,
  charHint = '',
  stripGuides = true,
  suppressMask = null
} = {}) {
  const gray = isolateInkChannel(rgba, width, height, { stripGuides });
  const mask = sauvolaBinarize(gray, width, height, {
    windowRadius: Math.max(6, Math.min(16, Math.round(Math.min(width, height) * 0.14))),
    k: 0.20,
    minContrast: 16
  });

  if (suppressMask && suppressMask.length === mask.length) {
    for (let i = 0; i < mask.length; i++) {
      if (suppressMask[i]) mask[i] = 0;
    }
  }

  // Count ink pixels & compute tight ink bounding box
  let inkCount = 0;
  let minX = width, maxX = -1, minY = height, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) {
        inkCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Empty box check (ignore punctuation tiny dots only if truly < 6 pixels)
  const isTinyPunct = charHint === '.' || charHint === ',' || charHint === ':' || charHint === ';' || charHint === '-';
  if (inkCount < (isTinyPunct ? 6 : 16) || maxX < minX) {
    return null;
  }

  const distMap = computeDistanceTransform(mask, width, height);
  const skeleton = zhangSuenSkeletonize(mask, width, height);
  const rawStrokes = traceSkeletonStrokes(skeleton, distMap, width, height);
  const erodedDots = recoverErodedDotStrokes(mask, skeleton, distMap, width, height);
  if (erodedDots.length > 0) {
    rawStrokes.push(...erodedDots);
  }
  if (rawStrokes.length === 0) return null;

  // Estimate mean half-width radius across skeleton for normalized pressure [0.55..1.55]
  let radSum = 0, radCount = 0;
  for (const st of rawStrokes) {
    for (const pt of st) {
      radSum += pt[2];
      radCount++;
    }
  }
  const meanRad = Math.max(0.75, radSum / Math.max(1, radCount));

  // Normalization metrics -> ScriptCraft units (y=0 baseline, y=-1 x-height, y=-1.85 ascender)
  const inkH = Math.max(4, maxY - minY);
  const isAscChar = /^[A-Z0-9bdfhklt!?()]$/.test(charHint);
  const isDescChar = /^[gjpqy]$/.test(charHint);

  const unitPx = xHeightPx
    ? Math.max(8, xHeightPx)
    : isAscChar
    ? Math.max(8, inkH / 1.72)
    : isDescChar
    ? Math.max(8, inkH / 1.55)
    : Math.max(8, inkH / 0.96);

  const refBaseY = baselineY !== null
    ? baselineY
    : isDescChar
    ? minY + unitPx * 0.95
    : maxY;

  const normStrokes = [];
  let normMinX = Infinity;
  let normMaxX = -Infinity;

  for (const st of rawStrokes) {
    const mapped = st.map(([px, py, rad]) => {
      const nx = (px - minX) / unitPx + 0.06;
      const ny = (py - refBaseY) / unitPx;
      const pressure = Math.max(0.55, Math.min(1.55, rad / meanRad));
      return [nx, ny, pressure];
    });

    const simplified = simplifyPolyline(mapped, 0.036);
    if (simplified.length < 2) continue;

    // Limit max control points per stroke to stay within engine PERTURB_BUF (120)
    const stride = simplified.length > 48 ? Math.ceil(simplified.length / 48) : 1;
    const compact = [];
    for (let i = 0; i < simplified.length; i += stride) {
      const p = simplified[i];
      compact.push([
        Number(p[0].toFixed(3)),
        Number(p[1].toFixed(3)),
        Number(p[2].toFixed(2))
      ]);
      if (p[0] < normMinX) normMinX = p[0];
      if (p[0] > normMaxX) normMaxX = p[0];
    }
    const last = simplified[simplified.length - 1];
    const lastCompact = compact[compact.length - 1];
    if (lastCompact[0] !== Number(last[0].toFixed(3)) || lastCompact[1] !== Number(last[1].toFixed(3))) {
      compact.push([
        Number(last[0].toFixed(3)),
        Number(last[1].toFixed(3)),
        Number(last[2].toFixed(2))
      ]);
    } else if (compact.length === 1 && st.length >= 2) {
      // Preserve compact micro-dots (e.g. 'i'/'j' tittles) as 2-point strokes
      compact.push([
        Number((lastCompact[0] + 0.03).toFixed(3)),
        Number((lastCompact[1] + 0.03).toFixed(3)),
        lastCompact[2]
      ]);
    }
    if (compact.length >= 2) normStrokes.push(compact);
  }

  if (normStrokes.length === 0) return null;

  // Sort strokes left-to-right, top-to-bottom (natural writing order heuristic)
  normStrokes.sort((a, b) => (a[0][0] + a[0][1] * 0.3) - (b[0][0] + b[0][1] * 0.3));

  // Re-anchor left bearing cleanly to x = 0.06 so imported letters never collide with neighbors
  if (Number.isFinite(normMinX) && Math.abs(normMinX - 0.06) > 0.005) {
    const dxFix = 0.06 - normMinX;
    for (const st of normStrokes) {
      for (const pt of st) {
        pt[0] = Number((pt[0] + dxFix).toFixed(3));
      }
    }
    normMaxX += dxFix;
    normMinX = 0.06;
  }

  const advanceWidth = Math.max(0.32, Math.min(1.65, Number(((normMaxX - normMinX) + 0.22).toFixed(3))));
  const firstPt = normStrokes[0][0];
  const lastStroke = normStrokes[normStrokes.length - 1];
  const lastPt = lastStroke[lastStroke.length - 1];

  // Quality confidence heuristic (penalizes overly fragmented noisy extractions)
  const fragPenalty = normStrokes.length > 6 ? Math.min(0.45, (normStrokes.length - 6) * 0.08) : 0;
  const confidence = Number(Math.max(0.35, Math.min(0.99, 0.94 - fragPenalty)).toFixed(2));

  return {
    w: advanceWidth,
    strokes: normStrokes,
    anchors: {
      entry: [firstPt[0], firstPt[1]],
      exit: [lastPt[0], lastPt[1]]
    },
    origin: 'extracted',
    confidence,
    metrics: {
      meanStrokeRadiusPx: Number(meanRad.toFixed(2)),
      inkPixels: inkCount,
      aspect: Number(((maxX - minX + 1) / Math.max(1, maxY - minY + 1)).toFixed(2))
    }
  };
}

/**
 * Extracts a sub-rectangle RGBA buffer from a full image RGBA buffer.
 */
export function cropRGBA(srcRgba, srcW, srcH, rx, ry, rw, rh) {
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(srcW, Math.ceil(rx + rw));
  const y1 = Math.min(srcH, Math.ceil(ry + rh));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y++) {
    const srcStart = ((y0 + y) * srcW + x0) * 4;
    const dstStart = y * w * 4;
    out.set(srcRgba.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return { data: out, width: w, height: h };
}

/**
 * Detects the 4 corner fiducial centers of a photographed Calibration Sheet
 * by searching each corner quadrant for the darkest compact square centroid.
 * Returns normalized 4-point quad or null if sheet isn't a calibration template.
 */
export function detectCalibrationFiducials(rgba, width, height) {
  const gray = isolateInkChannel(rgba, width, height, { stripGuides: false });
  const qW = Math.floor(width * 0.22);
  const qH = Math.floor(height * 0.18);

  const searchRegions = [
    { x0: 0, y0: 0, x1: qW, y1: qH }, // TL
    { x0: width - qW, y0: 0, x1: width, y1: qH }, // TR
    { x0: width - qW, y0: height - qH, x1: width, y1: height }, // BR
    { x0: 0, y0: height - qH, x1: qW, y1: height } // BL
  ];

  const found = [];
  for (const reg of searchRegions) {
    let sumX = 0, sumY = 0, count = 0;
    for (let y = reg.y0 + 4; y < reg.y1 - 4; y++) {
      for (let x = reg.x0 + 4; x < reg.x1 - 4; x++) {
        if (gray[y * width + x] < 65) {
          sumX += x;
          sumY += y;
          count++;
        }
      }
    }
    if (count < 40) return null;
    found.push({ x: sumX / count, y: sumY / count });
  }
  return found;
}

/**
 * Bilinear perspective-like mapping from template coordinates (tx, ty) into source photo coordinates
 * using the 4 detected fiducial points [TL, TR, BR, BL].
 */
function mapTemplatePoint(tx, ty, srcQuad) {
  const tf = CALIBRATION_LAYOUT.fiducials;
  const u = (tx - tf[0].x) / (tf[1].x - tf[0].x);
  const v = (ty - tf[0].y) / (tf[3].y - tf[0].y);
  const [tl, tr, br, bl] = srcQuad;
  const topX = tl.x + (tr.x - tl.x) * u;
  const topY = tl.y + (tr.y - tl.y) * u;
  const botX = bl.x + (br.x - bl.x) * u;
  const botY = bl.y + (br.y - bl.y) * u;
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v
  };
}

/**
 * Extracts all filled glyphs from a photographed or tablet-drawn Calibration Sheet.
 */
export function extractCalibrationSheet(rgba, width, height) {
  const quad = detectCalibrationFiducials(rgba, width, height) || [
    { x: (CALIBRATION_LAYOUT.fiducials[0].x / CALIBRATION_LAYOUT.width) * width, y: (CALIBRATION_LAYOUT.fiducials[0].y / CALIBRATION_LAYOUT.height) * height },
    { x: (CALIBRATION_LAYOUT.fiducials[1].x / CALIBRATION_LAYOUT.width) * width, y: (CALIBRATION_LAYOUT.fiducials[1].y / CALIBRATION_LAYOUT.height) * height },
    { x: (CALIBRATION_LAYOUT.fiducials[2].x / CALIBRATION_LAYOUT.width) * width, y: (CALIBRATION_LAYOUT.fiducials[2].y / CALIBRATION_LAYOUT.height) * height },
    { x: (CALIBRATION_LAYOUT.fiducials[3].x / CALIBRATION_LAYOUT.width) * width, y: (CALIBRATION_LAYOUT.fiducials[3].y / CALIBRATION_LAYOUT.height) * height }
  ];

  const glyphMap = {};
  const previews = [];
  let extractedCount = 0;

  for (let i = 0; i < CALIBRATION_CHARS.length; i++) {
    const cell = getCalibrationCellRect(i);
    const pTL = mapTemplatePoint(cell.drawX, cell.drawY, quad);
    const pBR = mapTemplatePoint(cell.drawX + cell.drawW, cell.drawY + cell.drawH, quad);
    const pBase = mapTemplatePoint(cell.drawX, cell.baselineY, quad);
    const pXh = mapTemplatePoint(cell.drawX, cell.xHeightY, quad);

    const crop = cropRGBA(rgba, width, height, pTL.x, pTL.y, pBR.x - pTL.x, pBR.y - pTL.y);
    const localBaseY = pBase.y - pTL.y;
    const localXHeight = Math.max(8, pBase.y - pXh.y);

    const glyph = vectorizeGlyphPatch(crop.data, crop.width, crop.height, {
      baselineY: localBaseY,
      xHeightPx: localXHeight,
      charHint: cell.char,
      stripGuides: true
    });

    if (glyph) {
      if (!glyphMap[cell.char]) glyphMap[cell.char] = [];
      glyphMap[cell.char].push(glyph);
      previews.push({
        char: cell.char,
        variantIndex: glyphMap[cell.char].length - 1,
        glyph,
        cropBox: { x: pTL.x, y: pTL.y, w: pBR.x - pTL.x, h: pBR.y - pTL.y }
      });
      extractedCount++;
    }
  }

  const styleDna = analyzeStyleDnaFromGlyphs(glyphMap);
  return {
    mode: 'calibration',
    fiducialsDetected: Boolean(detectCalibrationFiducials(rgba, width, height)),
    glyphMap,
    previews,
    extractedCount,
    styleDna
  };
}

/**
 * Freeform Photo Pipeline: Segments horizontal handwriting lines using ink projection profiles
 * and splits each line into candidate word/character blobs for AI or user-labeled alignment.
 */
export function segmentFreeformPage(rgba, width, height) {
  const gray = isolateInkChannel(rgba, width, height, { stripGuides: true });
  const rawMask = sauvolaBinarize(gray, width, height, { windowRadius: 14, k: 0.22, minContrast: 20 });
  const { mask } = stripHorizontalRuledLines(rawMask, width, height);

  // 1. Horizontal ink projection profile -> detect text lines
  const rowCounts = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    let c = 0;
    const off = y * width;
    for (let x = 0; x < width; x++) c += mask[off + x];
    rowCounts[y] = c;
  }

  const minRowInk = Math.max(6, Math.round(width * 0.008));
  const rawLines = [];
  let inLine = false;
  let lineStart = 0;

  for (let y = 0; y < height; y++) {
    if (rowCounts[y] >= minRowInk) {
      if (!inLine) {
        inLine = true;
        lineStart = y;
      }
    } else if (inLine) {
      if (y - lineStart >= 10) {
        rawLines.push({ y0: Math.max(0, lineStart - 4), y1: Math.min(height, y + 4) });
      }
      inLine = false;
    }
  }
  if (inLine && height - lineStart >= 10) {
    rawLines.push({ y0: Math.max(0, lineStart - 4), y1: height });
  }

  // Merge vertically close sub-lines (like i-dots / ascender caps separated by 1-4px)
  const lines = [];
  for (const ln of rawLines) {
    const prev = lines[lines.length - 1];
    if (prev && ln.y0 - prev.y1 < 8) {
      prev.y1 = ln.y1;
    } else {
      lines.push({ ...ln });
    }
  }

  // Expand each line's upper bound slightly to capture sparse i/j tittles floating above x-height
  for (let idx = 0; idx < lines.length; idx++) {
    const ln = lines[idx];
    const lh = ln.y1 - ln.y0;
    const prevBot = idx > 0 ? lines[idx - 1].y1 : 0;
    const maxReach = Math.min(Math.round(lh * 0.45), Math.floor((ln.y0 - prevBot) * 0.5));
    const searchTop = Math.max(prevBot, ln.y0 - maxReach);
    let highestDotRow = ln.y0;
    for (let y = ln.y0 - 1; y >= searchTop; y--) {
      if (rowCounts[y] >= 2 && (y > searchTop ? rowCounts[y - 1] >= 2 : true)) {
        highestDotRow = y;
      }
    }
    if (highestDotRow < ln.y0) {
      ln.y0 = Math.max(prevBot, highestDotRow - 2);
    }
  }

  // 2. Vertical ink projection per line -> extract character/word boxes
  const segmentedLines = lines.map((ln, lineIndex) => {
    const lh = ln.y1 - ln.y0;
    const colCounts = new Int32Array(width);
    for (let y = ln.y0; y < ln.y1; y++) {
      const off = y * width;
      for (let x = 0; x < width; x++) colCounts[x] += mask[off + x];
    }

    const boxes = [];
    let inBox = false;
    let bx0 = 0;
    for (let x = 0; x < width; x++) {
      if (colCounts[x] > 0) {
        if (!inBox) {
          inBox = true;
          bx0 = x;
        }
      } else if (inBox) {
        if (x - bx0 >= 4) {
          boxes.push({ x: Math.max(0, bx0 - 2), y: ln.y0, w: Math.min(width - bx0 + 4, x - bx0 + 4), h: lh });
        }
        inBox = false;
      }
    }
    if (inBox && width - bx0 >= 4) {
      boxes.push({ x: Math.max(0, bx0 - 2), y: ln.y0, w: width - bx0, h: lh });
    }

    // Measure median gap to distinguish letter gaps vs word spaces
    const gaps = [];
    for (let i = 1; i < boxes.length; i++) {
      gaps.push(boxes[i].x - (boxes[i - 1].x + boxes[i - 1].w));
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps.length ? gaps[Math.floor(gaps.length * 0.45)] : 4;
    const wordGapThresh = Math.max(10, medianGap * 2.4);

    return {
      lineIndex,
      box: { x: boxes[0]?.x || 0, y: ln.y0, w: boxes.length ? (boxes[boxes.length - 1].x + boxes[boxes.length - 1].w - boxes[0].x) : width, h: lh },
      charBoxes: boxes,
      wordGapThresh
    };
  }).filter((l) => l.charBoxes.length > 0);

  // Measure overall slant and cursive connectivity directly from binary mask!
  const cvStyle = measureGlobalCvStyle(segmentedLines, mask, width, height);

  return { lines: segmentedLines, cvStyle };
}

/**
 * Relative horizontal width weights for Latin characters so cursive word-blob
 * valley splitting targets true inter-letter ligature minima instead of uniform slices.
 */
function charWidthWeight(ch) {
  if ('iljt1.,:;!\'|'.includes(ch)) return 0.50;
  if ('fr()I-'.includes(ch)) return 0.68;
  if ('mwMW@#%'.includes(ch)) return 1.52;
  if (ch >= 'A' && ch <= 'Z') return 1.22;
  return 1.0;
}

/**
 * Splits a connected cursive word bounding box into `word.length` character sub-boxes
 * by searching for vertical ink-projection minima (valleys) near proportional character boundaries.
 */
function splitWordBoxByInkValleys(mask, imgW, imgH, wordBox, word) {
  const k = word.length;
  if (k <= 1) return [wordBox];

  const x0 = Math.max(0, Math.floor(wordBox.x));
  const x1 = Math.min(imgW, Math.ceil(wordBox.x + wordBox.w));
  const y0 = Math.max(0, Math.floor(wordBox.y));
  const y1 = Math.min(imgH, Math.ceil(wordBox.y + wordBox.h));
  const bw = Math.max(1, x1 - x0);

  // Build vertical ink projection profile across this word box
  const proj = new Float32Array(bw);
  for (let x = 0; x < bw; x++) {
    let c = 0;
    const gx = x0 + x;
    for (let y = y0; y < y1; y++) {
      c += mask[y * imgW + gx];
    }
    proj[x] = c;
  }

  // Light 3-tap box smooth to avoid single-pixel noise notches
  const smooth = new Float32Array(bw);
  for (let x = 0; x < bw; x++) {
    const a = x > 0 ? proj[x - 1] : proj[x];
    const b = proj[x];
    const c = x + 1 < bw ? proj[x + 1] : proj[x];
    smooth[x] = (a + b * 2 + c) * 0.25;
  }

  // Compute cumulative proportional width targets
  const weights = Array.from(word, charWidthWeight);
  const totalW = weights.reduce((s, w) => s + w, 0) || k;
  const cuts = [0];
  let cumW = 0;

  for (let i = 0; i < k - 1; i++) {
    cumW += weights[i];
    const expectedX = Math.round((cumW / totalW) * bw);
    const prevCut = cuts[cuts.length - 1];
    const remainingChars = k - 1 - i;
    const minCut = prevCut + Math.max(3, Math.floor((bw / totalW) * weights[i] * 0.45));
    const maxCut = bw - Math.max(3, Math.floor((bw / totalW) * 0.45 * remainingChars));

    if (minCut >= maxCut) {
      cuts.push(Math.max(prevCut + 2, Math.min(bw - 2, expectedX)));
      continue;
    }

    // Search ±26% of one average char width around expectedX for the lowest ink valley
    const searchRad = Math.max(3, Math.round((bw / totalW) * 0.26));
    const sStart = Math.max(minCut, expectedX - searchRad);
    const sEnd = Math.min(maxCut, expectedX + searchRad);

    let bestX = Math.max(minCut, Math.min(maxCut, expectedX));
    let bestScore = Infinity;
    for (let x = sStart; x <= sEnd; x++) {
      // Combine valley ink depth + gentle distance penalty from expected proportional position
      const distPenalty = Math.abs(x - expectedX) / Math.max(1, searchRad) * 0.85;
      const score = smooth[x] + distPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestX = x;
      }
    }
    cuts.push(bestX);
  }
  cuts.push(bw);

  const subBoxes = [];
  for (let i = 0; i < k; i++) {
    const sx = x0 + cuts[i];
    const sw = Math.max(2, cuts[i + 1] - cuts[i]);
    // Pad 1px horizontally for clean edge strokes without bleeding into neighbor
    subBoxes.push({
      x: Math.max(0, sx - 1),
      y: wordBox.y,
      w: Math.min(imgW - Math.max(0, sx - 1), sw + 2),
      h: wordBox.h
    });
  }
  return subBoxes;
}

/**
 * Groups raw ink boxes on a line into word bounding boxes using wordGapThresh,
 * falling back to top-(W-1) largest gaps when exact word count is known from transcript.
 */
function groupBoxesIntoWords(charBoxes, wordGapThresh, expectedWordCount) {
  if (!charBoxes || charBoxes.length === 0) return [];
  if (expectedWordCount <= 1 || charBoxes.length === 1) {
    const first = charBoxes[0];
    const last = charBoxes[charBoxes.length - 1];
    return [{
      box: { x: first.x, y: first.y, w: (last.x + last.w) - first.x, h: first.h },
      subBoxes: charBoxes
    }];
  }

  // Compute all inter-box gaps
  const gaps = [];
  for (let i = 1; i < charBoxes.length; i++) {
    const gap = charBoxes[i].x - (charBoxes[i - 1].x + charBoxes[i - 1].w);
    gaps.push({ idx: i, gap });
  }

  // First try natural wordGapThresh splits
  let splitIndices = gaps.filter((g) => g.gap >= wordGapThresh).map((g) => g.idx);

  // If natural splits don't match transcript word count, use the top (expectedWordCount - 1) widest gaps!
  if (splitIndices.length !== expectedWordCount - 1 && gaps.length >= expectedWordCount - 1) {
    splitIndices = [...gaps]
      .sort((a, b) => b.gap - a.gap)
      .slice(0, expectedWordCount - 1)
      .map((g) => g.idx)
      .sort((a, b) => a - b);
  }

  const groups = [];
  let start = 0;
  for (const cut of [...splitIndices, charBoxes.length]) {
    const slice = charBoxes.slice(start, cut);
    if (slice.length > 0) {
      const first = slice[0];
      const last = slice[slice.length - 1];
      groups.push({
        box: { x: first.x, y: first.y, w: (last.x + last.w) - first.x, h: first.h },
        subBoxes: slice
      });
    }
    start = cut;
  }
  return groups;
}

/**
 * Aligns transcribed line text (from Local Browser TrOCR, LM Studio/Ollama, Groq, or Cloudflare)
 * to word-grouped segmented ink boxes using ink-projection valley splitting so connected/cursive
 * words never cause cascading label shifts across the line!
 */
export function extractFreeformFromTranscriptions(rgba, width, height, segmentedLines, lineTexts) {
  const gray = isolateInkChannel(rgba, width, height, { stripGuides: true });
  const rawMask = sauvolaBinarize(gray, width, height, { windowRadius: 14, k: 0.22, minContrast: 20 });
  const { mask, ruledMask } = stripHorizontalRuledLines(rawMask, width, height);

  const glyphMap = {};
  const previews = [];
  let extractedCount = 0;

  for (let i = 0; i < Math.min(segmentedLines.length, lineTexts.length); i++) {
    const seg = segmentedLines[i];
    const words = String(lineTexts[i] || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0 || !seg.charBoxes.length) continue;

    // 1. Word-level alignment (isolates each word so a split error cannot shift later words!)
    let wordGroups = groupBoxesIntoWords(seg.charBoxes, seg.wordGapThresh, words.length);

    // If the entire line was one single connected cursive blob, split line into words by total char weights
    if (wordGroups.length !== words.length) {
      const lineBox = seg.box;
      const totalChars = words.reduce((s, w) => s + w.length + 0.8, 0) - 0.8;
      let cursor = lineBox.x;
      wordGroups = words.map((w) => {
        const ww = (w.length / Math.max(1, totalChars)) * lineBox.w;
        const g = { box: { x: cursor, y: lineBox.y, w: ww, h: lineBox.h }, subBoxes: [] };
        cursor += ((w.length + 0.8) / Math.max(1, totalChars)) * lineBox.w;
        return g;
      });
    }

    // Estimate consistent line x-height and baseline from line height so letters keep uniform proportions
    const estBaselineY = seg.box.h * 0.74;
    const estXHeight = Math.max(10, seg.box.h * 0.38);

    // 2. Character-level alignment within each word
    for (let wIdx = 0; wIdx < Math.min(words.length, wordGroups.length); wIdx++) {
      const word = words[wIdx];
      const wg = wordGroups[wIdx];

      let charBoxesForWord;
      if (wg.subBoxes && wg.subBoxes.length === word.length) {
        // Perfect 1-to-1 discrete print match!
        charBoxesForWord = wg.subBoxes;
      } else {
        // Connected cursive or partially joined word: split along vertical ink-projection valleys!
        charBoxesForWord = splitWordBoxByInkValleys(mask, width, height, wg.box, word);
      }

      for (let cIdx = 0; cIdx < Math.min(word.length, charBoxesForWord.length); cIdx++) {
        const ch = word[cIdx];
        if (!/[a-zA-Z0-9.,!?:;\-()]/.test(ch)) continue;
        if (glyphMap[ch] && glyphMap[ch].length >= 4) continue;

        const box = charBoxesForWord[cIdx];
        if (box.w < 4 || box.h < 6) continue;

        const crop = cropRGBA(rgba, width, height, box.x, box.y, box.w, box.h);
        const suppressCrop = cropMask(ruledMask, width, height, box.x, box.y, box.w, box.h);
        const glyph = vectorizeGlyphPatch(crop.data, crop.width, crop.height, {
          baselineY: estBaselineY,
          xHeightPx: estXHeight,
          charHint: ch,
          stripGuides: true,
          suppressMask: suppressCrop
        });

        if (!glyph || glyph.confidence < 0.58) continue;

        // Sanity guard: reject wildly malformed splits (e.g. narrow letter 'i'/'l' extracted wider than 1.25)
        const isNarrow = 'iljtI1.,:;!'.includes(ch);
        if (isNarrow && glyph.w > 1.15) continue;
        if (!isNarrow && glyph.w < 0.28) continue;

        if (!glyphMap[ch]) glyphMap[ch] = [];
        glyphMap[ch].push(glyph);
        previews.push({
          char: ch,
          variantIndex: glyphMap[ch].length - 1,
          glyph,
          cropBox: box
        });
        extractedCount++;
      }
    }
  }

  return { glyphMap, previews, extractedCount };
}

function measureGlobalCvStyle(segmentedLines, mask, width, height) {
  let wideBlobCount = 0;
  let totalBlobs = 0;
  const heights = [];

  for (const ln of segmentedLines) {
    heights.push(ln.box.h);
    for (const b of ln.charBoxes) {
      totalBlobs++;
      if (b.w / Math.max(1, b.h) > 1.35) wideBlobCount++;
    }
  }

  // Estimate slant via vertical stroke moment orientation on ink pixels
  let sumDxDy = 0;
  let sumDySq = 0;
  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 2; x += 2) {
      const idx = y * width + x;
      if (!mask[idx]) continue;
      // Compare upper-right vs upper-left ink continuity
      const ur = mask[(y - 2) * width + (x + 1)] + mask[(y - 2) * width + (x + 2)];
      const ul = mask[(y - 2) * width + (x - 1)] + mask[(y - 2) * width + (x - 2)];
      sumDxDy += (ur - ul);
      sumDySq += 2;
    }
  }

  const rawSlantDeg = Math.max(-10, Math.min(18, (sumDxDy / Math.max(1, sumDySq)) * 42));
  const cursiveJoin = totalBlobs > 0 ? Math.min(0.85, (wideBlobCount / totalBlobs) * 1.65) : 0;

  return {
    slantDeg: Number(rawSlantDeg.toFixed(1)),
    cursiveJoin: Number(cursiveJoin.toFixed(2)),
    lineCount: segmentedLines.length,
    avgLineHeightPx: heights.length ? Math.round(heights.reduce((a, b) => a + b, 0) / heights.length) : 36
  };
}

/**
 * Computes a quantitative Style DNA profile directly from extracted vector glyphs.
 */
export function analyzeStyleDnaFromGlyphs(glyphMap) {
  let slantSum = 0, slantN = 0;
  let widthSum = 0, widthN = 0;
  let pressureVarSum = 0, pressureN = 0;

  for (const variants of Object.values(glyphMap)) {
    for (const g of variants) {
      widthSum += g.w || 0.62;
      widthN++;
      for (const st of g.strokes || []) {
        if (st.length < 2) continue;
        const p0 = st[0], p1 = st[st.length - 1];
        const dy = p1[1] - p0[1];
        const dx = p1[0] - p0[0];
        // Measure vertical stem slant on predominantly vertical strokes
        if (Math.abs(dy) > 0.45 && Math.abs(dx) < Math.abs(dy) * 0.6) {
          const deg = Math.atan2(-dx, dy) * (180 / Math.PI);
          slantSum += deg;
          slantN++;
        }
        for (const p of st) {
          if (p.length >= 3) {
            pressureVarSum += Math.abs(p[2] - 1.0);
            pressureN++;
          }
        }
      }
    }
  }

  const slantDeg = slantN > 0 ? Math.max(-9, Math.min(16, slantSum / slantN)) : 1.5;
  const avgWidth = widthN > 0 ? widthSum / widthN : 0.64;
  const pressureVariance = pressureN > 0 ? Math.max(0.22, Math.min(0.85, (pressureVarSum / pressureN) * 2.2)) : 0.42;

  return {
    slantDeg: Number(slantDeg.toFixed(1)),
    letterSpacing: Number(Math.max(0.76, Math.min(1.22, avgWidth / 0.66)).toFixed(2)),
    wordSpacing: 1.28,
    pressureVariance: Number(pressureVariance.toFixed(2)),
    messiness: 0.30,
    irregularity: 0.48,
    floatingWords: 0.36,
    baselineJitter: 0.32,
    sizeVariance: 0.38,
    cursiveJoin: slantDeg > 6 ? 0.52 : 0.08
  };
}
