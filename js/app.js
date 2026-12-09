/**
 * ScriptCraft — Studio UI Controller, Live Canvas Preview, Export & Glyph Lab
 */

import { BASE_GLYPHS, loadCustomGlyphs, saveCustomGlyphs } from './glyphs.js';
import { PAPER_PRESETS } from './paper.js';
import { LIGHTING_PRESETS } from './lighting.js';
import { renderHandwritingPage, STYLE_PRESETS } from './engine.js';

const DEFAULT_SAMPLE_TEXT = `Daniel D. Bobis
Answer :
The failed controls are offboarding and authentication, since the former contractors account stayed active and MFA was not enforced on the VPN. The team should immediately disable the account, terminate all active VPN sessions, and check the access logs to see what systems or data were touched. To reduce future risk, the organization should enforce mandatory MFA for all remote access, automate account deactivation when contract ends, add conditional access rules to block unfamiliar locations or unusual login hours, and run regular access reviews.`;

const state = {
  text: DEFAULT_SAMPLE_TEXT,
  seed: 2026,
  currentPage: 0,
  totalPages: 1,
  zoomMode: 'fit',

  paperType: 'yellow-pad',
  pageFormat: 'half-crosswise',
  showMarginLine: false,
  topMarginRatio: 0.165,
  paperTextureStrength: 1.0,

  inkType: 'black-ballpoint',
  fontSize: 17.5,
  penThickness: 1.0,
  inkDarkness: 1.0,

  lineSpacing: 45,
  letterSpacing: 0.94,
  wordSpacing: 1.24,
  leftMarginPx: 44,
  rightMarginPx: 42,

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

  lighting: { ...LIGHTING_PRESETS['natural-desk'] }
};

let customGlyphs = loadCustomGlyphs();
let customGlyphVersion = 1;
let renderTimer = null;
let renderWorker = null;
let workerReady = false;
let latestRequestId = 0;
let exportRequestId = 0;
const pendingExports = new Map();

function initRenderWorker() {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return;
  try {
    renderWorker = new Worker(new URL('./render.worker.js', import.meta.url), { type: 'module' });
    workerReady = true;

    renderWorker.onmessage = (evt) => {
      const msg = evt.data;
      if (!msg) return;

      if (msg.type === 'frame') {
        const { bitmap, width, height, meta } = msg;
        const canvas = els.previewCanvas;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        applyFrameMeta(meta, true);
      } else if (msg.type === 'export-done') {
        const pending = pendingExports.get(msg.requestId);
        if (pending) {
          pendingExports.delete(msg.requestId);
          pending.resolve(msg.blobs);
        }
      } else if (msg.type === 'export-error') {
        const pending = pendingExports.get(msg.requestId);
        if (pending) {
          pendingExports.delete(msg.requestId);
          pending.reject(new Error(msg.message));
        }
      } else if (msg.type === 'error') {
        // Gracefully fall back to main thread on unexpected worker error
        workerReady = false;
      }
    };

    renderWorker.onerror = () => {
      workerReady = false;
    };
  } catch {
    workerReady = false;
  }
}

// ================= DOM REFERENCES =================
const els = {
  textInput: document.getElementById('textInput'),
  textStats: document.getElementById('textStats'),
  previewCanvas: document.getElementById('previewCanvas'),
  canvasViewport: document.getElementById('canvasViewport'),
  canvasHolder: document.getElementById('canvasHolder'),
  pageIndicator: document.getElementById('pageIndicator'),
  btnPrevPage: document.getElementById('btnPrevPage'),
  btnNextPage: document.getElementById('btnNextPage'),
  customGlyphBadge: document.getElementById('customGlyphBadge'),
  perfPill: document.getElementById('perfPill'),
  toast: document.getElementById('toast'),

  // Paper
  pageFormatSelect: document.getElementById('pageFormatSelect'),
  toggleMarginLine: document.getElementById('toggleMarginLine'),
  sliderHeaderRatio: document.getElementById('sliderHeaderRatio'),
  valHeaderRatio: document.getElementById('valHeaderRatio'),
  sliderPaperGrain: document.getElementById('sliderPaperGrain'),
  valPaperGrain: document.getElementById('valPaperGrain'),

  // Lighting
  togglePhotoFrame: document.getElementById('togglePhotoFrame'),
  deskStyleRow: document.getElementById('deskStyleRow'),
  deskStyleSelect: document.getElementById('deskStyleSelect'),
  sliderLightAngle: document.getElementById('sliderLightAngle'),
  valLightAngle: document.getElementById('valLightAngle'),
  sliderLightIntensity: document.getElementById('sliderLightIntensity'),
  valLightIntensity: document.getElementById('valLightIntensity'),
  sliderShadowDepth: document.getElementById('sliderShadowDepth'),
  valShadowDepth: document.getElementById('valShadowDepth'),
  sliderCastShadow: document.getElementById('sliderCastShadow'),
  valCastShadow: document.getElementById('valCastShadow'),
  sliderPaperRipple: document.getElementById('sliderPaperRipple'),
  valPaperRipple: document.getElementById('valPaperRipple'),
  sliderWarmth: document.getElementById('sliderWarmth'),
  valWarmth: document.getElementById('valWarmth'),
  sliderExposure: document.getElementById('sliderExposure'),
  valExposure: document.getElementById('valExposure'),
  sliderVignette: document.getElementById('sliderVignette'),
  valVignette: document.getElementById('valVignette'),
  sliderCameraGrain: document.getElementById('sliderCameraGrain'),
  valCameraGrain: document.getElementById('valCameraGrain'),
  sliderTilt: document.getElementById('sliderTilt'),
  valTilt: document.getElementById('valTilt'),

  // Spacing & Ink
  sliderFontSize: document.getElementById('sliderFontSize'),
  valFontSize: document.getElementById('valFontSize'),
  sliderPenThickness: document.getElementById('sliderPenThickness'),
  valPenThickness: document.getElementById('valPenThickness'),
  sliderInkDarkness: document.getElementById('sliderInkDarkness'),
  valInkDarkness: document.getElementById('valInkDarkness'),
  sliderLineSpacing: document.getElementById('sliderLineSpacing'),
  valLineSpacing: document.getElementById('valLineSpacing'),
  sliderLetterSpacing: document.getElementById('sliderLetterSpacing'),
  valLetterSpacing: document.getElementById('valLetterSpacing'),
  sliderWordSpacing: document.getElementById('sliderWordSpacing'),
  valWordSpacing: document.getElementById('valWordSpacing'),
  sliderLeftMargin: document.getElementById('sliderLeftMargin'),
  valLeftMargin: document.getElementById('valLeftMargin'),
  sliderRightMargin: document.getElementById('sliderRightMargin'),
  valRightMargin: document.getElementById('valRightMargin'),

  // Naturalness
  sliderFloatingWords: document.getElementById('sliderFloatingWords'),
  valFloatingWords: document.getElementById('valFloatingWords'),
  sliderIrregularity: document.getElementById('sliderIrregularity'),
  valIrregularity: document.getElementById('valIrregularity'),
  sliderSpacingChaos: document.getElementById('sliderSpacingChaos'),
  valSpacingChaos: document.getElementById('valSpacingChaos'),
  sliderPenMistakes: document.getElementById('sliderPenMistakes'),
  valPenMistakes: document.getElementById('valPenMistakes'),
  sliderMessiness: document.getElementById('sliderMessiness'),
  valMessiness: document.getElementById('valMessiness'),
  sliderSlant: document.getElementById('sliderSlant'),
  valSlant: document.getElementById('valSlant'),
  sliderBaselineJitter: document.getElementById('sliderBaselineJitter'),
  valBaselineJitter: document.getElementById('valBaselineJitter'),
  sliderLineStartWobble: document.getElementById('sliderLineStartWobble'),
  valLineStartWobble: document.getElementById('valLineStartWobble'),
  sliderSizeVariance: document.getElementById('sliderSizeVariance'),
  valSizeVariance: document.getElementById('valSizeVariance'),
  toggleNaturalQuirks: document.getElementById('toggleNaturalQuirks')
};

// ================= UTILITIES =================
let toastTimeout = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => els.toast.classList.add('hidden'), 2600);
}

function updateStats() {
  const words = state.text.trim() ? state.text.trim().split(/\s+/).length : 0;
  els.textStats.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
}

function updateCustomBadge() {
  const count = Object.keys(customGlyphs).length;
  if (count > 0) {
    els.customGlyphBadge.textContent = count;
    els.customGlyphBadge.classList.remove('hidden');
  } else {
    els.customGlyphBadge.classList.add('hidden');
  }
}

const PREVIEW_DPR = 1;
let rafId = null;

function applyFrameMeta(result, viaWorker) {
  state.totalPages = result.totalPages;
  state.currentPage = result.currentPage;

  els.pageIndicator.textContent = `Page ${state.currentPage + 1} of ${state.totalPages}`;
  els.btnPrevPage.disabled = state.currentPage <= 0;
  els.btnNextPage.disabled = state.currentPage >= state.totalPages - 1;

  if (els.perfPill && result.renderMs !== undefined) {
    const ms = result.renderMs < 1 ? result.renderMs.toFixed(2) : result.renderMs.toFixed(1);
    const mode = viaWorker ? `${result.backend} • Worker` : result.backend;
    els.perfPill.textContent = `${ms} ms • ${mode}`;
  }

  applyCanvasZoom();
}

function applyCanvasZoom() {
  const canvas = els.previewCanvas;
  const vp = els.canvasViewport;
  if (!canvas.width || !canvas.height) return;

  const logicalW = canvas.width / PREVIEW_DPR;
  const logicalH = canvas.height / PREVIEW_DPR;

  if (state.zoomMode === 'fit') {
    const availW = Math.max(240, vp.clientWidth - 48);
    const availH = Math.max(240, vp.clientHeight - 48);
    const ratio = Math.min(1, availW / logicalW, availH / logicalH);
    canvas.style.width = `${Math.round(logicalW * ratio)}px`;
    canvas.style.height = `${Math.round(logicalH * ratio)}px`;
  } else {
    const z = parseFloat(state.zoomMode) || 1;
    canvas.style.width = `${Math.round(logicalW * z)}px`;
    canvas.style.height = `${Math.round(logicalH * z)}px`;
  }
}

function snapshotConfig() {
  return {
    seed: state.seed,
    paperType: state.paperType,
    pageFormat: state.pageFormat,
    showMarginLine: state.showMarginLine,
    topMarginRatio: state.topMarginRatio,
    paperTextureStrength: state.paperTextureStrength,
    inkType: state.inkType,
    fontSize: state.fontSize,
    penThickness: state.penThickness,
    inkDarkness: state.inkDarkness,
    lineSpacing: state.lineSpacing,
    letterSpacing: state.letterSpacing,
    wordSpacing: state.wordSpacing,
    leftMarginPx: state.leftMarginPx,
    rightMarginPx: state.rightMarginPx,
    slantDeg: state.slantDeg,
    messiness: state.messiness,
    irregularity: state.irregularity,
    floatingWords: state.floatingWords,
    spacingChaos: state.spacingChaos,
    baselineJitter: state.baselineJitter,
    lineStartWobble: state.lineStartWobble,
    sizeVariance: state.sizeVariance,
    penMistakes: state.penMistakes,
    naturalQuirks: state.naturalQuirks,
    lighting: { ...state.lighting }
  };
}

function renderNow() {
  if (workerReady && renderWorker) {
    renderWorker.postMessage({
      type: 'render',
      requestId: ++latestRequestId,
      text: state.text,
      config: snapshotConfig(),
      pageIndex: state.currentPage,
      customGlyphs,
      customGlyphVersion,
      scale: PREVIEW_DPR
    });
    return;
  }

  const result = renderHandwritingPage(
    els.previewCanvas,
    state.text,
    state,
    state.currentPage,
    customGlyphs,
    PREVIEW_DPR,
    customGlyphVersion
  );
  applyFrameMeta(result, false);
}

function scheduleRender(immediate = false) {
  if (workerReady && renderWorker) {
    // Worker natively coalesces stale frames, so dispatch immediately on rAF for instant 120fps feel!
    if (immediate) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      renderNow();
      return;
    }
    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        renderNow();
      });
    }
    return;
  }

  if (immediate) {
    clearTimeout(renderTimer);
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = null;
      renderNow();
    });
    return;
  }
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = null;
      renderNow();
    });
  }, 32);
}

function updateRangeFills() {
  document.querySelectorAll('input[type="range"]').forEach((el) => {
    const min = parseFloat(el.min) || 0;
    const max = parseFloat(el.max) || 100;
    const val = parseFloat(el.value) || 0;
    const pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
    el.style.setProperty('--fill', `${pct.toFixed(1)}%`);
  });
}

// ================= SYNC UI FROM STATE =================
function syncLightingUI() {
  const l = state.lighting;
  els.togglePhotoFrame.checked = !!l.photoFrame;
  els.deskStyleRow.style.display = l.photoFrame ? 'flex' : 'none';
  els.deskStyleSelect.value = l.deskStyle || 'office-desk';

  els.sliderLightAngle.value = l.lightAngle;
  els.valLightAngle.textContent = `${Math.round(l.lightAngle)}°`;

  els.sliderLightIntensity.value = Math.round(l.lightIntensity * 100);
  els.valLightIntensity.textContent = `${Math.round(l.lightIntensity * 100)}%`;

  els.sliderShadowDepth.value = Math.round(l.shadowDepth * 100);
  els.valShadowDepth.textContent = `${Math.round(l.shadowDepth * 100)}%`;

  els.sliderCastShadow.value = Math.round(l.castShadow * 100);
  els.valCastShadow.textContent = `${Math.round(l.castShadow * 100)}%`;

  els.sliderPaperRipple.value = Math.round(l.paperRipple * 100);
  els.valPaperRipple.textContent = `${Math.round(l.paperRipple * 100)}%`;

  els.sliderWarmth.value = Math.round(l.warmth * 100);
  els.valWarmth.textContent = `${l.warmth >= 0 ? '+' : ''}${Math.round(l.warmth * 100)}`;

  els.sliderExposure.value = Math.round(l.exposure * 100);
  els.valExposure.textContent = `${l.exposure >= 0 ? '+' : ''}${Math.round(l.exposure * 100)}`;

  els.sliderVignette.value = Math.round(l.vignette * 100);
  els.valVignette.textContent = `${Math.round(l.vignette * 100)}%`;

  els.sliderCameraGrain.value = Math.round(l.cameraGrain * 100);
  els.valCameraGrain.textContent = `${Math.round(l.cameraGrain * 100)}%`;

  els.sliderTilt.value = l.tiltDeg;
  els.valTilt.textContent = `${Number(l.tiltDeg).toFixed(1)}°`;
  updateRangeFills();
}

function syncNaturalnessUI() {
  els.sliderFontSize.value = state.fontSize;
  els.valFontSize.textContent = `${state.fontSize.toFixed(1)}px`;

  els.sliderLineSpacing.value = state.lineSpacing;
  els.valLineSpacing.textContent = `${state.lineSpacing}px`;

  els.sliderLeftMargin.value = state.leftMarginPx;
  els.valLeftMargin.textContent = `${state.leftMarginPx}px`;

  els.sliderRightMargin.value = state.rightMarginPx;
  els.valRightMargin.textContent = `${state.rightMarginPx}px`;

  els.sliderFloatingWords.value = Math.round(state.floatingWords * 100);
  els.valFloatingWords.textContent = `${Math.round(state.floatingWords * 100)}%`;

  els.sliderIrregularity.value = Math.round(state.irregularity * 100);
  els.valIrregularity.textContent = `${Math.round(state.irregularity * 100)}%`;

  els.sliderSpacingChaos.value = Math.round(state.spacingChaos * 100);
  els.valSpacingChaos.textContent = `${Math.round(state.spacingChaos * 100)}%`;

  els.sliderPenMistakes.value = Math.round(state.penMistakes * 100);
  els.valPenMistakes.textContent = `${Math.round(state.penMistakes * 100)}%`;

  els.sliderMessiness.value = Math.round(state.messiness * 100);
  els.valMessiness.textContent = `${Math.round(state.messiness * 100)}%`;

  els.sliderSlant.value = state.slantDeg;
  els.valSlant.textContent = `${state.slantDeg >= 0 ? '+' : ''}${state.slantDeg.toFixed(1)}°`;

  els.sliderBaselineJitter.value = Math.round(state.baselineJitter * 100);
  els.valBaselineJitter.textContent = `${Math.round(state.baselineJitter * 100)}%`;

  els.sliderLineStartWobble.value = Math.round(state.lineStartWobble * 100);
  els.valLineStartWobble.textContent = `${Math.round(state.lineStartWobble * 100)}%`;

  els.sliderSizeVariance.value = Math.round(state.sizeVariance * 100);
  els.valSizeVariance.textContent = `${Math.round(state.sizeVariance * 100)}%`;

  els.sliderLetterSpacing.value = state.letterSpacing;
  els.valLetterSpacing.textContent = `${state.letterSpacing.toFixed(2)}×`;

  els.sliderWordSpacing.value = state.wordSpacing;
  els.valWordSpacing.textContent = `${state.wordSpacing.toFixed(2)}×`;
  updateRangeFills();
}

// ================= WIRE UP CONTROLS =================
function initControls() {
  els.textInput.value = state.text;
  updateStats();
  updateCustomBadge();
  syncLightingUI();
  syncNaturalnessUI();

  els.textInput.addEventListener('input', () => {
    state.text = els.textInput.value;
    updateStats();
    scheduleRender();
  });

  document.getElementById('btnLoadSample').addEventListener('click', () => {
    state.text = DEFAULT_SAMPLE_TEXT;
    els.textInput.value = state.text;
    state.currentPage = 0;
    updateStats();
    scheduleRender(true);
  });

  document.getElementById('btnClearText').addEventListener('click', () => {
    state.text = '';
    els.textInput.value = '';
    state.currentPage = 0;
    updateStats();
    scheduleRender(true);
  });

  // Tabs
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(`panel-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // Paper presets
  document.querySelectorAll('#paperPresetGrid .paper-card').forEach((card) => {
    card.addEventListener('click', () => {
      document.querySelectorAll('#paperPresetGrid .paper-card').forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      const id = card.dataset.paper;
      const preset = PAPER_PRESETS[id];
      state.paperType = id;
      state.showMarginLine = preset.showMarginLine;
      state.topMarginRatio = preset.headerRatio;
      els.toggleMarginLine.checked = state.showMarginLine;
      els.sliderHeaderRatio.value = (state.topMarginRatio * 100).toFixed(1);
      els.valHeaderRatio.textContent = `${Math.round(state.topMarginRatio * 100)}%`;

      // Auto-switch to portrait for bond paper if user picks bond
      if (id === 'bond-white' && state.pageFormat === 'half-crosswise') {
        state.pageFormat = 'portrait-letter';
        els.pageFormatSelect.value = state.pageFormat;
      }
      scheduleRender(true);
    });
  });

  els.pageFormatSelect.addEventListener('change', () => {
    state.pageFormat = els.pageFormatSelect.value;
    state.currentPage = 0;
    scheduleRender(true);
  });

  els.toggleMarginLine.addEventListener('change', () => {
    state.showMarginLine = els.toggleMarginLine.checked;
    scheduleRender(true);
  });

  els.sliderHeaderRatio.addEventListener('input', () => {
    state.topMarginRatio = parseFloat(els.sliderHeaderRatio.value) / 100;
    els.valHeaderRatio.textContent = `${Math.round(state.topMarginRatio * 100)}%`;
    scheduleRender();
  });

  els.sliderPaperGrain.addEventListener('input', () => {
    state.paperTextureStrength = parseFloat(els.sliderPaperGrain.value) / 100;
    els.valPaperGrain.textContent = `${els.sliderPaperGrain.value}%`;
    scheduleRender();
  });

  // Lighting presets
  document.querySelectorAll('#lightingPresetGrid .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#lightingPresetGrid .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.lighting = { ...LIGHTING_PRESETS[chip.dataset.lighting] };
      syncLightingUI();
      scheduleRender(true);
    });
  });

  els.togglePhotoFrame.addEventListener('change', () => {
    state.lighting.photoFrame = els.togglePhotoFrame.checked;
    els.deskStyleRow.style.display = state.lighting.photoFrame ? 'flex' : 'none';
    scheduleRender(true);
  });

  els.deskStyleSelect.addEventListener('change', () => {
    state.lighting.deskStyle = els.deskStyleSelect.value;
    scheduleRender(true);
  });

  const bindLightSlider = (slider, valEl, key, scale = 1, fmt = (v) => `${v}%`) => {
    slider.addEventListener('input', () => {
      const raw = parseFloat(slider.value);
      state.lighting[key] = raw * scale;
      valEl.textContent = fmt(raw);
      scheduleRender();
    });
  };

  bindLightSlider(els.sliderLightAngle, els.valLightAngle, 'lightAngle', 1, (v) => `${Math.round(v)}°`);
  bindLightSlider(els.sliderLightIntensity, els.valLightIntensity, 'lightIntensity', 0.01);
  bindLightSlider(els.sliderShadowDepth, els.valShadowDepth, 'shadowDepth', 0.01);
  bindLightSlider(els.sliderCastShadow, els.valCastShadow, 'castShadow', 0.01);
  bindLightSlider(els.sliderPaperRipple, els.valPaperRipple, 'paperRipple', 0.01);
  bindLightSlider(els.sliderWarmth, els.valWarmth, 'warmth', 0.01, (v) => `${v >= 0 ? '+' : ''}${Math.round(v)}`);
  bindLightSlider(els.sliderExposure, els.valExposure, 'exposure', 0.01, (v) => `${v >= 0 ? '+' : ''}${Math.round(v)}`);
  bindLightSlider(els.sliderVignette, els.valVignette, 'vignette', 0.01);
  bindLightSlider(els.sliderCameraGrain, els.valCameraGrain, 'cameraGrain', 0.01);
  bindLightSlider(els.sliderTilt, els.valTilt, 'tiltDeg', 1, (v) => `${v.toFixed(1)}°`);

  // Ink presets
  document.querySelectorAll('#inkPresetGrid .ink-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#inkPresetGrid .ink-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.inkType = chip.dataset.ink;
      scheduleRender(true);
    });
  });

  // Spacing & Ink sliders
  els.sliderFontSize.addEventListener('input', () => {
    state.fontSize = parseFloat(els.sliderFontSize.value);
    els.valFontSize.textContent = `${state.fontSize.toFixed(1)}px`;
    scheduleRender();
  });

  els.sliderPenThickness.addEventListener('input', () => {
    state.penThickness = parseFloat(els.sliderPenThickness.value);
    els.valPenThickness.textContent = `${state.penThickness.toFixed(2)}×`;
    scheduleRender();
  });

  els.sliderInkDarkness.addEventListener('input', () => {
    state.inkDarkness = parseFloat(els.sliderInkDarkness.value) / 100;
    els.valInkDarkness.textContent = `${els.sliderInkDarkness.value}%`;
    scheduleRender();
  });

  els.sliderLineSpacing.addEventListener('input', () => {
    state.lineSpacing = parseInt(els.sliderLineSpacing.value, 10);
    els.valLineSpacing.textContent = `${state.lineSpacing}px`;
    scheduleRender();
  });

  els.sliderLetterSpacing.addEventListener('input', () => {
    state.letterSpacing = parseFloat(els.sliderLetterSpacing.value);
    els.valLetterSpacing.textContent = `${state.letterSpacing.toFixed(2)}×`;
    scheduleRender();
  });

  els.sliderWordSpacing.addEventListener('input', () => {
    state.wordSpacing = parseFloat(els.sliderWordSpacing.value);
    els.valWordSpacing.textContent = `${state.wordSpacing.toFixed(2)}×`;
    scheduleRender();
  });

  els.sliderLeftMargin.addEventListener('input', () => {
    state.leftMarginPx = parseInt(els.sliderLeftMargin.value, 10);
    els.valLeftMargin.textContent = `${state.leftMarginPx}px`;
    scheduleRender();
  });

  els.sliderRightMargin.addEventListener('input', () => {
    state.rightMarginPx = parseInt(els.sliderRightMargin.value, 10);
    els.valRightMargin.textContent = `${state.rightMarginPx}px`;
    scheduleRender();
  });

  // Naturalness presets & sliders
  document.querySelectorAll('#stylePresetGrid .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#stylePresetGrid .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      const preset = STYLE_PRESETS[chip.dataset.style];
      state.slantDeg = preset.slantDeg;
      state.messiness = preset.messiness;
      state.irregularity = preset.irregularity;
      state.floatingWords = preset.floatingWords;
      state.spacingChaos = preset.spacingChaos;
      state.baselineJitter = preset.baselineJitter;
      state.lineStartWobble = preset.lineStartWobble;
      state.sizeVariance = preset.sizeVariance;
      state.penMistakes = preset.penMistakes;
      if (preset.naturalQuirks !== undefined) {
        state.naturalQuirks = preset.naturalQuirks;
        els.toggleNaturalQuirks.checked = state.naturalQuirks;
      }
      state.letterSpacing = preset.letterSpacing;
      state.wordSpacing = preset.wordSpacing;
      syncNaturalnessUI();
      scheduleRender(true);
    });
  });

  els.sliderFloatingWords.addEventListener('input', () => {
    state.floatingWords = parseFloat(els.sliderFloatingWords.value) / 100;
    els.valFloatingWords.textContent = `${els.sliderFloatingWords.value}%`;
    scheduleRender();
  });

  els.sliderIrregularity.addEventListener('input', () => {
    state.irregularity = parseFloat(els.sliderIrregularity.value) / 100;
    els.valIrregularity.textContent = `${els.sliderIrregularity.value}%`;
    scheduleRender();
  });

  els.sliderSpacingChaos.addEventListener('input', () => {
    state.spacingChaos = parseFloat(els.sliderSpacingChaos.value) / 100;
    els.valSpacingChaos.textContent = `${els.sliderSpacingChaos.value}%`;
    scheduleRender();
  });

  els.sliderPenMistakes.addEventListener('input', () => {
    state.penMistakes = parseFloat(els.sliderPenMistakes.value) / 100;
    els.valPenMistakes.textContent = `${els.sliderPenMistakes.value}%`;
    scheduleRender();
  });

  els.sliderMessiness.addEventListener('input', () => {
    state.messiness = parseFloat(els.sliderMessiness.value) / 100;
    els.valMessiness.textContent = `${els.sliderMessiness.value}%`;
    scheduleRender();
  });

  els.sliderSlant.addEventListener('input', () => {
    state.slantDeg = parseFloat(els.sliderSlant.value);
    els.valSlant.textContent = `${state.slantDeg >= 0 ? '+' : ''}${state.slantDeg.toFixed(1)}°`;
    scheduleRender();
  });

  els.sliderBaselineJitter.addEventListener('input', () => {
    state.baselineJitter = parseFloat(els.sliderBaselineJitter.value) / 100;
    els.valBaselineJitter.textContent = `${els.sliderBaselineJitter.value}%`;
    scheduleRender();
  });

  els.sliderLineStartWobble.addEventListener('input', () => {
    state.lineStartWobble = parseFloat(els.sliderLineStartWobble.value) / 100;
    els.valLineStartWobble.textContent = `${els.sliderLineStartWobble.value}%`;
    scheduleRender();
  });

  els.sliderSizeVariance.addEventListener('input', () => {
    state.sizeVariance = parseFloat(els.sliderSizeVariance.value) / 100;
    els.valSizeVariance.textContent = `${els.sliderSizeVariance.value}%`;
    scheduleRender();
  });

  els.toggleNaturalQuirks.addEventListener('change', () => {
    state.naturalQuirks = els.toggleNaturalQuirks.checked;
    scheduleRender(true);
  });

  // Pagination & Zoom
  els.btnPrevPage.addEventListener('click', () => {
    if (state.currentPage > 0) {
      state.currentPage--;
      renderNow();
    }
  });

  els.btnNextPage.addEventListener('click', () => {
    if (state.currentPage < state.totalPages - 1) {
      state.currentPage++;
      renderNow();
    }
  });

  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.zoom-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.zoomMode = btn.dataset.zoom;
      applyCanvasZoom();
    });
  });

  window.addEventListener('resize', () => applyCanvasZoom());

  // Randomize Hand Variation
  document.getElementById('btnRandomize').addEventListener('click', () => {
    state.seed = Math.floor(Math.random() * 999999);
    renderNow();
    showToast('Generated fresh natural hand variations');
  });

  // Async Off-Thread 2x HD Export Actions (zero UI freeze!)
  async function exportPagesAsBlobs(pages, mimeType = 'image/png', quality = 0.94, scale = 2) {
    if (workerReady && renderWorker) {
      return new Promise((resolve, reject) => {
        const reqId = ++exportRequestId;
        pendingExports.set(reqId, { resolve, reject });
        renderWorker.postMessage({
          type: 'export',
          requestId: reqId,
          text: state.text,
          config: snapshotConfig(),
          pages,
          customGlyphs,
          customGlyphVersion,
          scale,
          mimeType,
          quality
        });
      });
    }
    // Main-thread fallback
    const out = [];
    for (const pageIdx of pages) {
      const off = document.createElement('canvas');
      renderHandwritingPage(off, state.text, state, pageIdx, customGlyphs, scale, customGlyphVersion);
      const blob = await new Promise((res) => off.toBlob(res, mimeType, quality));
      out.push({ pageIdx, blob });
    }
    return out;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // Split Export Dropdown Menu
  const exportSplit = document.getElementById('exportSplit');
  const exportMenu = document.getElementById('exportMenu');
  const btnExportMenuToggle = document.getElementById('btnExportMenuToggle');

  function setExportMenuOpen(open) {
    exportMenu.classList.toggle('hidden', !open);
    exportSplit.classList.toggle('open', open);
    btnExportMenuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  btnExportMenuToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setExportMenuOpen(exportMenu.classList.contains('hidden'));
  });

  document.addEventListener('click', (e) => {
    if (!exportSplit.contains(e.target)) setExportMenuOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setExportMenuOpen(false);
  });

  async function runExportPng() {
    setExportMenuOpen(false);
    const [{ blob }] = await exportPagesAsBlobs([state.currentPage], 'image/png', 1, 2);
    downloadBlob(blob, `handwriting-page-${state.currentPage + 1}.png`);
    showToast(`Exported HD PNG (Page ${state.currentPage + 1})`);
  }

  document.getElementById('btnExportMain').addEventListener('click', runExportPng);
  document.getElementById('btnExportPng').addEventListener('click', runExportPng);

  document.getElementById('btnExportJpg').addEventListener('click', async () => {
    setExportMenuOpen(false);
    const [{ blob }] = await exportPagesAsBlobs([state.currentPage], 'image/jpeg', 0.93, 2);
    downloadBlob(blob, `handwriting-photo-page-${state.currentPage + 1}.jpg`);
    showToast(`Saved Realistic Photo JPG (Page ${state.currentPage + 1})`);
  });

  document.getElementById('btnCopy').addEventListener('click', async () => {
    setExportMenuOpen(false);
    try {
      const [{ blob }] = await exportPagesAsBlobs([state.currentPage], 'image/png', 1, 2);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showToast('Copied HD handwriting image to clipboard');
    } catch {
      showToast('Clipboard blocked — use Export PNG instead');
    }
  });

  document.getElementById('btnPrintPdf').addEventListener('click', async () => {
    setExportMenuOpen(false);
    const win = window.open('', '_blank');
    if (!win) {
      showToast('Popup blocked — allow popups to print PDF');
      return;
    }
    const pageIndices = Array.from({ length: state.totalPages }, (_, i) => i);
    const results = await exportPagesAsBlobs(pageIndices, 'image/jpeg', 0.94, 2);
    const imgs = results.map(({ blob }) => {
      const url = URL.createObjectURL(blob);
      return `<div class="page"><img src="${url}" /></div>`;
    });
    win.document.write(`<!DOCTYPE html>
      <html>
        <head>
          <title>Handwriting Export</title>
          <style>
            @page { margin: 0; }
            body { margin: 0; background: #fff; }
            .page { page-break-after: always; display: flex; justify-content: center; align-items: center; min-height: 100vh; }
            .page:last-child { page-break-after: auto; }
            img { max-width: 100%; max-height: 100vh; display: block; }
          </style>
        </head>
        <body>${imgs.join('')}</body>
      </html>`);
    win.document.close();
    setTimeout(() => win.print(), 350);
  });
}

// ================= GLYPH LAB (CUSTOM LETTER EDITOR) =================
function initGlyphLab() {
  const modal = document.getElementById('glyphModal');
  const picker = document.getElementById('glyphPicker');
  const drawCanvas = document.getElementById('glyphDrawCanvas');
  const dCtx = drawCanvas.getContext('2d');
  const activeLabel = document.getElementById('activeGlyphLabel');

  const CHARS = [
    ...'abcdefghijklmnopqrstuvwxyz',
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    ...'0123456789',
    '.', ',', ':', ';', '!', '?', '-'
  ];

  // Pad coordinate mapping: baseline y = 230, x-height y = 148, ascender y = 78
  const PAD_BASE_Y = 230;
  const PAD_SCALE = 82; // pixels per 1.0 normalized unit
  const PAD_ORIGIN_X = 95;

  let activeChar = 'a';
  let currentStrokes = []; // normalized [[x, y], ...]
  let drawingStroke = null;

  function redrawPad() {
    const W = drawCanvas.width;
    const H = drawCanvas.height;
    dCtx.clearRect(0, 0, W, H);

    // Subtle yellow-pad style guide lines
    dCtx.lineWidth = 1;
    // Ascender line (-1.85)
    const ascY = PAD_BASE_Y - 1.85 * PAD_SCALE;
    dCtx.strokeStyle = 'rgba(78, 114, 224, 0.45)';
    dCtx.setLineDash([4, 4]);
    dCtx.beginPath();
    dCtx.moveTo(0, ascY);
    dCtx.lineTo(W, ascY);
    dCtx.stroke();

    // x-height line (-1.0)
    const xhY = PAD_BASE_Y - 1.0 * PAD_SCALE;
    dCtx.strokeStyle = 'rgba(42, 152, 82, 0.55)';
    dCtx.beginPath();
    dCtx.moveTo(0, xhY);
    dCtx.lineTo(W, xhY);
    dCtx.stroke();

    // Baseline (0.0)
    dCtx.setLineDash([]);
    dCtx.strokeStyle = 'rgba(205, 68, 68, 0.72)';
    dCtx.lineWidth = 1.4;
    dCtx.beginPath();
    dCtx.moveTo(0, PAD_BASE_Y);
    dCtx.lineTo(W, PAD_BASE_Y);
    dCtx.stroke();

    // Faint ghost of built-in default letter
    const builtIn = BASE_GLYPHS[activeChar]?.[0];
    if (builtIn) {
      dCtx.strokeStyle = 'rgba(30, 30, 35, 0.14)';
      dCtx.lineWidth = 3;
      dCtx.lineCap = 'round';
      dCtx.lineJoin = 'round';
      for (const stroke of builtIn.strokes) {
        if (stroke.length < 2) continue;
        dCtx.beginPath();
        dCtx.moveTo(PAD_ORIGIN_X + stroke[0][0] * PAD_SCALE, PAD_BASE_Y + stroke[0][1] * PAD_SCALE);
        for (let i = 1; i < stroke.length; i++) {
          dCtx.lineTo(PAD_ORIGIN_X + stroke[i][0] * PAD_SCALE, PAD_BASE_Y + stroke[i][1] * PAD_SCALE);
        }
        dCtx.stroke();
      }
    }

    // Active strokes
    dCtx.strokeStyle = '#1b1c20';
    dCtx.lineWidth = 3.2;
    dCtx.lineCap = 'round';
    dCtx.lineJoin = 'round';
    const all = drawingStroke ? [...currentStrokes, drawingStroke] : currentStrokes;
    for (const stroke of all) {
      if (stroke.length === 1) {
        dCtx.fillStyle = '#1b1c20';
        dCtx.beginPath();
        dCtx.arc(
          PAD_ORIGIN_X + stroke[0][0] * PAD_SCALE,
          PAD_BASE_Y + stroke[0][1] * PAD_SCALE,
          2.2,
          0,
          Math.PI * 2
        );
        dCtx.fill();
        continue;
      }
      dCtx.beginPath();
      dCtx.moveTo(PAD_ORIGIN_X + stroke[0][0] * PAD_SCALE, PAD_BASE_Y + stroke[0][1] * PAD_SCALE);
      for (let i = 1; i < stroke.length; i++) {
        dCtx.lineTo(PAD_ORIGIN_X + stroke[i][0] * PAD_SCALE, PAD_BASE_Y + stroke[i][1] * PAD_SCALE);
      }
      dCtx.stroke();
    }
  }

  function loadCharIntoPad(ch) {
    activeChar = ch;
    activeLabel.textContent = ch;
    const existing = customGlyphs[ch]?.[0] || BASE_GLYPHS[ch]?.[0];
    currentStrokes = existing ? existing.strokes.map((s) => s.map(([x, y]) => [x, y])) : [];
    picker.querySelectorAll('.glyph-key').forEach((k) => {
      k.classList.toggle('active', k.dataset.char === ch);
      k.classList.toggle('customized', !!customGlyphs[k.dataset.char]);
    });
    redrawPad();
  }

  function buildPicker() {
    picker.innerHTML = '';
    for (const ch of CHARS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'glyph-key';
      btn.dataset.char = ch;
      btn.textContent = ch;
      if (customGlyphs[ch]) btn.classList.add('customized');
      btn.addEventListener('click', () => loadCharIntoPad(ch));
      picker.appendChild(btn);
    }
  }

  function getPadPoint(evt) {
    const rect = drawCanvas.getBoundingClientRect();
    const x = ((evt.clientX - rect.left) / rect.width) * drawCanvas.width;
    const y = ((evt.clientY - rect.top) / rect.height) * drawCanvas.height;
    return [(x - PAD_ORIGIN_X) / PAD_SCALE, (y - PAD_BASE_Y) / PAD_SCALE];
  }

  drawCanvas.addEventListener('pointerdown', (e) => {
    drawCanvas.setPointerCapture(e.pointerId);
    drawingStroke = [getPadPoint(e)];
    redrawPad();
  });

  drawCanvas.addEventListener('pointermove', (e) => {
    if (!drawingStroke) return;
    const pt = getPadPoint(e);
    const last = drawingStroke[drawingStroke.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.04) {
      drawingStroke.push(pt);
      redrawPad();
    }
  });

  const finishStroke = () => {
    if (!drawingStroke) return;
    if (drawingStroke.length === 1) {
      // Tiny dot stroke
      drawingStroke.push([drawingStroke[0][0] + 0.03, drawingStroke[0][1] + 0.03]);
    }
    currentStrokes.push(drawingStroke);
    drawingStroke = null;
    redrawPad();
  };

  drawCanvas.addEventListener('pointerup', finishStroke);
  drawCanvas.addEventListener('pointercancel', finishStroke);

  document.getElementById('btnOpenGlyphLab').addEventListener('click', () => {
    buildPicker();
    loadCharIntoPad(activeChar);
    modal.classList.remove('hidden');
  });

  const closeModal = () => modal.classList.add('hidden');
  document.getElementById('btnCloseGlyphModal').addEventListener('click', closeModal);
  document.getElementById('btnGlyphDone').addEventListener('click', closeModal);

  document.getElementById('btnGlyphUndo').addEventListener('click', () => {
    currentStrokes.pop();
    redrawPad();
  });

  document.getElementById('btnGlyphClear').addEventListener('click', () => {
    currentStrokes = [];
    redrawPad();
  });

  document.getElementById('btnGlyphSave').addEventListener('click', () => {
    if (currentStrokes.length === 0) {
      showToast('Draw at least one stroke before saving');
      return;
    }
    // Auto-normalize horizontal left offset & compute advance width
    let minX = Infinity;
    let maxX = -Infinity;
    for (const st of currentStrokes) {
      for (const [x] of st) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    const shiftX = minX - 0.08;
    const normalized = currentStrokes.map((st) =>
      st.map(([x, y]) => [Number((x - shiftX).toFixed(3)), Number(y.toFixed(3))])
    );
    const width = Math.max(0.28, Number((maxX - minX + 0.20).toFixed(3)));

    customGlyphs[activeChar] = [{ w: width, strokes: normalized }];
    customGlyphVersion++;
    saveCustomGlyphs(customGlyphs);
    updateCustomBadge();
    loadCharIntoPad(activeChar);
    renderNow();
    showToast(`Saved custom letter "${activeChar}"`);
  });

  document.getElementById('btnGlyphResetOne').addEventListener('click', () => {
    delete customGlyphs[activeChar];
    customGlyphVersion++;
    saveCustomGlyphs(customGlyphs);
    updateCustomBadge();
    loadCharIntoPad(activeChar);
    renderNow();
    showToast(`Reset "${activeChar}" to Daniel's default`);
  });

  document.getElementById('btnGlyphResetAll').addEventListener('click', () => {
    customGlyphs = {};
    customGlyphVersion++;
    saveCustomGlyphs(customGlyphs);
    updateCustomBadge();
    loadCharIntoPad(activeChar);
    renderNow();
    showToast('Reset all letters to defaults');
  });
}

// ================= BOOT =================
initRenderWorker();
initControls();
initGlyphLab();
document.querySelectorAll('input[type="range"]').forEach((el) => {
  el.addEventListener('input', updateRangeFills);
});
updateRangeFills();
renderNow();
