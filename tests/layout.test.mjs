import test from 'node:test';
import assert from 'node:assert/strict';
import { INK_PRESETS, layoutPages } from '../js/engine.js';
import { getGlyphVariants } from '../js/glyphs.js';

test('layoutPages paginates long text cleanly and respects dynamic imported profiles', () => {
  const dynamicProfiles = {
    'custom-prof-1': {
      a: [{ w: 0.75, strokes: [[[0.1, -0.5], [0.6, 0.0, 1.2]]] }]
    }
  };
  const v = getGlyphVariants('a', {}, 'custom-prof-1', dynamicProfiles);
  assert.equal(v.length, 1);
  assert.equal(v[0].w, 0.75);

  const longText = Array.from({ length: 45 }, (_, i) => `Line ${i + 1}: Testing natural handwriting pagination and right margin squeeze behavior across multiple pages.`).join('\n');
  const res = layoutPages(
    longText,
    {
      pageFormat: 'portrait-letter',
      paperType: 'yellow-pad',
      fontSize: 17.5,
      lineSpacing: 44,
      letterSpacing: 0.94,
      wordSpacing: 1.24,
      leftMarginPx: 44,
      rightMarginPx: 42,
      spacingChaos: 0.15,
      handProfile: 'custom-prof-1',
      seed: 2026
    },
    {},
    dynamicProfiles
  );

  assert.ok(res.pages.length >= 2, `expected multi-page pagination, got ${res.pages.length}`);
  assert.ok(res.pages[0].length > 0);
  // Ensure every word token has finite squeeze in [0.85, 1.0]
  for (const page of res.pages) {
    for (const line of page) {
      for (const tok of line.tokens) {
        if (tok.type === 'word') {
          assert.ok(tok.squeeze >= 0.85 && tok.squeeze <= 1.0);
        }
      }
    }
  }
});

test('INK_PRESETS includes v3 fountain and fineliner presets with optical properties', () => {
  assert.ok(INK_PRESETS['fountain-blue-black']);
  assert.ok(INK_PRESETS['fountain-blue-black'].flex > 0.5);
  assert.ok(INK_PRESETS['fineliner-04']);
  assert.ok(INK_PRESETS['black-ballpoint'].sheen > 0.5);
});
