# ScriptCraft v3 — Natural Handwriting Studio

A photorealistic, client-side text-to-handwriting web studio powered by a **kinematic variable-width ink ribbon engine**, **Web Worker + OffscreenCanvas**, a **WebGL2 physical optics shader**, **Hybrid AI + Local CV Handwriting Import**, and **Appwrite TablesDB** cloud sync.

## What's New in v3
- **Hyper-Realistic Kinematic Ink Engine (`js/kinematics.js`, `js/engine.js`):**
  - Velocity-curvature pressure ribbons (Two-Thirds Power Law approximation): thicker pooled curves, downstroke finger-flexion pressure bias, ballistic exit tapers, ballpoint micro-skips, and capillary gel/fountain wicking halos.
  - Anchor-aware cubic Bezier cursive co-articulation, shared `tt` crossbars, double-letter divergence, fast pen-lift hover-drag hairlines, correlated 1D value-noise paragraph drift, right-margin word squeeze, and subtle back-page ghost bleed-through.
  - New **Fountain Pen (Blue-Black)** and **0.4mm Fineliner** ink presets, plus **Cream Notebook** and **Engineering Grid** papers with optional top perforated tear edges and fold creases.
- **WebGL2 Physical Optics (`js/gl-lighting.js`):**
  - Single-pass GPU **Pen-Dent Paper Embossing**, **Directional Ballpoint/Gel Ink Specular Sheen**, paper-fiber ink absorption modulation, and smartphone edge lens softness.
- **Upload & Clone Your Handwriting (`js/import/`):**
  - **Calibration Sheet Mode (100% Private Local CV):** Download a 1-page printable/tablet calibration sheet, photograph it, and extract 80 multi-variant pressure-weighted glyphs locally via Chromatic Ink Isolation, Integral-Image Sauvola Binarization, Chamfer Distance Transform, Zhang-Suen Skeletonization, and Tangent-Continuous Stroke Tracing.
  - **Freeform Photo Mode (Privacy-First Pluggable AI):** Supports **Local CV Only**, **100% Private In-Browser WebGPU TrOCR**, **Local LM Studio / Ollama VLM**, or **Zero Data Retention (ZDR) Cloud VLMs** (**Groq Llama 4 Vision** & **Cloudflare Workers AI Llama 4**) via the stateless Appwrite Function proxy in `functions/ai-handwriting-proxy/`.
  - **Morphological Style Synthesizer:** Automatically completes missing rare characters to match your measured Style DNA.
- **Appwrite TablesDB & Offline Cache (`js/db/`, `appwrite.config.json`):**
  - Stores handwriting profiles (`hand_profiles`), vector glyph variants (`profile_glyphs`), saved documents (`documents`), presets (`style_presets`), and import jobs (`import_jobs`) with strict owner row-level security, atomic `TablesDB` transactions, and an offline-first IndexedDB mirror.

## Getting Started

```bash
npm install
npm run dev
```

### Run Tests & Build

```bash
npm test
npm run build
```

### Provision Appwrite TablesDB

Copy `.env.example` to `.env.local`, then provision the `scriptcraft_db` tables either via the Appwrite CLI:

```bash
appwrite push tables
```

or via the included idempotent provisioning script (works on both Appwrite Cloud and local Docker Appwrite):

```bash
APPWRITE_API_KEY=<your-server-api-key> npm run setup:tablesdb
```
