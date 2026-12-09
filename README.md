# ScriptCraft — Natural Handwriting Studio

A fast, client-side text-to-handwriting web app powered by a procedural vector-stroke engine, **Web Worker + OffscreenCanvas**, and a **WebGL2 GLSL** single-pass lighting & camera shader.

## Features
- **Natural Procedural Handwriting:** Multi-variant vector glyphs, coherent biomechanical stroke variation, floating words/letters, irregular spacing, natural overwrites, and an interactive **Glyph Lab** to customize any letter.
- **Paper Surfaces & Formats:** Yellow Pad, Yellow Legal, White Bond Paper, and White Ruled Pad across 1/2 Crosswise, Letter Portrait, A4, and 1/2 Lengthwise formats with multi-page pagination.
- **Realistic Lighting & Desk Photo Mode:** Single-pass WebGL2 GLSL shader for directional light, warm shadow falloff, physical paper wave shading, soft overhead cast shadow, color temperature, exposure, vignette, and procedural CMOS sensor grain.
- **High-DPI Export:** Split export menu for 2× HD PNG, 2× JPG Photo, multi-page PDF print, and Copy to Clipboard.

## Getting Started

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```
