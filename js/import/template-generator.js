/**
 * ScriptCraft Calibration Sheet Generator
 *
 * Generates a high-precision printable / tablet-writable 1-page handwriting template
 * with:
 *   - 4 high-contrast corner fiducial markers for exact homography dewarping
 *   - Non-repro light-cyan guide boxes (ascender / x-height / baseline / descender)
 *     that the CV chromatic ink isolator strips cleanly before tracing
 *   - Complete alphabet (a-z, extra variants for high-frequency vowels/consonants,
 *     A-Z, 0-9, key punctuation) plus a natural style-calibration sentence box
 */

export const CALIBRATION_SHEET_W = 1650;
export const CALIBRATION_SHEET_H = 2200;

export const CALIBRATION_CHARS = [
  // Row 1-2: Lowercase a-z (26) + high-frequency 2nd variants (10) = 36
  ...'abcdefghijklmnopqrstuvwxyz',
  'a', 'e', 't', 'o', 'i', 'n', 's', 'r', 'h', 'd',
  // Uppercase A-Z (26)
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  // Digits & essential punctuation (18)
  ...'0123456789.,!?:;-()'
]; // Total 80 cells -> 10 columns x 8 rows!

export const CALIBRATION_LAYOUT = {
  width: CALIBRATION_SHEET_W,
  height: CALIBRATION_SHEET_H,
  fiducials: [
    { x: 90, y: 90 },
    { x: CALIBRATION_SHEET_W - 90, y: 90 },
    { x: CALIBRATION_SHEET_W - 90, y: CALIBRATION_SHEET_H - 90 },
    { x: 90, y: CALIBRATION_SHEET_H - 90 }
  ],
  grid: {
    cols: 10,
    rows: 8,
    startX: 115,
    startY: 255,
    cellW: 142,
    cellH: 186,
    labelH: 28,
    // Relative vertical guides inside writable portion of cell (below labelH)
    ascRatio: 0.16,
    xHeightRatio: 0.44,
    baselineRatio: 0.74,
    descRatio: 0.92
  },
  sentenceBox: {
    x: 115,
    y: 1790,
    w: 1420,
    h: 270,
    prompt: 'The quick brown fox jumps over 12 lazy dogs.'
  }
};

/**
 * Returns exact pixel rectangle and vertical guide coordinates for cell index i.
 */
export function getCalibrationCellRect(index) {
  const g = CALIBRATION_LAYOUT.grid;
  const col = index % g.cols;
  const row = Math.floor(index / g.cols);
  const x = g.startX + col * g.cellW;
  const y = g.startY + row * g.cellH;
  const drawY = y + g.labelH;
  const drawH = g.cellH - g.labelH;
  return {
    index,
    char: CALIBRATION_CHARS[index],
    x,
    y,
    w: g.cellW,
    h: g.cellH,
    drawX: x + 6,
    drawY: drawY + 4,
    drawW: g.cellW - 12,
    drawH: drawH - 8,
    ascY: drawY + drawH * g.ascRatio,
    xHeightY: drawY + drawH * g.xHeightRatio,
    baselineY: drawY + drawH * g.baselineRatio,
    descY: drawY + drawH * g.descRatio
  };
}

function drawFiducial(ctx, cx, cy, outer = 44) {
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(cx - outer / 2, cy - outer / 2, outer, outer);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx - outer * 0.30, cy - outer * 0.30, outer * 0.60, outer * 0.60);
  ctx.fillStyle = '#000000';
  ctx.fillRect(cx - outer * 0.14, cy - outer * 0.14, outer * 0.28, outer * 0.28);
  ctx.restore();
}

/**
 * Renders the full high-DPI calibration template onto a canvas and returns the canvas.
 */
export function renderCalibrationSheetCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = CALIBRATION_SHEET_W;
  canvas.height = CALIBRATION_SHEET_H;
  const ctx = canvas.getContext('2d');

  // Clean crisp white paper
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CALIBRATION_SHEET_W, CALIBRATION_SHEET_H);

  // 4 high-contrast fiducial alignment targets
  for (const f of CALIBRATION_LAYOUT.fiducials) {
    drawFiducial(ctx, f.x, f.y, 48);
  }

  // Header instructions
  ctx.fillStyle = '#181a20';
  ctx.font = '700 36px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('ScriptCraft — Handwriting Calibration Sheet', 180, 118);

  ctx.fillStyle = '#4c5566';
  ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(
    'Write naturally with black or dark-blue pen inside each box (sit letters on the pink baseline). Photograph flat with all 4 corner squares visible.',
    180,
    162
  );

  // Legend
  ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = '#00a8cc';
  ctx.fillText('--- Ascender / x-height guides (cyan)', 180, 206);
  ctx.fillStyle = '#e0587a';
  ctx.fillText('___ Baseline (pink)', 560, 206);
  ctx.fillStyle = '#6c7587';
  ctx.fillText('Note: Extra boxes for a,e,t,o,i,n,s,r,h,d capture natural letter variations.', 780, 206);

  // Draw 80 character cells
  const seenCounts = Object.create(null);
  for (let i = 0; i < CALIBRATION_CHARS.length; i++) {
    const cell = getCalibrationCellRect(i);
    const ch = cell.char;
    seenCounts[ch] = (seenCounts[ch] || 0) + 1;
    const labelText = seenCounts[ch] > 1 ? `${ch} (v${seenCounts[ch]})` : ch;

    // Non-repro cyan outer box border
    ctx.strokeStyle = '#6ad1e3';
    ctx.lineWidth = 2;
    ctx.strokeRect(cell.x, cell.y, cell.w, cell.h);

    // Label strip background
    ctx.fillStyle = '#e9f9fc';
    ctx.fillRect(cell.x + 1, cell.y + 1, cell.w - 2, CALIBRATION_LAYOUT.grid.labelH - 1);

    // Character header label
    ctx.fillStyle = '#16859b';
    ctx.font = '700 19px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, cell.x + cell.w * 0.5, cell.y + CALIBRATION_LAYOUT.grid.labelH * 0.52);

    // Ascender & x-height dashed cyan guides
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#8ee0ee';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cell.x + 4, cell.ascY);
    ctx.lineTo(cell.x + cell.w - 4, cell.ascY);
    ctx.moveTo(cell.x + 4, cell.xHeightY);
    ctx.lineTo(cell.x + cell.w - 4, cell.xHeightY);
    ctx.stroke();
    ctx.restore();

    // Baseline (non-repro pink-rose)
    ctx.strokeStyle = '#f29eb3';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cell.x + 4, cell.baselineY);
    ctx.lineTo(cell.x + cell.w - 4, cell.baselineY);
    ctx.stroke();
  }

  // Natural sentence calibration box (measures spacing, slant, cursive joins, baseline wave)
  const sb = CALIBRATION_LAYOUT.sentenceBox;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.strokeStyle = '#6ad1e3';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(sb.x, sb.y, sb.w, sb.h);

  ctx.fillStyle = '#e9f9fc';
  ctx.fillRect(sb.x + 1, sb.y + 1, sb.w - 2, 38);
  ctx.fillStyle = '#16859b';
  ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(`Natural Rhythm Sample — Write: "${sb.prompt}"`, sb.x + 16, sb.y + 26);

  // Two ruled pink baselines inside sentence box
  ctx.strokeStyle = '#f29eb3';
  ctx.lineWidth = 1.8;
  for (const ly of [sb.y + 135, sb.y + 225]) {
    ctx.beginPath();
    ctx.moveTo(sb.x + 14, ly);
    ctx.lineTo(sb.x + sb.w - 14, ly);
    ctx.stroke();
  }

  ctx.fillStyle = '#7e889b';
  ctx.font = '400 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('ScriptCraft Studio v3 • 100% Local Private CV Template (v1.0)', 180, CALIBRATION_SHEET_H - 76);

  return canvas;
}

export async function downloadCalibrationSheetPng() {
  const canvas = renderCalibrationSheetCanvas();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'scriptcraft-calibration-sheet.png';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
