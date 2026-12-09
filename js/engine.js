/**
 * High-Performance Procedural Handwriting Rendering & Pagination Engine (v2)
 *
 * Optimizations:
 * - Zero-allocation Float32Array scratch buffers for Catmull-Rom spline sampling
 * - 3-Tier Dirty-Key Layer Cache:
 *     1. Base Paper Layer (rebuilds only when paper/format/grain changes)
 *     2. Handwriting Ink Layer (rebuilds only when text/ink/spacing/naturalness changes)
 *     3. Desk Backdrop Layer (rebuilds only when desk style/size changes)
 * - WebGL2 Single-Pass GPU Shader for paper×ink multiply + lighting + camera grain
 *   (lighting slider drags reuse cached GPU textures -> < 0.5ms GPU pass!)
 * - 100% OffscreenCanvas & Web Worker compatible with automatic 2D fallback.
 */

import { getGlyphVariants } from './glyphs.js';
import { createSurface, drawDeskBackdrop, drawPaperSheet, PAGE_FORMATS, PAPER_PRESETS } from './paper.js';
import { applyPaperLighting } from './lighting.js';
import { WebGLPaperCompositor } from './gl-lighting.js';

export const INK_PRESETS = {
  'black-ballpoint': {
    id: 'black-ballpoint',
    name: 'Black Ballpoint (0.5mm)',
    color: [18, 19, 24],
    baseWidth: 1.65,
    alpha: 0.95,
    dryness: 0.14,
    pooling: 0.34
  },
  'black-gel': {
    id: 'black-gel',
    name: 'Black Gel Pen (0.5mm)',
    color: [16, 17, 20],
    baseWidth: 1.85,
    alpha: 0.96,
    dryness: 0.04,
    pooling: 0.34
  },
  'blue-ballpoint': {
    id: 'blue-ballpoint',
    name: 'Blue Ballpoint',
    color: [24, 54, 128],
    baseWidth: 1.62,
    alpha: 0.92,
    dryness: 0.16,
    pooling: 0.28
  },
  'navy-gel': {
    id: 'navy-gel',
    name: 'Dark Blue-Black Gel',
    color: [20, 34, 68],
    baseWidth: 1.8,
    alpha: 0.95,
    dryness: 0.05,
    pooling: 0.32
  },
  'pencil': {
    id: 'pencil',
    name: 'Graphite Pencil (#2)',
    color: [64, 66, 68],
    baseWidth: 1.75,
    alpha: 0.72,
    dryness: 0.42,
    pooling: 0.10
  }
};

export const STYLE_PRESETS = {
  'daniel-natural': {
    id: 'daniel-natural',
    name: "Daniel's Stroke",
    slantDeg: 1.5,
    messiness: 0.24,
    irregularity: 0.48,
    floatingWords: 0.26,
    spacingChaos: 0.08,
    baselineJitter: 0.38,
    lineStartWobble: 0.68,
    sizeVariance: 0.32,
    penMistakes: 0.34,
    naturalQuirks: true,
    letterSpacing: 0.94,
    wordSpacing: 1.24
  },
  'highly-irregular': {
    id: 'highly-irregular',
    name: 'Highly Irregular / Raw',
    slantDeg: 3.5,
    messiness: 0.85,
    irregularity: 0.90,
    floatingWords: 0.86,
    spacingChaos: 0.85,
    baselineJitter: 0.82,
    lineStartWobble: 0.90,
    sizeVariance: 0.84,
    penMistakes: 0.55,
    naturalQuirks: true,
    letterSpacing: 0.90,
    wordSpacing: 1.32
  },
  'rushed-notes': {
    id: 'rushed-notes',
    name: 'Fast / Rushed Notes',
    slantDeg: 7.5,
    messiness: 0.78,
    irregularity: 0.76,
    floatingWords: 0.72,
    spacingChaos: 0.74,
    baselineJitter: 0.68,
    lineStartWobble: 0.78,
    sizeVariance: 0.68,
    penMistakes: 0.42,
    naturalQuirks: true,
    letterSpacing: 0.84,
    wordSpacing: 1.28
  },
  'neat-careful': {
    id: 'neat-careful',
    name: 'Neat & Careful',
    slantDeg: 1.0,
    messiness: 0.18,
    irregularity: 0.20,
    floatingWords: 0.14,
    spacingChaos: 0.18,
    baselineJitter: 0.20,
    lineStartWobble: 0.22,
    sizeVariance: 0.18,
    penMistakes: 0.05,
    naturalQuirks: false,
    letterSpacing: 1.02,
    wordSpacing: 1.12
  }
};

const HORIZONTAL_PROPORTION = 1.22;

// Pre-allocated scratch typed arrays (zero per-stroke heap allocations!)
const PERTURB_BUF = new Float32Array(256); // up to 128 control points
const SAMPLE_BUF = new Float32Array(1024); // up to 512 sampled points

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
 * Zero-allocation Catmull-Rom spline sampler writing into SAMPLE_BUF.
 * Returns number of output points written.
 */
function sampleCatmullRomIntoBuf(inBuf, ptCount) {
  if (ptCount <= 1) {
    if (ptCount === 1) {
      SAMPLE_BUF[0] = inBuf[0];
      SAMPLE_BUF[1] = inBuf[1];
    }
    return ptCount;
  }

  let outCount = 0;
  if (ptCount === 2) {
    const x0 = inBuf[0], y0 = inBuf[1];
    const x1 = inBuf[2], y1 = inBuf[3];
    const segDist = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(2, Math.min(6, Math.round(segDist * 0.285)));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      SAMPLE_BUF[outCount * 2] = x0 + (x1 - x0) * t;
      SAMPLE_BUF[outCount * 2 + 1] = y0 + (y1 - y0) * t;
      outCount++;
    }
    return outCount;
  }

  for (let i = 0; i < ptCount - 1; i++) {
    const i0 = (i > 0 ? i - 1 : 0) * 2;
    const i1 = i * 2;
    const i2 = (i + 1) * 2;
    const i3 = (i + 2 < ptCount ? i + 2 : ptCount - 1) * 2;

    const p0x = inBuf[i0], p0y = inBuf[i0 + 1];
    const p1x = inBuf[i1], p1y = inBuf[i1 + 1];
    const p2x = inBuf[i2], p2y = inBuf[i2 + 1];
    const p3x = inBuf[i3], p3y = inBuf[i3 + 1];

    const segDist = Math.hypot(p2x - p1x, p2y - p1y);
    const steps = Math.max(2, Math.min(6, Math.round(segDist * 0.333)));

    const ax = 2 * p1x;
    const bx = -p0x + p2x;
    const cx = 2 * p0x - 5 * p1x + 4 * p2x - p3x;
    const dx = -p0x + 3 * p1x - 3 * p2x + p3x;

    const ay = 2 * p1y;
    const by = -p0y + p2y;
    const cy = 2 * p0y - 5 * p1y + 4 * p2y - p3y;
    const dy = -p0y + 3 * p1y - 3 * p2y + p3y;

    for (let s = 0; s < steps; s++) {
      if (outCount >= 510) break;
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      SAMPLE_BUF[outCount * 2] = 0.5 * (ax + bx * t + cx * t2 + dx * t3);
      SAMPLE_BUF[outCount * 2 + 1] = 0.5 * (ay + by * t + cy * t2 + dy * t3);
      outCount++;
    }
  }

  if (outCount < 512) {
    SAMPLE_BUF[outCount * 2] = inBuf[(ptCount - 1) * 2];
    SAMPLE_BUF[outCount * 2 + 1] = inBuf[(ptCount - 1) * 2 + 1];
    outCount++;
  }
  return outCount;
}

function measureWordWidth(word, scale, letterSpacing, customGlyphs) {
  let w = 0;
  const scaleX = scale * HORIZONTAL_PROPORTION;
  const factor = 0.90 + (letterSpacing - 1) * 0.55;
  const gap = scaleX * 0.055 * letterSpacing;
  for (let i = 0; i < word.length; i++) {
    const variants = getGlyphVariants(word[i], customGlyphs);
    const gw = variants ? variants[0].w : 0.55;
    w += gw * scaleX * factor;
    if (i < word.length - 1) w += gap;
  }
  return w;
}

export function layoutPages(text, config, customGlyphs = {}) {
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

      const wordW = measureWordWidth(tok, scale, config.letterSpacing, customGlyphs);

      if (currentLineTokens.length > 0 && currentWidth + wordW > lineBudget) {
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
        currentLineTokens = [{ type: 'word', text: tok, width: wordW }];
        currentWidth = wordW;
        isFirstLineOfPara = false;
        lineBudget = maxLineWidth * (0.94 + rand() * 0.07);
      } else {
        currentLineTokens.push({ type: 'word', text: tok, width: wordW });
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

function collectNaturalStroke(batch, rawPts, originX, originY, transform, ink, rand, messiness, irregularity, isRetrace) {
  const rawCount = rawPts ? rawPts.length : 0;
  if (rawCount === 0 || rawCount > 120) return;

  const { scaleX, scaleY, slantRad, strokeScale } = transform;

  const strokeShiftX = gaussianRand(rand) * (0.016 + irregularity * 0.075);
  const strokeShiftY = gaussianRand(rand) * (0.014 + irregularity * 0.068);
  const strokeStretchX = 1 + gaussianRand(rand) * (0.03 + irregularity * 0.16);
  const strokeStretchY = 1 + gaussianRand(rand) * (0.03 + irregularity * 0.15);
  const strokeTilt = gaussianRand(rand) * (0.02 + messiness * 0.095);
  const tanSlant = Math.tan(slantRad + strokeTilt);

  const startOvershootX = gaussianRand(rand) * (0.01 + messiness * 0.048);
  const startOvershootY = gaussianRand(rand) * (0.01 + messiness * 0.042);
  const endOvershootX = gaussianRand(rand) * (0.012 + messiness * 0.055);
  const endOvershootY = gaussianRand(rand) * (0.01 + messiness * 0.045);

  const bowX = gaussianRand(rand) * (0.012 + messiness * 0.055);
  const bowY = gaussianRand(rand) * (0.010 + messiness * 0.045);

  let ptCount = rawCount;
  const invCount = rawCount > 1 ? 1 / (rawCount - 1) : 0;

  for (let idx = 0; idx < rawCount; idx++) {
    const px = rawPts[idx][0];
    const py = rawPts[idx][1];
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
      return;
    }
    if (d > scaleY * 0.45) {
      PERTURB_BUF[4] = x1;
      PERTURB_BUF[5] = y1;
      PERTURB_BUF[2] = (x0 + x1) * 0.5 + bowX * scaleX * 0.85;
      PERTURB_BUF[3] = (y0 + y1) * 0.5 + bowY * scaleY * 0.65;
      ptCount = 3;
    }
  }

  const outCount = sampleCatmullRomIntoBuf(PERTURB_BUF, ptCount);
  if (outCount < 2) return;

  if (isRetrace) {
    batch.retrace.moveTo(SAMPLE_BUF[0], SAMPLE_BUF[1]);
    for (let i = 1; i < outCount; i++) {
      batch.retrace.lineTo(SAMPLE_BUF[i * 2], SAMPLE_BUF[i * 2 + 1]);
    }
    return;
  }

  if (ink.pooling > 0.05) {
    const pr = ink.baseWidth * strokeScale * 0.44;
    const sx = SAMPLE_BUF[0];
    const sy = SAMPLE_BUF[1];
    batch.pools.moveTo(sx + pr, sy);
    batch.pools.arc(sx, sy, pr, 0, Math.PI * 2);
  }

  const rPick = rand();
  const baseBucket =
    rPick < 0.22 ? batch.light : rPick < 0.78 ? batch.medium : batch.firm;
  const isPencil = ink.id === 'pencil';

  baseBucket.moveTo(SAMPLE_BUF[0], SAMPLE_BUF[1]);
  for (let i = 1; i < outCount; i++) {
    const p0x = SAMPLE_BUF[(i - 1) * 2];
    const p0y = SAMPLE_BUF[(i - 1) * 2 + 1];
    const p1x = SAMPLE_BUF[i * 2];
    const p1y = SAMPLE_BUF[i * 2 + 1];
    baseBucket.lineTo(p1x, p1y);

    if (p1y - p0y > 2.2 && rand() < 0.35) {
      batch.pressureAccent.moveTo(p0x, p0y);
      batch.pressureAccent.lineTo(p1x, p1y);
    }

    if (isPencil && rand() < 0.5) {
      const ox = (rand() - 0.5) * 0.85;
      const oy = (rand() - 0.5) * 0.85;
      batch.dry.moveTo(p0x + ox, p0y + oy);
      batch.dry.lineTo(p1x + ox, p1y + oy);
    }
  }
}

/**
 * Stateful Renderer instance with 3-tier offscreen caches + WebGL2 GPU compositor.
 * Instantiate one for live preview (in Worker or main thread) and optionally one for HD exports.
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

  render(targetCanvas, text, config, pageIndex = 0, customGlyphs = {}, exportScale = 1, customGlyphVersion = 0) {
    const tStart = performance.now();

    const format = PAGE_FORMATS[config.pageFormat] || PAGE_FORMATS['half-crosswise'];
    const paperW = format.width;
    const paperH = format.height;
    const dpr = exportScale;
    const pwPx = Math.round(paperW * dpr);
    const phPx = Math.round(paperH * dpr);

    // Compute Ink+Layout cache key BEFORE doing heavy work (lighting drags hit this 100%!)
    const inkKey = [
      paperW, paperH, dpr,
      config.paperType, config.lineSpacing, config.topMarginRatio, config.showMarginLine,
      config.leftMarginPx, config.rightMarginPx,
      config.inkType, config.fontSize, config.penThickness, config.inkDarkness,
      config.letterSpacing, config.wordSpacing,
      config.slantDeg, config.messiness, config.irregularity, config.floatingWords,
      config.spacingChaos, config.baselineJitter, config.lineStartWobble,
      config.sizeVariance, config.penMistakes, config.naturalQuirks,
      config.seed, pageIndex, customGlyphVersion, text
    ].join('|');

    const inkDirty = this.inkKey !== inkKey || !this.inkCanvas || !this.lastLayoutMeta;

    // 1. TIER 1 CACHE: Base Paper Surface
    let clampedPage = this.lastLayoutMeta ? this.lastLayoutMeta.currentPage : pageIndex;
    let layout = null;
    if (inkDirty) {
      layout = layoutPages(text, config, customGlyphs);
      clampedPage = Math.max(0, Math.min(pageIndex, layout.pages.length - 1));
    }

    const paperKey = `${pwPx}x${phPx}|${config.paperType}|${config.lineSpacing}|${config.topMarginRatio}|${config.showMarginLine}|${config.paperTextureStrength}|${(config.seed || 42) + clampedPage * 313}`;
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
        seed: (config.seed || 42) + clampedPage * 313
      });
      this.paperKey = paperKey;
      this.paperVersion++;
    }

    // 2. TIER 2 CACHE: Handwriting Ink Layer (skipped completely during lighting/desk drags!)
    if (inkDirty) {
      const { pages, firstLineY, lineSpacing, baseLeftMargin, maxLinesPerPage } = layout;
      const lines = pages[clampedPage] || [];

      const ink = INK_PRESETS[config.inkType] || INK_PRESETS['black-ballpoint'];
      const effectiveInk = {
        ...ink,
        baseWidth: ink.baseWidth * (config.penThickness ?? 1.0),
        alpha: Math.min(0.99, ink.alpha * (config.inkDarkness ?? 1.0))
      };

      const rand = mulberry32((config.seed || 42) + clampedPage * 7919 + 17);
      const scale = config.fontSize;
      const strokeScale = Math.max(0.68, scale / 15.5);
      const baseSlantRad = ((config.slantDeg ?? 1.5) * Math.PI) / 180;
      const lastVariantUsed = Object.create(null);

      const batch = {
        light: new Path2D(),
        medium: new Path2D(),
        firm: new Path2D(),
        dry: new Path2D(),
        pressureAccent: new Path2D(),
        retrace: new Path2D(),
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

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const lineObj = lines[lineIdx];

        let lineStartJitter = gaussianRand(rand) * 18 * wobble;
        if (wobble > 0.35 && rand() < wobble * 0.28) {
          lineStartJitter += (rand() > 0.35 ? 1 : -0.6) * (10 + rand() * 16 * wobble);
        }
        let cursorX = Math.max(12, baseLeftMargin + lineObj.indentPx + lineStartJitter);

        const lineFloatBias = -rand() * 3.8 * floating + gaussianRand(rand) * 1.8 * floating;
        const baseLineY = firstLineY + lineIdx * lineSpacing + baselineLift + lineFloatBias;
        const lineSlope = this.paperInfo.isRuled
          ? gaussianRand(rand) * (0.003 + floating * 0.0055)
          : gaussianRand(rand) * (0.009 + floating * 0.009);
        const lineWavePhase = rand() * Math.PI * 2;
        const lineWaveAmp = this.paperInfo.isRuled
          ? (1.2 + floating * 3.4) * baseJit
          : (3.2 + floating * 5.0) * baseJit;

        for (let tIdx = 0; tIdx < lineObj.tokens.length; tIdx++) {
          const tok = lineObj.tokens[tIdx];
          if (tok.type === 'space') {
            cursorX += tok.width;
            continue;
          }

          let wordFloatY = gaussianRand(rand) * (1.8 + floating * 4.2);
          if (floating > 0.2 && rand() < floating * 0.38) {
            wordFloatY -= 2.2 + rand() * (6.2 * floating);
          } else if (floating > 0.3 && rand() < floating * 0.16) {
            wordFloatY += 1.2 + rand() * (3.2 * floating);
          }

          const wordSlope = gaussianRand(rand) * (0.008 + floating * 0.022);
          const wordSlantDelta = gaussianRand(rand) * (0.03 + irreg * 0.095);
          const wordScaleXDelta = 1 + gaussianRand(rand) * (0.04 + irreg * 0.11);
          const wordScaleYDelta = 1 + gaussianRand(rand) * (0.04 + irreg * 0.10);
          const wordKerningBias = 1 + gaussianRand(rand) * (0.08 + spacingChaos * 0.22);

          let smoothCharY = 0;
          let smoothCharSlant = 0;
          const wordStartX = cursorX;
          const word = tok.text;

          for (let cIdx = 0; cIdx < word.length; cIdx++) {
            const ch = word[cIdx];
            const variants = getGlyphVariants(ch, customGlyphs);
            if (!variants) {
              cursorX += scale * 0.5;
              continue;
            }

            let vIdx = Math.floor(rand() * variants.length);
            if (variants.length > 2 && irreg > 0.45 && rand() < irreg * 0.45) {
              vIdx = variants.length - 1;
            }
            if (variants.length > 1 && lastVariantUsed[ch] === vIdx) {
              vIdx = (vIdx + 1 + Math.floor(rand() * (variants.length - 1))) % variants.length;
            }
            lastVariantUsed[ch] = vIdx;
            const glyph = variants[vIdx];

            smoothCharY = smoothCharY * 0.48 + gaussianRand(rand) * (1.1 + baseJit * 2.4);
            let charFloatPop = 0;
            if (floating > 0.25 && rand() < floating * 0.18) {
              charFloatPop = -(1.4 + rand() * 3.8 * floating);
            } else if (baseJit > 0.35 && rand() < baseJit * 0.14) {
              charFloatPop = 1.0 + rand() * 2.4 * baseJit;
            }

            smoothCharSlant = smoothCharSlant * 0.42 + gaussianRand(rand) * (0.04 + irreg * 0.115);

            const charScaleX =
              scale * HORIZONTAL_PROPORTION * wordScaleXDelta * (1 + gaussianRand(rand) * (0.07 + sizeVar * 0.18));
            const charScaleY =
              scale * wordScaleYDelta * (1 + gaussianRand(rand) * (0.07 + sizeVar * 0.17));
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
            const doOverwrite =
              config.naturalQuirks && penMistakes > 0.05 && rand() < penMistakes * 0.045;

            for (let sIdx = 0; sIdx < glyph.strokes.length; sIdx++) {
              collectNaturalStroke(
                batch,
                glyph.strokes[sIdx],
                cursorX,
                charY,
                transform,
                effectiveInk,
                rand,
                config.messiness,
                irreg,
                false
              );

              if (doOverwrite || (config.naturalQuirks && penMistakes > 0.05 && rand() < penMistakes * 0.032)) {
                collectNaturalStroke(
                  batch,
                  glyph.strokes[sIdx],
                  cursorX + gaussianRand(rand) * 1.4,
                  charY + gaussianRand(rand) * 1.3,
                  transform,
                  effectiveInk,
                  rand,
                  config.messiness * 0.7,
                  irreg * 0.7,
                  true
                );
              }
            }

            let kernJitter = gaussianRand(rand) * scale * (0.045 + spacingChaos * 0.16);
            if (spacingChaos > 0.3 && rand() < spacingChaos * 0.16) {
              kernJitter -= scale * (0.08 + rand() * 0.09 * spacingChaos);
            }
            const advance =
              glyph.w * charScaleX * (0.89 + (config.letterSpacing - 1) * 0.55) * wordKerningBias +
              scale * HORIZONTAL_PROPORTION * 0.052 * config.letterSpacing +
              kernJitter;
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

      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.84).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.6, bw * 0.90);
      iCtx.stroke(batch.light);

      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.94).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.65, bw * 1.0);
      iCtx.stroke(batch.medium);

      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${Math.min(0.99, ba * 1.02).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.7, bw * 1.12);
      iCtx.stroke(batch.firm);

      if (effectiveInk.id === 'pencil') {
        iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.56).toFixed(3)})`;
        iCtx.lineWidth = Math.max(0.55, bw * 0.84);
        iCtx.stroke(batch.dry);
      }

      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.34).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.75, bw * 1.18);
      iCtx.stroke(batch.pressureAccent);

      iCtx.strokeStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * 0.68).toFixed(3)})`;
      iCtx.lineWidth = Math.max(0.75, bw * 1.12);
      iCtx.stroke(batch.retrace);

      if (effectiveInk.pooling > 0.05) {
        iCtx.fillStyle = `rgba(${ir}, ${ig}, ${ib}, ${(ba * effectiveInk.pooling * 0.9).toFixed(3)})`;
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

    // 3. TIER 3: Single-Pass GPU WebGL2 Lighting + Ink Compositor (or 2D fallback)
    let litSheet = null;
    let backend = '2D';
    if (this.glCompositor.supported) {
      litSheet = this.glCompositor.compose(
        this.paperCanvas,
        this.paperVersion,
        this.inkCanvas,
        this.inkVersion,
        config.lighting,
        (config.seed || 42) + this.lastLayoutMeta.currentPage * 17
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

    // 4. Final Output Composite (cached desk frame + tilted drop shadow OR full-bleed sheet)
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

      ctx.save();
      ctx.shadowColor = 'rgba(20, 16, 8, 0.34)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetX = 4;
      ctx.shadowOffsetY = 9;
      ctx.fillStyle = '#000';
      ctx.fillRect(-paperW * 0.5, -paperH * 0.5, paperW, paperH);
      ctx.restore();

      ctx.save();
      ctx.shadowColor = 'rgba(15, 12, 6, 0.24)';
      ctx.shadowBlur = 5;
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

// Backwards-compatible default singleton helper for main-thread fallback
const defaultRenderer = new HandwritingRenderer();
export function renderHandwritingPage(canvas, text, config, pageIndex = 0, customGlyphs = {}, exportScale = 1, customGlyphVersion = 0) {
  return defaultRenderer.render(canvas, text, config, pageIndex, customGlyphs, exportScale, customGlyphVersion);
}
