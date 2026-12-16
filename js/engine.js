/**
 * High-Performance Procedural Handwriting Rendering & Pagination Engine (v3)
 *
 * v3 Realism Upgrades:
 * - Kinematic Variable-Width Ink Ribbons (Two-Thirds Power Law velocity-curvature
 *   pressure modulation, downstroke flexion bias, entry dwell & ballistic lift-off taper)
 * - Captured Pressure Passthrough ([x, y, pressure] from stylus or CV Distance Transform)
 * - Anchor-Aware Cursive Co-articulation (real stroke-endpoint Hermite bridges)
 * - Bigram Co-articulation (shared tt/th crossbars, double-letter divergence, final tail stretch)
 * - Fast Pen-Drag Hairlines (ghost ballpoint lift trails) & optional natural strike-throughs
 * - Correlated 1D Value-Noise Paragraph Drift & Right-Margin Squeeze
 * - Optional Back-Page Bleed-Through Ghosting & Paper Physical Optics (WebGL2 emboss + sheen)
 * - Dynamic Imported Profile Pack Support (TablesDB + AI/CV Handwriting Studio)
 */

import { getGlyphVariants } from './glyphs.js';
import { createSurface, drawDeskBackdrop, drawPaperSheet, PAGE_FORMATS, PAPER_PRESETS } from './paper.js';
import { applyPaperLighting } from './lighting.js';
import { WebGLPaperCompositor } from './gl-lighting.js';
import {
  ALPHA_BUF,
  computeStrokeKinematics,
  emitKinematicRibbon,
  valueNoise1D,
  WIDTH_BUF
} from './kinematics.js';

export const INK_PRESETS = {
  'black-ballpoint': {
    id: 'black-ballpoint',
    name: 'Black Ballpoint (0.5mm)',
    color: [18, 19, 25],
    baseWidth: 1.65,
    alpha: 0.95,
    dryness: 0.15,
    pooling: 0.34,
    flex: 0.26,
    wicking: 0.02,
    skipRate: 0.16,
    sheen: 1.0,
    emboss: 1.05
  },
  'black-gel': {
    id: 'black-gel',
    name: 'Black Gel Pen (0.5mm)',
    color: [15, 16, 19],
    baseWidth: 1.85,
    alpha: 0.96,
    dryness: 0.04,
    pooling: 0.36,
    flex: 0.22,
    wicking: 0.22,
    skipRate: 0.03,
    sheen: 0.72,
    emboss: 0.78
  },
  'blue-ballpoint': {
    id: 'blue-ballpoint',
    name: 'Blue Ballpoint',
    color: [24, 54, 128],
    baseWidth: 1.62,
    alpha: 0.92,
    dryness: 0.17,
    pooling: 0.28,
    flex: 0.26,
    wicking: 0.02,
    skipRate: 0.18,
    sheen: 1.15,
    emboss: 1.05
  },
  'navy-gel': {
    id: 'navy-gel',
    name: 'Dark Blue-Black Gel',
    color: [20, 34, 68],
    baseWidth: 1.8,
    alpha: 0.95,
    dryness: 0.05,
    pooling: 0.34,
    flex: 0.24,
    wicking: 0.20,
    skipRate: 0.04,
    sheen: 0.76,
    emboss: 0.80
  },
  'fountain-blue-black': {
    id: 'fountain-blue-black',
    name: 'Fountain Pen (Blue-Black)',
    color: [22, 34, 68],
    baseWidth: 1.76,
    alpha: 0.88,
    dryness: 0.03,
    pooling: 0.50,
    flex: 0.72,
    nibAngle: -38,
    nibContrast: 0.56,
    shading: 0.48,
    wicking: 0.38,
    skipRate: 0.02,
    sheen: 0.58,
    emboss: 0.32
  },
  'fineliner-04': {
    id: 'fineliner-04',
    name: 'Fineliner Felt (0.4mm)',
    color: [20, 21, 24],
    baseWidth: 1.52,
    alpha: 0.96,
    dryness: 0.03,
    pooling: 0.20,
    flex: 0.08,
    wicking: 0.26,
    skipRate: 0.01,
    sheen: 0.12,
    emboss: 0.22
  },
  'pencil': {
    id: 'pencil',
    name: 'Graphite Pencil (#2)',
    color: [64, 66, 68],
    baseWidth: 1.75,
    alpha: 0.72,
    dryness: 0.44,
    pooling: 0.08,
    flex: 0.32,
    wicking: 0.0,
    skipRate: 0.0,
    sheen: 0.65,
    emboss: 0.92
  }
};

export const STYLE_PRESETS = {
  'daniel-natural': {
    id: 'daniel-natural',
    name: "Daniel's Stroke",
    handProfile: 'daniel',
    cursiveJoin: 0,
    fontSize: 17.5,
    penThickness: 1.0,
    inkDarkness: 1.0,
    inkType: 'black-ballpoint',
    slantDeg: 1.5,
    messiness: 0.24,
    irregularity: 0.56,
    floatingWords: 0.62,
    spacingChaos: 0.08,
    baselineJitter: 0.32,
    lineStartWobble: 0.68,
    sizeVariance: 0.42,
    penMistakes: 0.34,
    wordTiltJitter: 0.36,
    pressureVariance: 0.42,
    inkSmudge: 0.24,
    bleedThrough: 0.12,
    naturalQuirks: true,
    letterSpacing: 0.94,
    wordSpacing: 1.24
  },
  'wayne-hand': {
    id: 'wayne-hand',
    name: "Wayne's Hand",
    handProfile: 'wayne',
    cursiveJoin: 0,
    fontSize: 16.0,
    penThickness: 0.90,
    inkDarkness: 0.96,
    inkType: 'black-ballpoint',
    slantDeg: -1.0,
    messiness: 0.28,
    irregularity: 0.46,
    floatingWords: 0.34,
    spacingChaos: 0.22,
    baselineJitter: 0.30,
    lineStartWobble: 0.56,
    sizeVariance: 0.36,
    penMistakes: 0.24,
    wordTiltJitter: 0.32,
    pressureVariance: 0.38,
    inkSmudge: 0.16,
    bleedThrough: 0.10,
    naturalQuirks: true,
    letterSpacing: 0.96,
    wordSpacing: 1.72
  },
  'cj-hand': {
    id: 'cj-hand',
    name: "CJ's Hand",
    handProfile: 'cj',
    cursiveJoin: 0.68,
    fontSize: 16.5,
    penThickness: 1.04,
    inkDarkness: 1.05,
    inkType: 'black-gel',
    slantDeg: 9.0,
    messiness: 0.36,
    irregularity: 0.50,
    floatingWords: 0.22,
    spacingChaos: 0.16,
    baselineJitter: 0.30,
    lineStartWobble: 0.46,
    sizeVariance: 0.36,
    penMistakes: 0.34,
    wordTiltJitter: 0.28,
    pressureVariance: 0.44,
    inkSmudge: 0.26,
    bleedThrough: 0.14,
    naturalQuirks: true,
    letterSpacing: 0.87,
    wordSpacing: 1.50
  },
  'highly-irregular': {
    id: 'highly-irregular',
    name: 'Highly Irregular / Raw',
    handProfile: 'daniel',
    cursiveJoin: 0.15,
    slantDeg: 3.5,
    messiness: 0.85,
    irregularity: 0.90,
    floatingWords: 0.86,
    spacingChaos: 0.85,
    baselineJitter: 0.82,
    lineStartWobble: 0.90,
    sizeVariance: 0.84,
    penMistakes: 0.55,
    bleedThrough: 0.15,
    naturalQuirks: true,
    letterSpacing: 0.90,
    wordSpacing: 1.32
  },
  'rushed-notes': {
    id: 'rushed-notes',
    name: 'Fast / Rushed Notes',
    handProfile: 'daniel',
    cursiveJoin: 0.28,
    slantDeg: 7.5,
    messiness: 0.78,
    irregularity: 0.76,
    floatingWords: 0.72,
    spacingChaos: 0.74,
    baselineJitter: 0.68,
    lineStartWobble: 0.78,
    sizeVariance: 0.68,
    penMistakes: 0.42,
    bleedThrough: 0.14,
    naturalQuirks: true,
    letterSpacing: 0.84,
    wordSpacing: 1.28
  },
  'neat-careful': {
    id: 'neat-careful',
    name: 'Neat & Careful',
    handProfile: 'daniel',
    cursiveJoin: 0,
    slantDeg: 1.0,
    messiness: 0.18,
    irregularity: 0.20,
    floatingWords: 0.14,
    spacingChaos: 0.18,
    baselineJitter: 0.20,
    lineStartWobble: 0.22,
    sizeVariance: 0.18,
    penMistakes: 0.05,
    bleedThrough: 0.06,
    naturalQuirks: false,
    letterSpacing: 1.02,
    wordSpacing: 1.12
  }
};

const HORIZONTAL_PROPORTION = 1.22;

// Pre-allocated scratch typed arrays (zero per-stroke heap allocations!)
const PERTURB_BUF = new Float32Array(256); // up to 128 control points
const PERTURB_P_BUF = new Float32Array(128); // optional per-control-point pressure
const SAMPLE_BUF = new Float32Array(1024); // up to 512 sampled points
const SAMPLE_P_BUF = new Float32Array(512); // interpolated per-sample pressure

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRand(rand) {
  return (rand() + rand() + rand() - 1.5) * 0.6666667;
}

/**
 * Zero-allocation Catmull-Rom spline sampler writing into SAMPLE_BUF (+ optional pressure).
 */
function sampleCatmullRomIntoBuf(inBuf, ptCount, inPressure = null, hasPressure = false) {
  if (ptCount <= 1) {
    if (ptCount === 1) {
      SAMPLE_BUF[0] = inBuf[0];
      SAMPLE_BUF[1] = inBuf[1];
      if (hasPressure) SAMPLE_P_BUF[0] = inPressure[0];
    }
    return ptCount;
  }

  let outCount = 0;
  if (ptCount === 2) {
    const x0 = inBuf[0], y0 = inBuf[1];
    const x1 = inBuf[2], y1 = inBuf[3];
    const segDist = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(3, Math.min(8, Math.round(segDist * 0.34)));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      SAMPLE_BUF[outCount * 2] = x0 + (x1 - x0) * t;
      SAMPLE_BUF[outCount * 2 + 1] = y0 + (y1 - y0) * t;
      if (hasPressure) SAMPLE_P_BUF[outCount] = inPressure[0] + (inPressure[1] - inPressure[0]) * t;
      outCount++;
    }
    return outCount;
  }

  for (let i = 0; i < ptCount - 1; i++) {
    const idx0 = i > 0 ? i - 1 : 0;
    const idx1 = i;
    const idx2 = i + 1;
    const idx3 = i + 2 < ptCount ? i + 2 : ptCount - 1;

    const p0x = inBuf[idx0 * 2], p0y = inBuf[idx0 * 2 + 1];
    const p1x = inBuf[idx1 * 2], p1y = inBuf[idx1 * 2 + 1];
    const p2x = inBuf[idx2 * 2], p2y = inBuf[idx2 * 2 + 1];
    const p3x = inBuf[idx3 * 2], p3y = inBuf[idx3 * 2 + 1];

    const segDist = Math.hypot(p2x - p1x, p2y - p1y);
    const steps = Math.max(2, Math.min(7, Math.round(segDist * 0.38)));

    const ax = 2 * p1x;
    const bx = -p0x + p2x;
    const cx = 2 * p0x - 5 * p1x + 4 * p2x - p3x;
    const dx = -p0x + 3 * p1x - 3 * p2x + p3x;

    const ay = 2 * p1y;
    const by = -p0y + p2y;
    const cy = 2 * p0y - 5 * p1y + 4 * p2y - p3y;
    const dy = -p0y + 3 * p1y - 3 * p2y + p3y;

    const pr1 = hasPressure ? inPressure[idx1] : 1.0;
    const pr2 = hasPressure ? inPressure[idx2] : 1.0;

    for (let s = 0; s < steps; s++) {
      if (outCount >= 510) break;
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      SAMPLE_BUF[outCount * 2] = 0.5 * (ax + bx * t + cx * t2 + dx * t3);
      SAMPLE_BUF[outCount * 2 + 1] = 0.5 * (ay + by * t + cy * t2 + dy * t3);
      if (hasPressure) SAMPLE_P_BUF[outCount] = pr1 + (pr2 - pr1) * t;
      outCount++;
    }
  }

  if (outCount < 512) {
    SAMPLE_BUF[outCount * 2] = inBuf[(ptCount - 1) * 2];
    SAMPLE_BUF[outCount * 2 + 1] = inBuf[(ptCount - 1) * 2 + 1];
    if (hasPressure) SAMPLE_P_BUF[outCount] = inPressure[ptCount - 1];
    outCount++;
  }
  return outCount;
}

function measureWordWidth(word, scale, letterSpacing, customGlyphs, handProfile = 'daniel', dynamicProfiles = null) {
  let w = 0;
  const scaleX = scale * HORIZONTAL_PROPORTION;
  const factor = 0.90 + (letterSpacing - 1) * 0.55;
  const gap = scaleX * 0.055 * letterSpacing;
  for (let i = 0; i < word.length; i++) {
    const variants = getGlyphVariants(word[i], customGlyphs, handProfile, dynamicProfiles);
    const gw = variants ? variants[0].w : 0.55;
    w += gw * scaleX * factor;
    if (i < word.length - 1) w += gap;
  }
  return w;
}

export function layoutPages(text, config, customGlyphs = {}, dynamicProfiles = null) {
  const format = PAGE_FORMATS[config.pageFormat] || PAGE_FORMATS['half-crosswise'];
  const preset = PAPER_PRESETS[config.paperType] || PAPER_PRESETS['yellow-pad'];
  const paperW = format.width;
  const paperH = format.height;

  const lineSpacing = config.lineSpacing || preset.defaultLineSpacingPx;
  const headerHeight = Math.round(paperH * (config.topMarginRatio ?? preset.headerRatio));
  const firstLineY = headerHeight + lineSpacing;
  const bottomLimit = paperH - Math.max(26, lineSpacing * 0.7);
  const maxLinesPerPage = Math.max(1, Math.floor((bottomLimit - firstLineY) / lineSpacing) + 1);

  const showMargin =
    config.showMarginLine !== undefined ? config.showMarginLine : preset.showMarginLine;
  const baseLeftMargin = showMargin
    ? Math.max(config.leftMarginPx, Math.round(paperW * 0.125))
    : config.leftMarginPx;
  const rightMargin = config.rightMarginPx;
  const maxLineWidth = Math.max(180, paperW - baseLeftMargin - rightMargin);

  const scale = config.fontSize;
  const spaceWidth = scale * HORIZONTAL_PROPORTION * 0.68 * config.wordSpacing;
  const rand = mulberry32((config.seed || 101) + 55);
  const chaos = config.spacingChaos ?? 0.08;

  const paragraphs = (text || '').replace(/\r\n/g, '\n').split('\n');
  const allLines = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx];
    if (para.trim() === '') {
      allLines.push({ tokens: [], indentPx: 0 });
      continue;
    }

    const leadingMatch = para.match(/^([ \t]+)/);
    let indentPx = 0;
    if (leadingMatch) {
      const leadStr = leadingMatch[1].replace(/\t/g, '    ');
      indentPx = leadStr.length * spaceWidth * 0.85;
    }

    const words = para.trim().split(/([ ]+)/).filter((t) => t.length > 0);
    let currentLineTokens = [];
    let currentWidth = indentPx;
    let isFirstLineOfPara = true;
    let lineBudget = maxLineWidth * (0.95 + rand() * 0.06);

    for (let i = 0; i < words.length; i++) {
      const tok = words[i];
      if (tok.charCodeAt(0) === 32) {
        const extraSpaces = tok.length;
        let jitter = 1 + gaussianRand(rand) * (0.18 + chaos * 0.42);
        if (chaos > 0.2 && rand() < chaos * 0.14) {
          jitter += 0.45 + rand() * (0.75 * chaos);
        } else if (chaos > 0.2 && rand() < chaos * 0.12) {
          jitter *= 0.72;
        }
        const w = Math.max(spaceWidth * 0.55, spaceWidth * extraSpaces * jitter);
        if (currentLineTokens.length > 0) {
          currentLineTokens.push({ type: 'space', width: w });
          currentWidth += w;
        }
        continue;
      }

      const wordW = measureWordWidth(
        tok,
        scale,
        config.letterSpacing,
        customGlyphs,
        config.handProfile || 'daniel',
        dynamicProfiles
      );

      // Right-margin squeeze: like real humans, squeeze a word slightly (up to 11%) if it almost fits!
      const overshoot = currentWidth + wordW - lineBudget;
      const canSqueeze =
        currentLineTokens.length > 0 &&
        overshoot > 0 &&
        overshoot < wordW * 0.14 &&
        wordW < maxLineWidth * 0.34 &&
        rand() < 0.62;

      if (canSqueeze) {
        const squeezeFactor = Math.max(0.86, (lineBudget - currentWidth) / wordW);
        currentLineTokens.push({ type: 'word', text: tok, width: wordW * squeezeFactor, squeeze: squeezeFactor });
        currentWidth += wordW * squeezeFactor;
      } else if (currentLineTokens.length > 0 && currentWidth + wordW > lineBudget) {
        while (
          currentLineTokens.length > 0 &&
          currentLineTokens[currentLineTokens.length - 1].type === 'space'
        ) {
          currentLineTokens.pop();
        }
        allLines.push({
          tokens: currentLineTokens,
          indentPx: isFirstLineOfPara ? indentPx : 0
        });
        currentLineTokens = [{ type: 'word', text: tok, width: wordW, squeeze: 1.0 }];
        currentWidth = wordW;
        isFirstLineOfPara = false;
        lineBudget = maxLineWidth * (0.94 + rand() * 0.07);
      } else {
        currentLineTokens.push({ type: 'word', text: tok, width: wordW, squeeze: 1.0 });
        currentWidth += wordW;
      }
    }

    if (currentLineTokens.length > 0) {
      allLines.push({
        tokens: currentLineTokens,
        indentPx: isFirstLineOfPara ? indentPx : 0
      });
    }
  }

  const pages = [];
  for (let i = 0; i < allLines.length; i += maxLinesPerPage) {
    pages.push(allLines.slice(i, i + maxLinesPerPage));
  }
  if (pages.length === 0) pages.push([]);

  return {
    pages,
    paperW,
    paperH,
    firstLineY,
    lineSpacing,
    baseLeftMargin,
    maxLinesPerPage
  };
}

/**
 * Transforms, perturbs, samples, and emits a single stroke using Kinematic Variable-Width Ribbons.
 * Returns { startX, startY, endX, endY, endTx, endTy } for anchor-aware cursive co-articulation!
 */
function collectNaturalStroke(
  batch,
  rawPts,
  originX,
  originY,
  transform,
  ink,
  rand,
  messiness,
  irregularity,
  pressureVar,
  isRetrace,
  tailStretch = 0,
  strokePass = 0
) {
  const rawCount = rawPts ? rawPts.length : 0;
  if (rawCount === 0 || rawCount > 120) return null;

  const { scaleX, scaleY, slantRad, strokeScale } = transform;

  const strokeShiftX = gaussianRand(rand) * (0.014 + irregularity * 0.068);
  const strokeShiftY = gaussianRand(rand) * (0.012 + irregularity * 0.060);
  const strokeStretchX = 1 + gaussianRand(rand) * (0.028 + irregularity * 0.14);
  const strokeStretchY = 1 + gaussianRand(rand) * (0.028 + irregularity * 0.13);
  const strokeTilt = gaussianRand(rand) * (0.018 + messiness * 0.088);
  const tanSlant = Math.tan(slantRad + strokeTilt);

  const startOvershootX = gaussianRand(rand) * (0.01 + messiness * 0.044);
  const startOvershootY = gaussianRand(rand) * (0.01 + messiness * 0.038);
  const endOvershootX = gaussianRand(rand) * (0.012 + messiness * 0.050) + tailStretch;
  const endOvershootY = gaussianRand(rand) * (0.01 + messiness * 0.040);

  const bowX = gaussianRand(rand) * (0.012 + messiness * 0.050);
  const bowY = gaussianRand(rand) * (0.010 + messiness * 0.042);

  let ptCount = rawCount;
  const invCount = rawCount > 1 ? 1 / (rawCount - 1) : 0;
  let hasCapturedPressure = false;

  for (let idx = 0; idx < rawCount; idx++) {
    const pt = rawPts[idx];
    const px = pt[0];
    const py = pt[1];
    if (pt.length >= 3 && typeof pt[2] === 'number') {
      hasCapturedPressure = true;
      PERTURB_P_BUF[idx] = pt[2];
    } else {
      PERTURB_P_BUF[idx] = 1.0;
    }

    const u = idx * invCount;
    const midWeight = Math.sin(u * Math.PI);
    const startW = u < 0.4 ? 1 - u * 2.5 : 0;
    const endW = u > 0.6 ? (u - 0.6) * 2.5 : 0;

    const sx =
      px * strokeStretchX +
      strokeShiftX +
      bowX * midWeight +
      startOvershootX * startW +
      endOvershootX * endW;
    const baseY = py < -1.05 ? -1.05 + (py + 1.05) * 0.85 : py;
    const sy =
      baseY * strokeStretchY +
      strokeShiftY +
      bowY * midWeight +
      startOvershootY * startW +
      endOvershootY * endW;

    PERTURB_BUF[idx * 2] = originX + (sx - sy * tanSlant) * scaleX;
    PERTURB_BUF[idx * 2 + 1] = originY + sy * scaleY;
  }

  if (ptCount === 1) {
    const cx = PERTURB_BUF[0], cy = PERTURB_BUF[1];
    const rx = ink.baseWidth * strokeScale * 0.66;
    const ry = ink.baseWidth * strokeScale * 0.56;
    batch.dots.moveTo(cx + rx, cy);
    batch.dots.ellipse(cx, cy, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    return { startX: cx, startY: cy, endX: cx, endY: cy, endTx: 1, endTy: 0 };
  }

  if (ptCount === 2) {
    const x0 = PERTURB_BUF[0], y0 = PERTURB_BUF[1];
    const x1 = PERTURB_BUF[2], y1 = PERTURB_BUF[3];
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d < scaleY * 0.16) {
      const cx = (x0 + x1) * 0.5;
      const cy = (y0 + y1) * 0.5;
      const rx = ink.baseWidth * strokeScale * 0.66;
      const ry = ink.baseWidth * strokeScale * 0.56;
      batch.dots.moveTo(cx + rx, cy);
      batch.dots.ellipse(cx, cy, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
      return { startX: cx, startY: cy, endX: cx, endY: cy, endTx: 1, endTy: 0 };
    }
    if (d > scaleY * 0.45) {
      PERTURB_BUF[4] = x1;
      PERTURB_BUF[5] = y1;
      PERTURB_BUF[2] = (x0 + x1) * 0.5 + bowX * scaleX * 0.85;
      PERTURB_BUF[3] = (y0 + y1) * 0.5 + bowY * scaleY * 0.65;
      if (hasCapturedPressure) {
        PERTURB_P_BUF[2] = PERTURB_P_BUF[1];
        PERTURB_P_BUF[1] = (PERTURB_P_BUF[0] + PERTURB_P_BUF[2]) * 0.5;
      }
      ptCount = 3;
    }
  }

  const outCount = sampleCatmullRomIntoBuf(PERTURB_BUF, ptCount, PERTURB_P_BUF, hasCapturedPressure);
  if (outCount < 2) return null;

  const endIdx = (outCount - 1) * 2;
  const prevEndIdx = (outCount - 2) * 2;
  const endTx = SAMPLE_BUF[endIdx] - SAMPLE_BUF[prevEndIdx];
  const endTy = SAMPLE_BUF[endIdx + 1] - SAMPLE_BUF[prevEndIdx + 1];
  const endpoints = {
    startX: SAMPLE_BUF[0],
    startY: SAMPLE_BUF[1],
    endX: SAMPLE_BUF[endIdx],
    endY: SAMPLE_BUF[endIdx + 1],
    endTx,
    endTy
  };

  if (isRetrace) {
    batch.retrace.moveTo(SAMPLE_BUF[0], SAMPLE_BUF[1]);
    for (let i = 1; i < outCount; i++) {
      batch.retrace.lineTo(SAMPLE_BUF[i * 2], SAMPLE_BUF[i * 2 + 1]);
    }
    return endpoints;
  }

  // Kinematic variable-width ribbon synthesis (alternating pass A/B creates real ink-crossing darkening)
  computeStrokeKinematics(
    SAMPLE_BUF,
    outCount,
    WIDTH_BUF,
    ALPHA_BUF,
    ink,
    pressureVar,
    strokeScale,
    rand,
    hasCapturedPressure ? SAMPLE_P_BUF : null
  );
  emitKinematicRibbon(batch, SAMPLE_BUF, outCount, WIDTH_BUF, ALPHA_BUF, ink, rand, pressureVar, strokePass);

  return endpoints;
}

/**
 * Stateful Renderer instance with 3-tier offscreen caches + WebGL2 GPU compositor.
 */
export class HandwritingRenderer {
  constructor() {
    this.paperCanvas = null;
    this.paperKey = '';
    this.paperVersion = 0;
    this.paperInfo = null;

    this.inkCanvas = null;
    this.inkKey = '';
    this.inkVersion = 0;
    this.lastLayoutMeta = null;

    this.deskCanvas = null;
    this.deskKey = '';

    this.workPaper2D = null;
    this.glCompositor = new WebGLPaperCompositor();
  }

  _ensure(existing, w, h) {
    if (existing && existing.width === w && existing.height === h) return existing;
    return createSurface(w, h);
  }

  render(
    targetCanvas,
    text,
    config,
    pageIndex = 0,
    customGlyphs = {},
    exportScale = 1,
    customGlyphVersion = 0,
    dynamicProfiles = null
  ) {
    const tStart = performance.now();

    const format = PAGE_FORMATS[config.pageFormat] || PAGE_FORMATS['half-crosswise'];
    const paperW = format.width;
    const paperH = format.height;
    const dpr = exportScale;
    const pwPx = Math.round(paperW * dpr);
    const phPx = Math.round(paperH * dpr);

    const inkKey = [
      paperW, paperH, dpr,
      config.paperType, config.lineSpacing, config.topMarginRatio, config.showMarginLine,
      config.leftMarginPx, config.rightMarginPx,
      config.inkType, config.fontSize, config.penThickness, config.inkDarkness,
      config.letterSpacing, config.wordSpacing,
      config.slantDeg, config.messiness, config.irregularity, config.floatingWords,
      config.spacingChaos, config.baselineJitter, config.lineStartWobble,
      config.sizeVariance, config.penMistakes, config.wordTiltJitter, config.pressureVariance,
      config.inkSmudge, config.bleedThrough || 0, config.naturalQuirks,
      config.handProfile || 'daniel', config.cursiveJoin || 0,
      config.seed, pageIndex, customGlyphVersion, text
    ].join('|');

    const inkDirty = this.inkKey !== inkKey || !this.inkCanvas || !this.lastLayoutMeta;

    // 1. TIER 1 CACHE: Base Paper Surface
    let clampedPage = this.lastLayoutMeta ? this.lastLayoutMeta.currentPage : pageIndex;
    let layout = null;
    if (inkDirty) {
      layout = layoutPages(text, config, customGlyphs, dynamicProfiles);
      clampedPage = Math.max(0, Math.min(pageIndex, layout.pages.length - 1));
    }

    const paperCrease = config.lighting?.paperCrease ?? 0;
    const topTearEdge = !!config.topTearEdge;
    const paperKey = `${pwPx}x${phPx}|${config.paperType}|${config.lineSpacing}|${config.topMarginRatio}|${config.showMarginLine}|${config.paperTextureStrength}|${paperCrease}|${topTearEdge}|${(config.seed || 42) + clampedPage * 313}`;
    const paperDirty = this.paperKey !== paperKey || !this.paperCanvas;

    if (paperDirty) {
      this.paperCanvas = this._ensure(this.paperCanvas, pwPx, phPx);
      const bpCtx = this.paperCanvas.getContext('2d');
      bpCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.paperInfo = drawPaperSheet(bpCtx, paperW, paperH, {
        paperType: config.paperType,
        lineSpacing: config.lineSpacing,
        topMarginRatio: config.topMarginRatio,
        showMarginLine: config.showMarginLine,
        paperTextureStrength: config.paperTextureStrength,
        paperCrease,
        topTearEdge,
        seed: (config.seed || 42) + clampedPage * 313
      });
      this.paperKey = paperKey;
      this.paperVersion++;
    }

    const ink = INK_PRESETS[config.inkType] || INK_PRESETS['black-ballpoint'];

    // 2. TIER 2 CACHE: Handwriting Ink Layer
    if (inkDirty) {
      const { pages, firstLineY, lineSpacing, baseLeftMargin, maxLinesPerPage } = layout;
      const lines = pages[clampedPage] || [];

      const effectiveInk = {
        ...ink,
        baseWidth: ink.baseWidth * (config.penThickness ?? 1.0),
        alpha: Math.min(0.99, ink.alpha * (config.inkDarkness ?? 1.0))
      };

      const baseSeed = (config.seed || 42) + clampedPage * 7919 + 17;
      const rand = mulberry32(baseSeed);
      const scale = config.fontSize;
      const strokeScale = Math.max(0.68, scale / 15.5);
      const baseSlantRad = ((config.slantDeg ?? 1.5) * Math.PI) / 180;
      const lastVariantUsed = Object.create(null);

      const batch = {
        ribbonLight: new Path2D(),
        ribbonMed: new Path2D(),
        ribbonMedB: new Path2D(),
        ribbonFirm: new Path2D(),
        ribbonFirmB: new Path2D(),
        wickHalo: new Path2D(),
        drySkip: new Path2D(),
        cursiveJoins: new Path2D(),
        dragTrail: new Path2D(),
        dry: new Path2D(),
        pressureAccent: new Path2D(),
        retrace: new Path2D(),
        smudgeHalo: new Path2D(),
        smudgeStreak: new Path2D(),
        shading: new Path2D(),
        dots: new Path2D(),
        pools: new Path2D()
      };

      const baselineLift = this.paperInfo.isRuled ? -1.5 : 0;
      const wobble = config.lineStartWobble ?? 0.68;
      const floating = config.floatingWords ?? 0.26;
      const irreg = config.irregularity ?? 0.48;
      const spacingChaos = config.spacingChaos ?? 0.08;
      const penMistakes = config.penMistakes ?? 0.34;
      const sizeVar = config.sizeVariance ?? 0.32;
      const baseJit = config.baselineJitter ?? 0.38;
      const wordTilt = config.wordTiltJitter ?? 0.36;
      const pressureVar = config.pressureVariance ?? 0.42;
      const inkSmudge = config.inkSmudge ?? 0.24;
      const bleedThrough = config.bleedThrough ?? 0.10;
      const handProfile = config.handProfile || 'daniel';
      const cursiveJoin = config.cursiveJoin ?? 0;

      // Correlated paragraph-level fatigue & margin creep
      let cumulativeMarginCreep = 0;

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const lineObj = lines[lineIdx];

        // Smooth biomechanical margin creep across consecutive lines
        const macroLineNoise = valueNoise1D(lineIdx * 0.45, baseSeed + 101);
        cumulativeMarginCreep = cumulativeMarginCreep * 0.72 + macroLineNoise * (5.5 * wobble);

        let lineStartJitter = gaussianRand(rand) * 14 * wobble + cumulativeMarginCreep;
        if (wobble > 0.35 && rand() < wobble * 0.24) {
          lineStartJitter += (rand() > 0.35 ? 1 : -0.6) * (8 + rand() * 14 * wobble);
        }
        let cursorX = Math.max(12, baseLeftMargin + lineObj.indentPx + lineStartJitter);

        // Subtle fatigue slant/looseness progression down the page
        const fatigueRatio = lines.length > 4 ? lineIdx / Math.max(10, lines.length) : 0;
        const lineMessiness = Math.min(1, config.messiness + fatigueRatio * 0.07);

        const gridTight = this.paperInfo.isGrid ? 0.32 : 1.0;
        const lineFloatBias = (-rand() * 3.6 * floating + gaussianRand(rand) * 1.6 * floating) * gridTight;
        const baseLineY = firstLineY + lineIdx * lineSpacing + baselineLift + lineFloatBias;
        const lineSlope = (this.paperInfo.isRuled
          ? gaussianRand(rand) * (0.0028 + floating * 0.0052)
          : gaussianRand(rand) * (0.0085 + floating * 0.0085)) * gridTight;
        const lineWavePhase = rand() * Math.PI * 2;
        const lineWaveAmp = (this.paperInfo.isRuled
          ? (1.1 + floating * 3.2) * baseJit
          : (3.0 + floating * 4.8) * baseJit) * gridTight;

        for (let tIdx = 0; tIdx < lineObj.tokens.length; tIdx++) {
          const tok = lineObj.tokens[tIdx];
          if (tok.type === 'space') {
            cursorX += tok.width;
            continue;
          }

          const wordSqueeze = tok.squeeze || 1.0;

          let wordFloatY = gaussianRand(rand) * (1.7 + floating * 4.0) * gridTight;
          if (floating > 0.2 && rand() < floating * 0.36) {
            wordFloatY -= (2.0 + rand() * (5.8 * floating)) * gridTight;
          } else if (floating > 0.3 && rand() < floating * 0.15) {
            wordFloatY += (1.1 + rand() * (3.0 * floating)) * gridTight;
          }

          const wordSlope = gaussianRand(rand) * (0.0075 + floating * 0.020 + wordTilt * 0.030);
          const wordSlantDelta =
            gaussianRand(rand) * (0.028 + irreg * 0.090 + wordTilt * 0.13) +
            fatigueRatio * 0.035;
          const wordScaleXDelta = (1 + gaussianRand(rand) * (0.038 + irreg * 0.10)) * wordSqueeze;
          const wordScaleYDelta = 1 + gaussianRand(rand) * (0.038 + irreg * 0.095);
          const wordKerningBias = (1 + gaussianRand(rand) * (0.075 + spacingChaos * 0.20)) * wordSqueeze;

          let smoothCharY = 0;
          let smoothCharSlant = 0;
          const wordStartX = cursorX;
          const word = tok.text;

          // Anchor-aware previous-glyph kinematics for genuine cursive co-articulation
          let prevExit = null;
          let prevLower = false;
          let prevChar = '';
          let skipNextTCrossbar = false;

          // Rare natural false-start strike-through on longer words when high penMistakes enabled
          if (
            config.naturalQuirks &&
            penMistakes > 0.55 &&
            word.length >= 5 &&
            tIdx > 0 &&
            rand() < (penMistakes - 0.50) * 0.035
          ) {
            const stubStart = cursorX;
            const stubChars = word.slice(0, 2);
            for (let k = 0; k < stubChars.length; k++) {
              const sv = getGlyphVariants(stubChars[k], customGlyphs, handProfile, dynamicProfiles);
              if (!sv) continue;
              const sg = sv[0];
              const stTrans = {
                scaleX: scale * HORIZONTAL_PROPORTION * 0.92,
                scaleY: scale * 0.94,
                slantRad: baseSlantRad + wordSlantDelta,
                strokeScale
              };
              for (let sIdx = 0; sIdx < sg.strokes.length; sIdx++) {
                collectNaturalStroke(
                  batch,
                  sg.strokes[sIdx],
                  cursorX,
                  baseLineY + wordFloatY,
                  stTrans,
                  effectiveInk,
                  rand,
                  lineMessiness,
                  irreg,
                  pressureVar,
                  false
                );
              }
              cursorX += sg.w * stTrans.scaleX * 0.88;
            }
            // Quick diagonal/horizontal strike-through across the false start
            const syMid = baseLineY + wordFloatY - scale * 0.46;
            batch.retrace.moveTo(stubStart - 2, syMid + 2.5);
            batch.retrace.lineTo(cursorX + 3, syMid - 2.5);
            batch.retrace.moveTo(stubStart - 1, syMid - 0.5);
            batch.retrace.lineTo(cursorX + 2, syMid + 1.5);
            cursorX += scale * 0.52;
          }

          for (let cIdx = 0; cIdx < word.length; cIdx++) {
            const ch = word[cIdx];
            const nextCh = cIdx + 1 < word.length ? word[cIdx + 1] : '';
            const isWordFinal = cIdx === word.length - 1;
            const isDoubleLetter = ch === prevChar && ch >= 'a' && ch <= 'z';

            const variants = getGlyphVariants(ch, customGlyphs, handProfile, dynamicProfiles);
            if (!variants) {
              cursorX += scale * 0.5;
              prevLower = false;
              prevExit = null;
              prevChar = ch;
              continue;
            }

            let vIdx = Math.floor(rand() * variants.length);
            if (variants.length > 2 && irreg > 0.45 && rand() < irreg * 0.45) {
              vIdx = variants.length - 1;
            }
            if (variants.length > 1 && (lastVariantUsed[ch] === vIdx || isDoubleLetter)) {
              vIdx = (vIdx + 1 + Math.floor(rand() * (variants.length - 1))) % variants.length;
            }
            lastVariantUsed[ch] = vIdx;
            const glyph = variants[vIdx];

            // Correlated value-noise + local AR(1) micro-bounce
            const macroXNoise = valueNoise1D((cursorX - baseLeftMargin) * 0.0085 + lineIdx * 3.1, baseSeed + 709);
            smoothCharY = smoothCharY * 0.48 + gaussianRand(rand) * (1.0 + baseJit * 2.2) + macroXNoise * (0.9 * baseJit);

            let charFloatPop = 0;
            if (floating > 0.25 && rand() < floating * 0.17) {
              charFloatPop = -(1.3 + rand() * 3.6 * floating);
            } else if (baseJit > 0.35 && rand() < baseJit * 0.13) {
              charFloatPop = 0.9 + rand() * 2.2 * baseJit;
            }

            smoothCharSlant = smoothCharSlant * 0.42 + gaussianRand(rand) * (0.036 + irreg * 0.11);

            // Double letters naturally vary slightly in height (biometric signature!)
            const doubleHeightDelta = isDoubleLetter ? (rand() < 0.65 ? 0.92 : 1.07) : 1.0;

            const charScaleX =
              scale *
              HORIZONTAL_PROPORTION *
              wordScaleXDelta *
              (1 + gaussianRand(rand) * (0.065 + sizeVar * 0.17));
            const charScaleY =
              scale *
              wordScaleYDelta *
              doubleHeightDelta *
              (1 + gaussianRand(rand) * (0.065 + sizeVar * 0.16));
            const charSlant = baseSlantRad + wordSlantDelta + smoothCharSlant;

            const distFromLeft = cursorX - baseLeftMargin;
            const distInWord = cursorX - wordStartX;
            const waveY = Math.sin(distFromLeft * 0.011 + lineWavePhase) * lineWaveAmp;
            const charY =
              baseLineY +
              distFromLeft * lineSlope +
              distInWord * wordSlope +
              waveY +
              wordFloatY +
              smoothCharY +
              charFloatPop;

            if ((ch === ',' || ch === ':' || ch === ';') && cIdx > 0 && rand() < 0.48) {
              cursorX += scale * (0.08 + rand() * (0.14 + spacingChaos * 0.16));
            }

            const transform = { scaleX: charScaleX, scaleY: charScaleY, slantRad: charSlant, strokeScale };
            const isLower = ch >= 'a' && ch <= 'z';

            // Contextual word-final exit tail elongation on flowing letters
            const finalTailStretch =
              isWordFinal && (ch === 'e' || ch === 'n' || ch === 'r' || ch === 's' || ch === 'd' || ch === 'a')
                ? (0.04 + rand() * 0.10) * (0.5 + cursiveJoin * 0.8 + lineMessiness * 0.5)
                : 0;

            // Bigram co-articulation: detect `tt` shared sweeping crossbar
            const isSharedTTFirst =
              config.naturalQuirks && ch === 't' && nextCh === 't' && glyph.strokes.length >= 2 && rand() < 0.72;

            const doOverwrite =
              config.naturalQuirks && penMistakes > 0.05 && rand() < penMistakes * 0.042;
            const doSmudge =
              inkSmudge > 0.02 && rand() < inkSmudge * 0.12;

            let glyphFirstStart = null;
            let glyphLastEnd = null;
            let prevStrokeEndInGlyph = null;

            for (let sIdx = 0; sIdx < glyph.strokes.length; sIdx++) {
              // If previous 't' already drew a shared double-t crossbar, skip this 't's crossbar stroke
              if (skipNextTCrossbar && ch === 't' && sIdx === glyph.strokes.length - 1) {
                skipNextTCrossbar = false;
                continue;
              }

              let strokePts = glyph.strokes[sIdx];

              // Stretch the crossbar of the first 't' across both 't' stems!
              if (isSharedTTFirst && sIdx === glyph.strokes.length - 1 && strokePts.length >= 2) {
                const p0 = strokePts[0];
                const pLast = strokePts[strokePts.length - 1];
                const barWidth = Math.max(0.45, pLast[0] - p0[0]);
                strokePts = [
                  p0,
                  [p0[0] + barWidth * 1.15, (p0[1] + pLast[1]) * 0.5 - 0.04],
                  [p0[0] + barWidth * 2.25, pLast[1] - 0.06]
                ];
                skipNextTCrossbar = true;
              }

              const isFinalStroke = sIdx === glyph.strokes.length - 1;
              // Smooth ballpoint ink-flow surge across the page (subtle natural roller-paste ebb & flow)
              const inkFlowWave = 1.0 + valueNoise1D((cursorX * 0.012) + lineIdx * 2.3, baseSeed + 911) * 0.09;
              const strokeInk = {
                ...effectiveInk,
                alpha: Math.min(0.99, effectiveInk.alpha * inkFlowWave)
              };
              const endpoints = collectNaturalStroke(
                batch,
                strokePts,
                cursorX,
                charY,
                transform,
                strokeInk,
                rand,
                lineMessiness,
                irreg,
                pressureVar,
                false,
                isFinalStroke ? finalTailStretch : 0,
                sIdx
              );

              if (endpoints) {
                if (!glyphFirstStart) glyphFirstStart = endpoints;
                glyphLastEnd = endpoints;

                // Subtle fast pen-lift hairline drag between strokes of the same letter
                if (
                  prevStrokeEndInGlyph &&
                  lineMessiness > 0.28 &&
                  rand() < lineMessiness * 0.18
                ) {
                  const dragDist = Math.hypot(
                    endpoints.startX - prevStrokeEndInGlyph.endX,
                    endpoints.startY - prevStrokeEndInGlyph.endY
                  );
                  if (dragDist > 2.5 && dragDist < scale * 1.55) {
                    batch.dragTrail.moveTo(prevStrokeEndInGlyph.endX, prevStrokeEndInGlyph.endY);
                    batch.dragTrail.lineTo(endpoints.startX, endpoints.startY);
                  }
                }
                prevStrokeEndInGlyph = endpoints;
              }

              if (doSmudge && (isFinalStroke || rand() < 0.42)) {
                const smx = cursorX + glyph.w * charScaleX * (0.25 + rand() * 0.55);
                const smy = charY - charScaleY * (0.12 + rand() * 0.52);
                const streakLen = (6 + rand() * 14 * (0.5 + inkSmudge)) * strokeScale;
                const streakDy = (rand() - 0.45) * 2.2 * strokeScale;
                batch.smudgeHalo.moveTo(smx - 1.5, smy);
                batch.smudgeHalo.lineTo(smx + streakLen * 0.55, smy + streakDy * 0.5);
                batch.smudgeStreak.moveTo(smx, smy);
                batch.smudgeStreak.lineTo(smx + streakLen, smy + streakDy);
                if (rand() < 0.55) {
                  batch.smudgeStreak.moveTo(smx + 1.2, smy + 1.8 * strokeScale);
                  batch.smudgeStreak.lineTo(
                    smx + streakLen * 0.72,
                    smy + 1.8 * strokeScale + streakDy * 0.6
                  );
                }
              }

              if (doOverwrite || (config.naturalQuirks && penMistakes > 0.05 && rand() < penMistakes * 0.030)) {
                collectNaturalStroke(
                  batch,
                  strokePts,
                  cursorX + gaussianRand(rand) * 1.4,
                  charY + gaussianRand(rand) * 1.3,
                  transform,
                  effectiveInk,
                  rand,
                  lineMessiness * 0.7,
                  irreg * 0.7,
                  pressureVar,
                  true
                );
              }
            }

            // Anchor-aware cursive co-articulation bridge (connects real stroke endpoints smoothly!)
            if (
              cursiveJoin > 0.05 &&
              prevLower &&
              isLower &&
              prevExit &&
              glyphFirstStart &&
              rand() < cursiveJoin
            ) {
              const x0 = prevExit.endX;
              const y0 = prevExit.endY;
              const x1 = glyphFirstStart.startX;
              const y1 = glyphFirstStart.startY;
              const dist = Math.hypot(x1 - x0, y1 - y0);
              // Prevent bridges from slashing diagonally across open counter letters (c/a/d/g/o/q)
              // or dropping a false right leg from high-shoulder 'r' down to the baseline
              const crossesCounter = 'acdgopq'.includes(ch) && (y0 - y1) > scale * 0.32;
              const dropsFromHighExit = prevChar === 'r' || (y1 - y0) > scale * 0.35;
              if (!crossesCounter && !dropsFromHighExit && dist > 1.5 && dist < scale * 1.65 && x1 > x0 - scale * 0.18) {
                // Smooth cubic Bezier tangent-aligned exit -> swooping under-curve -> entry
                const c1x = x0 + Math.max(1.8, dist * 0.34);
                const c1y = y0 + Math.min(2.6, Math.max(-1.5, prevExit.endTy * 0.35 + 1.2));
                const c2x = x1 - Math.max(1.8, dist * 0.32);
                const c2y = Math.max(y0, y1) + 1.0;
                batch.cursiveJoins.moveTo(x0, y0);
                batch.cursiveJoins.bezierCurveTo(c1x, c1y, c2x, c2y, x1, y1);
              }
            } else if (
              prevExit &&
              glyphFirstStart &&
              lineMessiness > 0.36 &&
              isLower &&
              prevLower &&
              rand() < lineMessiness * 0.14
            ) {
              // Subtle ballpoint hover-drag hairline between letters in fast print
              const dist = Math.hypot(glyphFirstStart.startX - prevExit.endX, glyphFirstStart.startY - prevExit.endY);
              if (dist > 2 && dist < scale * 1.25) {
                batch.dragTrail.moveTo(prevExit.endX, prevExit.endY);
                batch.dragTrail.lineTo(glyphFirstStart.startX, glyphFirstStart.startY);
              }
            }

            let kernJitter = gaussianRand(rand) * scale * (0.042 + spacingChaos * 0.15);
            if (spacingChaos > 0.3 && rand() < spacingChaos * 0.15) {
              kernJitter -= scale * (0.08 + rand() * 0.09 * spacingChaos);
            }
            const advance =
              glyph.w * charScaleX * (0.89 + (config.letterSpacing - 1) * 0.55) * wordKerningBias +
              scale * HORIZONTAL_PROPORTION * 0.052 * config.letterSpacing * wordSqueeze +
              kernJitter;

            prevExit = glyphLastEnd;
            prevLower = isLower && ch !== 'x' && ch !== 'z';
            prevChar = ch;

            cursorX += Math.max(scale * 0.22, advance);
          }
        }
      }

      this.inkCanvas = this._ensure(this.inkCanvas, pwPx, phPx);
      const iCtx = this.inkCanvas.getContext('2d');
      iCtx.setTransform(1, 0, 0, 1, 0, 0);
      iCtx.clearRect(0, 0, pwPx, phPx);
      iCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      iCtx.lineCap = 'round';
      iCtx.lineJoin = 'round';

      const [ir, ig, ib] = effectiveInk.color;
      const bw = effectiveInk.baseWidth * strokeScale;
      const ba = effectiveInk.alpha;
      const pSpread = 0.08 + pressureVar * 0.24;

      // 0. Subtle Back-Page Bleed-Through Ghosting (reversed faint ink on thin paper)
      if (bleedThrough > 0.02 && lines.length > 0) {
        iCtx.save();
        iCtx.translate(paperW, 0);
        iCtx.scale(-1, 1);
        iCtx.translate(gaussianRand(rand) * 18, lineSpacing * 0.38);
        iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${(bleedThrough * 0.055).toFixed(4)})`;
        iCtx.fill(batch.ribbonMed);
        iCtx.fill(batch.ribbonFirm);
        iCtx.restore();
      }

      // 1. Hand-drag smudge halo & streaks
      if (inkSmudge > 0.02) {
        const smAlpha = Math.min(0.32, ba * (0.05 + inkSmudge * 0.14));
        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(smAlpha * 0.42).toFixed(3)})`;
        iCtx.lineWidth = Math.max(2.6, bw * (3.6 + inkSmudge * 2.4));
        iCtx.stroke(batch.smudgeHalo);

        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(smAlpha * 0.72).toFixed(3)})`;
        iCtx.lineWidth = Math.max(1.5, bw * (1.8 + inkSmudge * 1.1));
        iCtx.stroke(batch.smudgeStreak);

        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(smAlpha * 0.35).toFixed(3)})`;
        iCtx.lineWidth = Math.max(2.2, bw * (2.9 + inkSmudge * 1.6));
        iCtx.stroke(batch.smudgeStreak);
      }

      // 2. Capillary cellulose ink wicking halo (gel / fountain / fineliner)
      if ((effectiveInk.wicking || 0) > 0.04) {
        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * effectiveInk.wicking * 0.28).toFixed(3)})`;
        iCtx.lineWidth = Math.max(1.2, bw * 1.48);
        iCtx.stroke(batch.wickHalo);
      }

      // 3. Fast hover-drag hairlines
      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.14).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.42, bw * 0.36);
      iCtx.stroke(batch.dragTrail);

      // 4. Anchor-aware cursive bridges
      if (cursiveJoin > 0.05) {
        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.76).toFixed(3)})`;
        iCtx.lineWidth = Math.max(0.55, bw * 0.68);
        iCtx.stroke(batch.cursiveJoins);
      }

      // 5. Kinematic Variable-Width Ink Ribbons (Pass A + Pass B for true ink-crossing darkening!)
      const inkShading = effectiveInk.shading || 0;
      const lightAlpha = inkShading > 0.05
        ? Math.max(0.42, ba * 0.64)
        : Math.max(0.44, ba * (0.80 - pSpread * 0.42));
      iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${lightAlpha.toFixed(3)})`;
      iCtx.fill(batch.ribbonLight);

      const medAlpha = inkShading > 0.05 ? Math.max(0.54, ba * 0.82) : Math.max(0.55, ba * 0.86);
      iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${medAlpha.toFixed(3)})`;
      iCtx.fill(batch.ribbonMed);
      iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${(medAlpha * 0.96).toFixed(3)})`;
      iCtx.fill(batch.ribbonMedB);

      const firmAlpha = Math.min(0.96, ba * (0.93 + pSpread * 0.12));
      iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${firmAlpha.toFixed(3)})`;
      iCtx.fill(batch.ribbonFirm);
      iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${(firmAlpha * 0.96).toFixed(3)})`;
      iCtx.fill(batch.ribbonFirmB);

      // 5b. Fountain pen liquid-dye shading & stroke-end pooling depth
      if (inkShading > 0.05) {
        const sr = Math.max(0, ir - 8);
        const sg = Math.max(0, ig - 10);
        const sb = Math.max(0, ib - 10);
        iCtx.fillStyle = `rgba(${sr}, ${sg}, ${sb}, ${Math.min(0.55, ba * inkShading * 0.72).toFixed(3)})`;
        iCtx.fill(batch.shading);
      }

      // 6. Ballpoint railroading / fiber-tooth micro-skip (subtracts tiny soft ink gaps)
      if ((effectiveInk.skipRate || 0) > 0.04) {
        iCtx.save();
        iCtx.globalCompositeOperation = 'destination-out';
        iCtx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.38, effectiveInk.skipRate * 1.35).toFixed(3)})`;
        iCtx.fill(batch.drySkip);
        iCtx.restore();
      }

      // 7. Graphite pencil dry-tooth striations
      if (effectiveInk.id === 'pencil') {
        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.56).toFixed(3)})`;
        iCtx.lineWidth = Math.max(0.55, bw * 0.84);
        iCtx.stroke(batch.dry);
      }

      // 8. Downstroke saturation accents & natural retraces
      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.28).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.7, bw * 1.08);
      iCtx.stroke(batch.pressureAccent);

      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.68).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.75, bw * 1.06);
      iCtx.stroke(batch.retrace);

      // 9. Start/stop ink pooling dots & i/j/punctuation dots
      if (effectiveInk.pooling > 0.05) {
        const pr = inkShading > 0.05 ? Math.max(0, ir - 10) : ir;
        const pg = inkShading > 0.05 ? Math.max(0, ig - 12) : ig;
        const pb = inkShading > 0.05 ? Math.max(0, ib - 12) : ib;
        iCtx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${(ba * effectiveInk.pooling * 0.88).toFixed(3)})`;
        iCtx.fill(batch.pools);
      }
      iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${Math.min(1, ba + 0.05).toFixed(3)})`;
      iCtx.fill(batch.dots);

      this.inkKey = inkKey;
      this.inkVersion++;
      this.lastLayoutMeta = {
        totalPages: pages.length,
        currentPage: clampedPage,
        lineCount: lines.length,
        maxLinesPerPage
      };
    }

    // 3. TIER 3: Single-Pass GPU WebGL2 Physical Optics + Lighting Compositor (or 2D fallback)
    let litSheet = null;
    let backend = '2D';
    if (this.glCompositor.supported) {
      litSheet = this.glCompositor.compose(
        this.paperCanvas,
        this.paperVersion,
        this.inkCanvas,
        this.inkVersion,
        config.lighting,
        (config.seed || 42) + this.lastLayoutMeta.currentPage * 17,
        { sheen: ink.sheen ?? 1.0, emboss: ink.emboss ?? 1.0 }
      );
      if (litSheet) backend = 'WebGL2';
    }

    if (!litSheet) {
      this.workPaper2D = this._ensure(this.workPaper2D, pwPx, phPx);
      const pCtx = this.workPaper2D.getContext('2d');
      pCtx.setTransform(1, 0, 0, 1, 0, 0);
      pCtx.drawImage(this.paperCanvas, 0, 0);
      pCtx.globalCompositeOperation = 'multiply';
      pCtx.drawImage(this.inkCanvas, 0, 0);
      pCtx.globalCompositeOperation = 'source-over';
      pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      applyPaperLighting(pCtx, paperW, paperH, config.lighting);
      litSheet = this.workPaper2D;
    }

    // 4. Final Output Composite (desk frame + layered curled drop shadow OR full-bleed sheet)
    const photoFrame = !!config.lighting.photoFrame;
    const padX = photoFrame ? Math.round(paperW * 0.085) : 0;
    const padY = photoFrame ? Math.round(paperH * 0.085) : 0;
    const outW = paperW + padX * 2;
    const outH = paperH + padY * 2;
    const outWPx = Math.round(outW * dpr);
    const outHPx = Math.round(outH * dpr);

    if (targetCanvas.width !== outWPx || targetCanvas.height !== outHPx) {
      targetCanvas.width = outWPx;
      targetCanvas.height = outHPx;
    }

    const ctx = targetCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (photoFrame) {
      const deskStyle = config.lighting.deskStyle || 'office-desk';
      const deskKey = `${outWPx}x${outHPx}|${deskStyle}`;
      if (this.deskKey !== deskKey || !this.deskCanvas) {
        this.deskCanvas = this._ensure(this.deskCanvas, outWPx, outHPx);
        const dCtx = this.deskCanvas.getContext('2d');
        dCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawDeskBackdrop(dCtx, outW, outH, deskStyle);
        this.deskKey = deskKey;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.deskCanvas, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const tiltRad = ((config.lighting.tiltDeg || 0) * Math.PI) / 180;
      ctx.save();
      ctx.translate(outW * 0.5, outH * 0.5);
      ctx.rotate(tiltRad);

      // Asymmetric lifted-corner ambient shadow (quad kept strictly inside sheet bounds ±0.496 so only soft shadow renders outside)
      ctx.save();
      ctx.shadowColor = 'rgba(20, 16, 8, 0.30)';
      ctx.shadowBlur = 32;
      ctx.shadowOffsetX = 6;
      ctx.shadowOffsetY = 13;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.moveTo(-paperW * 0.492, -paperH * 0.492);
      ctx.lineTo(paperW * 0.495, -paperH * 0.491);
      ctx.lineTo(paperW * 0.496, paperH * 0.496);
      ctx.lineTo(-paperW * 0.495, paperH * 0.494);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Tight contact occlusion shadow directly under paper perimeter
      ctx.save();
      ctx.shadowColor = 'rgba(15, 12, 6, 0.28)';
      ctx.shadowBlur = 4.5;
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 2;
      ctx.drawImage(litSheet, -paperW * 0.5, -paperH * 0.5, paperW, paperH);
      ctx.restore();

      ctx.restore();

      if (config.lighting.vignette > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        const v = ctx.createRadialGradient(
          outW * 0.5,
          outH * 0.5,
          Math.min(outW, outH) * 0.38,
          outW * 0.5,
          outH * 0.5,
          Math.hypot(outW, outH) * 0.58
        );
        v.addColorStop(0, 'rgba(0,0,0,0)');
        v.addColorStop(1, `rgba(18, 15, 10, ${Math.min(0.45, config.lighting.vignette * 0.65)})`);
        ctx.fillStyle = v;
        ctx.fillRect(0, 0, outW, outH);
        ctx.restore();
      }
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(litSheet, 0, 0, outWPx, outHPx);
    }

    const renderMs = performance.now() - tStart;
    return {
      ...this.lastLayoutMeta,
      renderMs,
      backend,
      cacheHit: !paperDirty && !inkDirty ? 'gpu-lighting' : !paperDirty ? 'paper-cached' : 'full'
    };
  }
}

const defaultRenderer = new HandwritingRenderer();
export function renderHandwritingPage(
  canvas,
  text,
  config,
  pageIndex = 0,
  customGlyphs = {},
  exportScale = 1,
  customGlyphVersion = 0,
  dynamicProfiles = null
) {
  return defaultRenderer.render(
    canvas,
    text,
    config,
    pageIndex,
    customGlyphs,
    exportScale,
    customGlyphVersion,
    dynamicProfiles
  );
}
