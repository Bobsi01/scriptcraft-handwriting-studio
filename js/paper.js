/**
 * Paper Surface & Texture Renderer
 * Supports Yellow Pad (Crosswise & Legal), White Bond Paper, and Intermediate Ruled Pad.
 * Uses cached procedural cellulose grain tiles for crisp, realistic paper texture at 60fps.
 */

export const PAPER_PRESETS = {
  'yellow-pad': {
    id: 'yellow-pad',
    name: 'Yellow Pad',
    baseColor: [242, 214, 74],      // Authentic vibrant warm golden-yellow pad
    secondaryTint: [228, 198, 56],  // Subtle cellulose warmth variation
    lineColor: 'rgba(62, 94, 48, 0.62)', // Blue ruling on yellow paper reads olive-green
    doubleHeaderLine: false,
    showMarginLine: false,
    marginLineColor: 'rgba(186, 76, 72, 0.54)',
    ruled: true,
    grainStrength: 0.25,
    fiberStrength: 0.14,
    headerRatio: 0.165,             // Top blank header matching real yellow pad
    defaultLineSpacingPx: 44
  },
  'yellow-pad-margin': {
    id: 'yellow-pad-margin',
    name: 'Yellow Pad (Legal)',
    baseColor: [244, 216, 78],
    secondaryTint: [230, 200, 60],
    lineColor: 'rgba(62, 94, 50, 0.58)',
    doubleHeaderLine: true,
    showMarginLine: true,
    marginLineColor: 'rgba(196, 74, 70, 0.58)',
    ruled: true,
    grainStrength: 0.25,
    fiberStrength: 0.14,
    headerRatio: 0.145,
    defaultLineSpacingPx: 42
  },
  'bond-white': {
    id: 'bond-white',
    name: 'White Bond Paper',
    baseColor: [246, 245, 240],     // Natural matte bond off-white
    secondaryTint: [238, 236, 229],
    lineColor: 'rgba(0,0,0,0)',
    doubleHeaderLine: false,
    showMarginLine: false,
    marginLineColor: 'rgba(0,0,0,0)',
    ruled: false,
    grainStrength: 0.18,
    fiberStrength: 0.11,
    headerRatio: 0.08,
    defaultLineSpacingPx: 44
  },
  'intermediate-pad': {
    id: 'intermediate-pad',
    name: 'White Ruled Pad',
    baseColor: [245, 244, 239],
    secondaryTint: [236, 235, 228],
    lineColor: 'rgba(92, 146, 204, 0.46)',
    doubleHeaderLine: true,
    showMarginLine: true,
    marginLineColor: 'rgba(206, 86, 94, 0.48)',
    ruled: true,
    grainStrength: 0.19,
    fiberStrength: 0.12,
    headerRatio: 0.135,
    defaultLineSpacingPx: 40
  },
  'cream-notebook': {
    id: 'cream-notebook',
    name: 'Cream Notebook',
    baseColor: [246, 239, 222],
    secondaryTint: [236, 226, 204],
    lineColor: 'rgba(130, 122, 108, 0.42)',
    doubleHeaderLine: false,
    showMarginLine: true,
    marginLineColor: 'rgba(196, 92, 86, 0.42)',
    ruled: true,
    grainStrength: 0.22,
    fiberStrength: 0.14,
    headerRatio: 0.105,
    defaultLineSpacingPx: 42
  },
  'grid-pad': {
    id: 'grid-pad',
    name: 'Engineering Grid',
    baseColor: [242, 246, 241],
    secondaryTint: [232, 238, 231],
    lineColor: 'rgba(84, 142, 118, 0.36)',
    doubleHeaderLine: false,
    showMarginLine: false,
    marginLineColor: 'rgba(186, 76, 72, 0.40)',
    ruled: true,
    grid: true,
    grainStrength: 0.16,
    fiberStrength: 0.10,
    headerRatio: 0.08,
    defaultLineSpacingPx: 38
  }
};

export const PAGE_FORMATS = {
  'half-crosswise': {
    id: 'half-crosswise',
    name: '1/2 Crosswise (Photo Match)',
    width: 1200,
    height: 880
  },
  'portrait-letter': {
    id: 'portrait-letter',
    name: 'Full Sheet (Portrait)',
    width: 1020,
    height: 1320
  },
  'a4-portrait': {
    id: 'a4-portrait',
    name: 'A4 Bond (Portrait)',
    width: 1020,
    height: 1442
  },
  'half-lengthwise': {
    id: 'half-lengthwise',
    name: '1/2 Lengthwise',
    width: 720,
    height: 1240
  }
};

let cachedGrainCanvas = null;
let cachedDeskCanvas = null;

export function createSurface(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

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

/**
 * Generates a tileable offscreen canvas with subtle paper cellulose noise & tiny fibers.
 */
function getPaperGrainTile() {
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const size = 256;
  const c = createSurface(size, size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rand = mulberry32(918273);

  // Fine mottled pulp grain
  for (let i = 0; i < size * size; i++) {
    const n = (rand() - 0.5) * 44 + (rand() - 0.5) * 26;
    const v = Math.max(0, Math.min(255, Math.round(128 + n)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // Add subtle microscopic organic paper fibers
  ctx.lineWidth = 0.7;
  for (let i = 0; i < 220; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 3 + rand() * 9;
    const ang = rand() * Math.PI * 2;
    const light = rand() > 0.5;
    ctx.strokeStyle = light ? 'rgba(255,255,255,0.18)' : 'rgba(60,48,24,0.14)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Tiny occasional dark pulp flecks (very characteristic of yellow pad paper!)
  for (let i = 0; i < 38; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.4 + rand() * 0.8;
    ctx.fillStyle = 'rgba(72, 58, 22, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedGrainCanvas = c;
  return c;
}

/**
 * Generates a realistic neutral beige/gray textured desk tile (matching classroom/office desk).
 */
function getDeskTile() {
  if (cachedDeskCanvas) return cachedDeskCanvas;
  const size = 256;
  const c = createSurface(size, size);
  const ctx = c.getContext('2d');
  const rand = mulberry32(445566);

  ctx.fillStyle = '#c8c3b8';
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    const n = (rand() - 0.5) * 18;
    d[idx] = Math.min(255, Math.max(0, d[idx] + n));
    d[idx + 1] = Math.min(255, Math.max(0, d[idx + 1] + n * 0.96));
    d[idx + 2] = Math.min(255, Math.max(0, d[idx + 2] + n * 0.9));
  }
  ctx.putImageData(img, 0, 0);

  // Subtle horizontal brushed laminate streaks
  for (let i = 0; i < 140; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const w = 18 + rand() * 65;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(65,58,48,0.06)';
    ctx.fillRect(x, y, w, 1 + rand() * 1.5);
  }

  cachedDeskCanvas = c;
  return c;
}

/**
 * Draws the desk surface backdrop when Photo Mode is enabled.
 */
export function drawDeskBackdrop(ctx, canvasW, canvasH, deskStyle = 'office-desk') {
  ctx.save();
  if (deskStyle === 'warm-wood') {
    const g = ctx.createLinearGradient(0, 0, canvasW, canvasH);
    g.addColorStop(0, '#967658');
    g.addColorStop(0.5, '#86664a');
    g.addColorStop(1, '#6f5239');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvasW, canvasH);
    const pat = ctx.createPattern(getDeskTile(), 'repeat');
    ctx.globalAlpha = 0.25;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, canvasW, canvasH);
  } else if (deskStyle === 'dark-slate') {
    const g = ctx.createLinearGradient(0, 0, canvasW, canvasH);
    g.addColorStop(0, '#44464b');
    g.addColorStop(1, '#2f3136');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvasW, canvasH);
    const pat = ctx.createPattern(getDeskTile(), 'repeat');
    ctx.globalAlpha = 0.16;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, canvasW, canvasH);
  } else {
    // Classic light beige/gray office/school desk (like the uploaded photo)
    const pat = ctx.createPattern(getDeskTile(), 'repeat');
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Subtle ambient depth gradient across desk
    const g = ctx.createRadialGradient(
      canvasW * 0.32,
      canvasH * 0.25,
      canvasW * 0.08,
      canvasW * 0.55,
      canvasH * 0.6,
      canvasW * 0.9
    );
    g.addColorStop(0, 'rgba(255, 253, 245, 0.16)');
    g.addColorStop(0.6, 'rgba(0, 0, 0, 0.04)');
    g.addColorStop(1, 'rgba(35, 30, 22, 0.24)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvasW, canvasH);
  }
  ctx.restore();
}

/**
 * Draws the paper sheet itself (base color, grain, ruled lines, optional margin line).
 * Returns line layout geometry { firstLineY, lineSpacing, marginLineX }.
 */
export function drawPaperSheet(ctx, paperW, paperH, options) {
  const preset = PAPER_PRESETS[options.paperType] || PAPER_PRESETS['yellow-pad'];
  const lineSpacing = options.lineSpacing || preset.defaultLineSpacingPx;
  const headerHeight = Math.round(paperH * (options.topMarginRatio ?? preset.headerRatio));
  const showMargin =
    options.showMarginLine !== undefined ? options.showMarginLine : preset.showMarginLine;
  const marginLineX = Math.round(paperW * 0.105);

  ctx.save();

  // 1. Base paper tone with subtle natural non-uniform tint
  const [r, g, b] = preset.baseColor;
  const [r2, g2, b2] = preset.secondaryTint;
  const baseGrad = ctx.createLinearGradient(0, 0, paperW, paperH);
  baseGrad.addColorStop(0, `rgb(${r}, ${g}, ${b})`);
  baseGrad.addColorStop(0.55, `rgb(${Math.round((r + r2) * 0.5)}, ${Math.round((g + g2) * 0.5)}, ${Math.round((b + b2) * 0.5)})`);
  baseGrad.addColorStop(1, `rgb(${r2}, ${g2}, ${b2})`);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, paperW, paperH);

  // 2. Subtle large-scale cellulose clouding (removes flat digital feel)
  const rand = mulberry32((options.seed || 42) + 777);
  for (let i = 0; i < 9; i++) {
    const cx = rand() * paperW;
    const cy = rand() * paperH;
    const rad = paperW * (0.25 + rand() * 0.35);
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const warm = rand() > 0.5;
    rg.addColorStop(0, warm ? 'rgba(255, 248, 220, 0.055)' : 'rgba(90, 72, 30, 0.045)');
    rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, paperW, paperH);
  }

  // 3. Paper fiber & grain overlay
  const grainPat = ctx.createPattern(getPaperGrainTile(), 'repeat');
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = preset.grainStrength * (options.paperTextureStrength ?? 1.0);
  ctx.fillStyle = grainPat;
  ctx.fillRect(0, 0, paperW, paperH);

  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = preset.fiberStrength * (options.paperTextureStrength ?? 1.0);
  ctx.fillStyle = grainPat;
  ctx.fillRect(0, 0, paperW, paperH);
  ctx.restore();

  // 4. Horizontal ruled lines (if ruled paper)
  const firstLineY = headerHeight + lineSpacing;
  if (preset.ruled) {
    ctx.save();
    ctx.strokeStyle = preset.lineColor;
    ctx.lineWidth = 1.25;

    // Top header boundary rule
    const headerLineY = headerHeight;
    ctx.beginPath();
    ctx.moveTo(0, headerLineY);
    ctx.lineTo(paperW, headerLineY);
    ctx.stroke();

    if (preset.doubleHeaderLine) {
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(0, headerLineY - 4);
      ctx.lineTo(paperW, headerLineY - 4);
      ctx.stroke();
    }

    // Body ruled lines
    ctx.lineWidth = 1.15;
    for (let y = firstLineY; y < paperH - 14; y += lineSpacing) {
      ctx.beginPath();
      // Imperceptible organic printing slightness (0.15px)
      ctx.moveTo(0, y);
      ctx.lineTo(paperW, y + (rand() - 0.5) * 0.4);
      ctx.stroke();
    }

    // Vertical engineering grid lines (square grid aligned to lineSpacing + subtle half-pitch sub-grid)
    if (preset.grid) {
      const colStep = Math.max(20, Math.round(lineSpacing));
      ctx.lineWidth = 0.9;
      for (let x = colStep; x < paperW - 10; x += colStep) {
        ctx.beginPath();
        ctx.moveTo(x, headerHeight);
        ctx.lineTo(x + (rand() - 0.5) * 0.2, paperH);
        ctx.stroke();
      }
      // Faint half-pitch engineering sub-grid so major text baselines stay visually prominent
      const halfStep = lineSpacing * 0.5;
      if (halfStep >= 14) {
        ctx.save();
        ctx.globalAlpha = 0.36;
        ctx.lineWidth = 0.65;
        for (let y = headerHeight + halfStep; y < paperH - 14; y += lineSpacing) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(paperW, y);
          ctx.stroke();
        }
        for (let x = halfStep; x < paperW - 10; x += colStep) {
          ctx.beginPath();
          ctx.moveTo(x, headerHeight);
          ctx.lineTo(x, paperH);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 4b. Subtle top perforated tear edge / glue-strip wear for pad papers
  if (options.topTearEdge && (preset.id === 'yellow-pad' || preset.id === 'yellow-pad-margin' || preset.id === 'intermediate-pad')) {
    ctx.save();
    const glueStrip = ctx.createLinearGradient(0, 0, 0, 14);
    glueStrip.addColorStop(0, 'rgba(120, 96, 38, 0.16)');
    glueStrip.addColorStop(1, 'rgba(120, 96, 38, 0)');
    ctx.fillStyle = glueStrip;
    ctx.fillRect(0, 0, paperW, 14);

    // Subtle micro-perforation line
    ctx.strokeStyle = 'rgba(72, 58, 28, 0.22)';
    ctx.lineWidth = 0.9;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(paperW, 12);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 4c. Subtle physical center fold crease line (characteristic of 1/2 crosswise / folded sheets)
  if ((options.paperCrease || 0) > 0.02) {
    const creaseAmt = options.paperCrease;
    const creaseY = Math.round(paperH * 0.502);
    ctx.save();
    const cg = ctx.createLinearGradient(0, creaseY - 12, 0, creaseY + 12);
    cg.addColorStop(0, 'rgba(0,0,0,0)');
    cg.addColorStop(0.44, `rgba(42, 34, 14, ${(0.08 * creaseAmt).toFixed(3)})`);
    cg.addColorStop(0.50, `rgba(255, 252, 240, ${(0.14 * creaseAmt).toFixed(3)})`);
    cg.addColorStop(0.56, `rgba(42, 34, 14, ${(0.07 * creaseAmt).toFixed(3)})`);
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(0, creaseY - 12, paperW, 24);
    ctx.restore();
  }

  // 5. Optional vertical red margin line
  if (showMargin) {
    ctx.save();
    ctx.strokeStyle = preset.marginLineColor;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(marginLineX, 0);
    ctx.lineTo(marginLineX, paperH);
    ctx.stroke();

    if (preset.id === 'yellow-pad-margin') {
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(marginLineX + 4, 0);
      ctx.lineTo(marginLineX + 4, paperH);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Subtle paper edge bevel / wear along top/bottom edges
  ctx.save();
  const topEdge = ctx.createLinearGradient(0, 0, 0, 8);
  topEdge.addColorStop(0, 'rgba(255,255,255,0.22)');
  topEdge.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = topEdge;
  ctx.fillRect(0, 0, paperW, 8);

  const botEdge = ctx.createLinearGradient(0, paperH - 10, 0, paperH);
  botEdge.addColorStop(0, 'rgba(0,0,0,0)');
  botEdge.addColorStop(1, 'rgba(40,32,12,0.12)');
  ctx.fillStyle = botEdge;
  ctx.fillRect(0, paperH - 10, paperW, 10);
  ctx.restore();

  ctx.restore();

  return {
    headerHeight,
    firstLineY,
    lineSpacing,
    marginLineX,
    isRuled: preset.ruled,
    isGrid: !!preset.grid
  };
}
