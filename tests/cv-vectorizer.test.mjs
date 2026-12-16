import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeStyleDnaFromGlyphs,
  computeDistanceTransform,
  extractFreeformFromTranscriptions,
  isolateInkChannel,
  sauvolaBinarize,
  segmentFreeformPage,
  stripHorizontalRuledLines,
  vectorizeGlyphPatch,
  zhangSuenSkeletonize
} from '../js/import/cv-vectorizer.js';
import { synthesizeMissingGlyphs } from '../js/import/style-synthesizer.js';

/**
 * Generates a synthetic yellow-pad + non-repro cyan/pink ruled patch with a drawn dark-ink 'L' stroke
 * and an uneven shadow gradient across the image to test real-world CV robustness.
 */
function makeSyntheticGlyphPatch(width = 96, height = 112) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const baselineY = 82;
  const xHeightY = 48;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      // Uneven directional lighting gradient across yellow pad paper
      const shade = 1.0 - (x / width) * 0.22 - (y / height) * 0.12;
      let r = Math.round(242 * shade);
      let g = Math.round(214 * shade);
      let b = Math.round(78 * shade);

      // Non-repro pink baseline & cyan x-height guide
      if (Math.abs(y - baselineY) <= 1) {
        r = 240; g = 156; b = 178;
      } else if (Math.abs(y - xHeightY) <= 1) {
        r = 128; g = 222; b = 236;
      }

      // Draw a crisp dark ballpoint 'L' shape (vertical stem + horizontal foot) with variable thickness
      const onVertStem = Math.abs(x - 30) <= 2 && y >= 22 && y <= baselineY;
      const onFoot = Math.abs(y - baselineY) <= 2 && x >= 30 && x <= 68;
      if (onVertStem || onFoot) {
        r = 22; g = 24; b = 30;
      }

      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }
  }
  return { rgba, width, height, baselineY, xHeightPx: baselineY - xHeightY };
}

test('CV vectorizer strips yellow-pad & non-repro guides, extracts pressure ribbon and normalizes coordinates', () => {
  const { rgba, width, height, baselineY, xHeightPx } = makeSyntheticGlyphPatch();

  const gray = isolateInkChannel(rgba, width, height, { stripGuides: true });
  const mask = sauvolaBinarize(gray, width, height);
  const dist = computeDistanceTransform(mask, width, height);
  const skel = zhangSuenSkeletonize(mask, width, height);

  let skelCount = 0;
  for (let i = 0; i < skel.length; i++) skelCount += skel[i];
  assert.ok(skelCount > 45 && skelCount < 220, `expected clean 1px skeleton count, got ${skelCount}`);
  assert.ok(dist[50 * width + 30] >= 1.5, 'distance transform should measure ink radius at stem center');

  const glyph = vectorizeGlyphPatch(rgba, width, height, {
    baselineY,
    xHeightPx,
    charHint: 'L',
    stripGuides: true
  });

  assert.ok(glyph, 'vectorizeGlyphPatch should recover synthetic glyph');
  assert.ok(glyph.strokes.length >= 1 && glyph.strokes.length <= 3, `expected clean stroke count, got ${glyph.strokes.length}`);
  assert.ok(glyph.w > 0.6 && glyph.w < 2.0, `unexpected advance width: ${glyph.w}`);
  assert.ok(glyph.anchors?.entry && glyph.anchors?.exit, 'glyph must expose entry/exit anchors');
  // Every point must have [x, y, pressure]
  for (const st of glyph.strokes) {
    for (const pt of st) {
      assert.equal(pt.length, 3);
      assert.ok(pt[2] >= 0.5 && pt[2] <= 1.6);
    }
  }
});

test('Style DNA analyzer and Morphological Synthesizer complete a partial alphabet cleanly', () => {
  const { rgba, width, height, baselineY, xHeightPx } = makeSyntheticGlyphPatch();
  const gL = vectorizeGlyphPatch(rgba, width, height, { baselineY, xHeightPx, charHint: 'L' });
  const partial = { L: [gL] };

  const dna = analyzeStyleDnaFromGlyphs(partial);
  assert.ok(Number.isFinite(dna.slantDeg));
  assert.ok(dna.letterSpacing > 0.7 && dna.letterSpacing < 1.3);

  const synth = synthesizeMissingGlyphs(partial, dna);
  assert.equal(synth.extractedChars, 1);
  assert.ok(synth.synthesizedChars >= 60, `expected full alphabet completion, got ${synth.synthesizedChars}`);
  assert.equal(synth.completedGlyphMap.L[0].origin, 'extracted');
  assert.equal(synth.completedGlyphMap.a[0].origin, 'synthesized');
  assert.ok(synth.completedGlyphMap.z.length >= 1);
});

test('extractFreeformFromTranscriptions aligns multi-word lines and splits connected cursive blobs via valleys', () => {
  // Build a synthetic 2-word line ("hi box") where "hi" is connected by a thin ligature and "box" is separated by a clear word gap
  const W = 280, H = 96;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = 248; rgba[i * 4 + 1] = 230; rgba[i * 4 + 2] = 130; rgba[i * 4 + 3] = 255;
  }
  const ink = (x0, y0, x1, y1) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const o = (y * W + x) * 4;
        rgba[o] = 20; rgba[o + 1] = 22; rgba[o + 2] = 28;
      }
    }
  };
  // Word 1: "hi" connected by thin 1px baseline ligature at y=68
  ink(24, 24, 27, 70); // h stem
  ink(27, 46, 42, 49); // h arch
  ink(40, 46, 43, 70); // h right leg
  ink(43, 67, 56, 68); // thin cursive ligature valley
  ink(56, 46, 59, 70); // i stem
  ink(56, 34, 59, 37); // i dot

  // Clear word space (x=60..115), then Word 2: "box"
  ink(120, 24, 123, 70); ink(123, 46, 138, 49); ink(136, 46, 139, 70); ink(123, 67, 138, 70); // b
  ink(152, 46, 168, 49); ink(152, 46, 155, 70); ink(165, 46, 168, 70); ink(152, 67, 168, 70); // o
  ink(182, 46, 198, 70); // x block

  const seg = segmentFreeformPage(rgba, W, H);
  assert.equal(seg.lines.length, 1);

  const ext = extractFreeformFromTranscriptions(rgba, W, H, seg.lines, ['hi box']);
  assert.ok(ext.extractedCount >= 4, `expected >= 4 aligned glyphs, got ${ext.extractedCount}`);
  assert.ok(ext.glyphMap.h && ext.glyphMap.b && ext.glyphMap.o, 'word-level alignment must preserve labels in second word');
  // Verify 'b' box was extracted from word 2 (x > 100), not shifted into word 1!
  const bPreview = ext.previews.find((p) => p.char === 'b');
  assert.ok(bPreview && bPreview.cropBox.x >= 100, `expected 'b' cropBox.x >= 100, got ${bPreview?.cropBox?.x}`);

  // Verify 'i' dot (tittle) was preserved as a separate stroke above the stem
  assert.ok(ext.glyphMap.i && ext.glyphMap.i.length >= 1, 'expected extracted glyph for i');
  assert.ok(
    ext.glyphMap.i[0].strokes.length >= 2,
    `expected 'i' to preserve both stem and tittle dot, got ${ext.glyphMap.i[0].strokes.length} stroke(s)`
  );
});

test('Blue-ruled cream paper photo import suppresses light-blue & gray ruling, separates words, and keeps i dots', () => {
  const W = 420, H = 190;
  const rgba = new Uint8ClampedArray(W * H * 4);

  // Cream paper base (246, 239, 222)
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = 246;
    rgba[i * 4 + 1] = 239;
    rgba[i * 4 + 2] = 222;
    rgba[i * 4 + 3] = 255;
  }

  // Draw full-width light-blue ruled lines (172, 192, 214) — exact RGB that previously defeated r < g - 22
  const drawRule = (yRow, r, g, b, thickness = 2) => {
    for (let dy = 0; dy < thickness; dy++) {
      const y = yRow + dy;
      if (y < 0 || y >= H) continue;
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b;
      }
    }
  };
  drawRule(66, 172, 192, 214, 2);   // Line 1 baseline (light-blue ruling)
  drawRule(104, 172, 192, 214, 2);  // Empty ruled line between text lines
  drawRule(146, 146, 148, 150, 2);  // Line 2 baseline (neutral gray ruling to test morphological stripping!)

  const ink = (x0, y0, x1, y1) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const o = (y * W + x) * 4;
        rgba[o] = 24; rgba[o + 1] = 28; rgba[o + 2] = 36;
      }
    }
  };

  // Line 1 (baseline y=66): "hi it"
  // 'h'
  ink(36, 26, 39, 66); ink(39, 44, 52, 47); ink(50, 44, 53, 66);
  // 'i' (stem + 4x4 tittle dot above)
  ink(66, 44, 69, 66); ink(66, 32, 69, 35);
  // word space -> 'i'
  ink(130, 44, 133, 66); ink(130, 32, 133, 35);
  // 't'
  ink(148, 28, 151, 66); ink(142, 42, 158, 45);

  // Line 2 (baseline y=146 on neutral gray rule): "ox in"
  // 'o'
  ink(38, 124, 54, 127); ink(38, 124, 41, 146); ink(51, 124, 54, 146); ink(38, 143, 54, 146);
  // 'x'
  ink(68, 124, 72, 146); ink(76, 124, 80, 146); ink(68, 133, 80, 137);
  // word space -> 'i'
  ink(136, 124, 139, 146); ink(136, 112, 139, 115);
  // 'n'
  ink(152, 124, 155, 146); ink(155, 124, 168, 127); ink(166, 124, 169, 146);

  // Verify morphological line stripper cleanly removes full-width gray rule while preserving stems
  const gray = isolateInkChannel(rgba, W, H, { stripGuides: true });
  const rawMask = sauvolaBinarize(gray, W, H, { windowRadius: 14, k: 0.22, minContrast: 20 });
  const { mask: stripped } = stripHorizontalRuledLines(rawMask, W, H);
  // Empty margin on line 2's gray rule must be 0 after stripping
  assert.equal(stripped[146 * W + 10], 0, 'gray ruled line in left margin must be stripped');
  assert.equal(stripped[146 * W + 300], 0, 'gray ruled line in right margin must be stripped');
  // Gap between 'ox' and 'in' on gray rule must be 0 so words never fuse
  assert.equal(stripped[146 * W + 105], 0, 'gray ruled line between words must be stripped');

  const seg = segmentFreeformPage(rgba, W, H);
  assert.equal(seg.lines.length, 2, `expected exactly 2 text lines (empty ruled line ignored), got ${seg.lines.length}`);
  assert.ok(seg.lines[0].charBoxes.length >= 4, `line 1 should split into discrete glyphs, got ${seg.lines[0].charBoxes.length}`);
  assert.ok(seg.lines[1].charBoxes.length >= 4, `line 2 should split into discrete glyphs, got ${seg.lines[1].charBoxes.length}`);
  // No single charBox may span the whole ruled line width
  for (const ln of seg.lines) {
    for (const b of ln.charBoxes) {
      assert.ok(b.w < W * 0.25, `ruled line fused charBox to width ${b.w}`);
    }
  }

  const ext = extractFreeformFromTranscriptions(rgba, W, H, seg.lines, ['hi it', 'ox in']);
  assert.ok(ext.extractedCount >= 6, `expected >= 6 extracted glyphs from ruled cream page, got ${ext.extractedCount}`);
  assert.ok(ext.glyphMap.h && ext.glyphMap.i && ext.glyphMap.t && ext.glyphMap.o && ext.glyphMap.n);
  // Every extracted 'i' variant should keep its tittle dot (2 strokes)
  assert.ok(
    ext.glyphMap.i.some((g) => g.strokes.length >= 2),
    'expected at least one extracted i variant to keep its tittle dot'
  );
});
