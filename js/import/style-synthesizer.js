/**
 * Morphological Style Synthesizer ("Complete the Alphabet from a Short Sample")
 *
 * When a user uploads a freeform handwriting photo containing only 25–45 unique
 * characters, this module fills in all remaining characters (`a-z`, `A-Z`, `0-9`,
 * punctuation) so the imported hand profile can render ANY text seamlessly:
 *   1. Selects the closest built-in archetype (`daniel`, `wayne`, `cj`) based on
 *      the writer's measured Style DNA (slant, cursive flow, average width).
 *   2. Applies affine slant, aspect-width, and x-height warping to archetype glyphs
 *      so synthesized letters visually harmonize with the user's real strokes.
 *   3. Tags every generated character `origin: 'synthesized'` so users can inspect
 *      and optionally redraw them in Glyph Lab.
 */

import { BASE_GLYPHS, HAND_PROFILES } from '../glyphs.js';

const COMPLETE_CHARSET = [
  ...'abcdefghijklmnopqrstuvwxyz',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ...'0123456789',
  '.', ',', ':', ';', '!', '?', '-', "'", '"', '(', ')'
];

function selectBestArchetype(styleDna = {}) {
  const slant = styleDna.slantDeg ?? 1.5;
  const cursive = styleDna.cursiveJoin ?? 0;
  if (cursive > 0.35 || slant >= 6.0) return 'cj';
  if (slant <= -0.3) return 'wayne';
  return 'daniel';
}

function warpStroke(stroke, { scaleX, scaleY, slantShear, pressureBias }) {
  return stroke.map((pt) => {
    const x = pt[0];
    const y = pt[1];
    const p = pt.length >= 3 ? pt[2] : pressureBias;
    const wx = x * scaleX - y * slantShear;
    const wy = y * scaleY;
    return [Number(wx.toFixed(3)), Number(wy.toFixed(3)), Number(p.toFixed(2))];
  });
}

/**
 * Completes a partial extracted glyphMap so every standard character is available.
 * Returns { completedGlyphMap, baseArchetype, extractedChars, synthesizedChars }.
 */
export function synthesizeMissingGlyphs(extractedGlyphMap, styleDna = {}) {
  const baseArchetype = selectBestArchetype(styleDna);
  const archetypeSet = HAND_PROFILES[baseArchetype] || BASE_GLYPHS;

  // Measure writer's average advance width relative to chosen archetype on overlapping chars
  let ratioSum = 0;
  let ratioCount = 0;
  for (const [ch, variants] of Object.entries(extractedGlyphMap)) {
    const arch = archetypeSet[ch]?.[0] || BASE_GLYPHS[ch]?.[0];
    if (arch && variants && variants[0]) {
      ratioSum += (variants[0].w || 0.62) / (arch.w || 0.62);
      ratioCount++;
    }
  }

  const widthRatio = ratioCount > 0 ? Math.max(0.78, Math.min(1.26, ratioSum / ratioCount)) : 1.0;
  const archBaseSlant = baseArchetype === 'cj' ? 9.0 : baseArchetype === 'wayne' ? -1.0 : 1.5;
  const deltaSlantDeg = Math.max(-10, Math.min(10, (styleDna.slantDeg ?? 1.5) - archBaseSlant));
  const slantShear = Math.tan((deltaSlantDeg * Math.PI) / 180) * 0.45;
  const warpCfg = {
    scaleX: widthRatio,
    scaleY: 1.0,
    slantShear,
    pressureBias: 1.0
  };

  const completedGlyphMap = {};
  let extractedChars = 0;
  let synthesizedChars = 0;

  // Copy all real extracted characters first
  for (const [ch, variants] of Object.entries(extractedGlyphMap)) {
    if (Array.isArray(variants) && variants.length > 0) {
      completedGlyphMap[ch] = variants.map((v) => ({ ...v, origin: v.origin || 'extracted' }));
      extractedChars++;
    }
  }

  // Synthesize missing characters from warped archetype
  for (const ch of COMPLETE_CHARSET) {
    if (completedGlyphMap[ch] && completedGlyphMap[ch].length > 0) continue;
    const sourceVariants = archetypeSet[ch] || BASE_GLYPHS[ch];
    if (!sourceVariants) continue;

    completedGlyphMap[ch] = sourceVariants.slice(0, 2).map((v) => ({
      w: Number(Math.max(0.20, v.w * widthRatio).toFixed(3)),
      strokes: v.strokes.map((st) => warpStroke(st, warpCfg)),
      origin: 'synthesized',
      confidence: 0.75
    }));
    synthesizedChars++;
  }

  return {
    completedGlyphMap,
    baseArchetype,
    extractedChars,
    synthesizedChars
  };
}
