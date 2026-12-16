/**
 * ScriptCraft — Studio UI Controller, Live Canvas Preview, Export & Glyph Lab
 */

import { BASE_GLYPHS, loadCustomGlyphs, saveCustomGlyphs } from './glyphs.js';
import { PAPER_PRESETS } from './paper.js';
import { LIGHTING_PRESETS } from './lighting.js';
import { INK_PRESETS, renderHandwritingPage, STYLE_PRESETS } from './engine.js';
import { initAppwriteSession } from './db/appwrite-client.js';
import { HandProfileRepo } from './db/repositories.js';
import { initDocsDrawer } from './db/docs-ui.js';
import { initImportWizard } from './import/import-ui.js';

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
  pageFormat: 'portrait-letter',
  showMarginLine: false,
  topTearEdge: false,
  topMarginRatio: 0.165,
  paperTextureStrength: 1.0,
  bleedThrough: 0.12,

  inkType: 'black-ballpoint',
  fontSize: 17.5,
  penThickness: 1.0,
  inkDarkness: 1.0,

  lineSpacing: 45,
  letterSpacing: 0.94,
  wordSpacing: 1.24,
  leftMarginPx: 44,
  rightMarginPx: 42,

  handProfile: 'daniel',
  cursiveJoin: 0,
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
  naturalQuirks: true,

  lighting: { ...LIGHTING_PRESETS['natural-desk'] }
};

let lastDeskLighting = { ...LIGHTING_PRESETS['natural-desk'] };

let customGlyphs = loadCustomGlyphs();
let customGlyphVersion = 1;
const dynamicProfiles = {}; // { [profileId]: { [char]: [{ w, strokes, ... }] } }
let importedProfileRecords = [];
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
  toggleFlatScan: document.getElementById('toggleFlatScan'),
  toggleMarginLine: document.getElementById('toggleMarginLine'),
  toggleTopTearEdge: document.getElementById('toggleTopTearEdge'),
  sliderHeaderRatio: document.getElementById('sliderHeaderRatio'),
  valHeaderRatio: document.getElementById('valHeaderRatio'),
  sliderPaperGrain: document.getElementById('sliderPaperGrain'),
  valPaperGrain: document.getElementById('valPaperGrain'),
  sliderPaperCrease: document.getElementById('sliderPaperCrease'),
  valPaperCrease: document.getElementById('valPaperCrease'),
  sliderBleedThrough: document.getElementById('sliderBleedThrough'),
  valBleedThrough: document.getElementById('valBleedThrough'),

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
  sliderContrast: document.getElementById('sliderContrast'),
  valContrast: document.getElementById('valContrast'),
  sliderSaturation: document.getElementById('sliderSaturation'),
  valSaturation: document.getElementById('valSaturation'),
  sliderVignette: document.getElementById('sliderVignette'),
  valVignette: document.getElementById('valVignette'),
  sliderCameraGrain: document.getElementById('sliderCameraGrain'),
  valCameraGrain: document.getElementById('valCameraGrain'),
  sliderPenEmboss: document.getElementById('sliderPenEmboss'),
  valPenEmboss: document.getElementById('valPenEmboss'),
  sliderInkSheen: document.getElementById('sliderInkSheen'),
  valInkSheen: document.getElementById('valInkSheen'),
  sliderLensSoftness: document.getElementById('sliderLensSoftness'),
  valLensSoftness: document.getElementById('valLensSoftness'),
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
  importedProfilesGroup: document.getElementById('importedProfilesGroup'),
  importedProfileGrid: document.getElementById('importedProfileGrid'),
  sliderCursiveJoin: document.getElementById('sliderCursiveJoin'),
  valCursiveJoin: document.getElementById('valCursiveJoin'),
  sliderFloatingWords: document.getElementById('sliderFloatingWords'),
  valFloatingWords: document.getElementById('valFloatingWords'),
  sliderIrregularity: document.getElementById('sliderIrregularity'),
  valIrregularity: document.getElementById('valIrregularity'),
  sliderSpacingChaos: document.getElementById('sliderSpacingChaos'),
  valSpacingChaos: document.getElementById('valSpacingChaos'),
  sliderPenMistakes: document.getElementById('sliderPenMistakes'),
  valPenMistakes: document.getElementById('valPenMistakes'),
  sliderWordTiltJitter: document.getElementById('sliderWordTiltJitter'),
  valWordTiltJitter: document.getElementById('valWordTiltJitter'),
  sliderPressureVariance: document.getElementById('sliderPressureVariance'),
  valPressureVariance: document.getElementById('valPressureVariance'),
  sliderInkSmudge: document.getElementById('sliderInkSmudge'),
  valInkSmudge: document.getElementById('valInkSmudge'),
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
    topTearEdge: state.topTearEdge,
    topMarginRatio: state.topMarginRatio,
    paperTextureStrength: state.paperTextureStrength,
    bleedThrough: state.bleedThrough,
    inkType: state.inkType,
    fontSize: state.fontSize,
    penThickness: state.penThickness,
    inkDarkness: state.inkDarkness,
    lineSpacing: state.lineSpacing,
    letterSpacing: state.letterSpacing,
    wordSpacing: state.wordSpacing,
    leftMarginPx: state.leftMarginPx,
    rightMarginPx: state.rightMarginPx,
    handProfile: state.handProfile,
    cursiveJoin: state.cursiveJoin,
    slantDeg: state.slantDeg,
    messiness: state.messiness,
    irregularity: state.irregularity,
    floatingWords: state.floatingWords,
    spacingChaos: state.spacingChaos,
    baselineJitter: state.baselineJitter,
    lineStartWobble: state.lineStartWobble,
    sizeVariance: state.sizeVariance,
    penMistakes: state.penMistakes,
    wordTiltJitter: state.wordTiltJitter,
    pressureVariance: state.pressureVariance,
    inkSmudge: state.inkSmudge,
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
      dynamicProfiles,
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
    customGlyphVersion,
    dynamicProfiles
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

  const isFlatScan =
    !l.photoFrame &&
    Math.abs(l.tiltDeg || 0) < 0.05 &&
    (l.shadowDepth || 0) <= 0.01 &&
    (l.paperRipple || 0) <= 0.01 &&
    (l.castShadow || 0) <= 0.01 &&
    (l.vignette || 0) <= 0.01;
  if (els.toggleFlatScan) {
    els.toggleFlatScan.checked = isFlatScan;
  }
  if (els.canvasHolder) {
    els.canvasHolder.classList.toggle('flat-scan-mode', !l.photoFrame);
  }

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

  const cVal = Math.round((l.contrast || 0) * 100);
  els.sliderContrast.value = cVal;
  els.valContrast.textContent = `${cVal >= 0 ? '+' : ''}${cVal}`;

  const sVal = Math.round((l.saturation || 0) * 100);
  els.sliderSaturation.value = sVal;
  els.valSaturation.textContent = `${sVal >= 0 ? '+' : ''}${sVal}`;

  els.sliderVignette.value = Math.round(l.vignette * 100);
  els.valVignette.textContent = `${Math.round(l.vignette * 100)}%`;

  els.sliderCameraGrain.value = Math.round(l.cameraGrain * 100);
  els.valCameraGrain.textContent = `${Math.round(l.cameraGrain * 100)}%`;

  if (els.sliderPenEmboss) {
    const emb = Math.round((l.penEmboss ?? 0.48) * 100);
    els.sliderPenEmboss.value = emb;
    els.valPenEmboss.textContent = `${emb}%`;
  }
  if (els.sliderInkSheen) {
    const sh = Math.round((l.inkSheen ?? 0.42) * 100);
    els.sliderInkSheen.value = sh;
    els.valInkSheen.textContent = `${sh}%`;
  }
  if (els.sliderLensSoftness) {
    const ls = Math.round((l.lensSoftness ?? 0.28) * 100);
    els.sliderLensSoftness.value = ls;
    els.valLensSoftness.textContent = `${ls}%`;
  }
  if (els.sliderPaperCrease) {
    const cr = Math.round((l.paperCrease ?? 0.14) * 100);
    els.sliderPaperCrease.value = cr;
    els.valPaperCrease.textContent = `${cr}%`;
  }

  els.sliderTilt.value = l.tiltDeg;
  els.valTilt.textContent = `${Number(l.tiltDeg).toFixed(1)}°`;
  updateRangeFills();
}

function syncNaturalnessUI() {
  els.sliderFontSize.value = state.fontSize;
  els.valFontSize.textContent = `${state.fontSize.toFixed(1)}px`;

  els.sliderPenThickness.value = state.penThickness;
  els.valPenThickness.textContent = `${state.penThickness.toFixed(2)}×`;

  els.sliderInkDarkness.value = Math.round(state.inkDarkness * 100);
  els.valInkDarkness.textContent = `${Math.round(state.inkDarkness * 100)}%`;

  document.querySelectorAll('#inkPresetGrid .ink-chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.ink === state.inkType);
  });

  els.sliderLineSpacing.value = state.lineSpacing;
  els.valLineSpacing.textContent = `${state.lineSpacing}px`;

  els.sliderLeftMargin.value = state.leftMarginPx;
  els.valLeftMargin.textContent = `${state.leftMarginPx}px`;

  els.sliderRightMargin.value = state.rightMarginPx;
  els.valRightMargin.textContent = `${state.rightMarginPx}px`;

  els.sliderFloatingWords.value = Math.round(state.floatingWords * 100);
  els.valFloatingWords.textContent = `${Math.round(state.floatingWords * 100)}%`;

  if (els.sliderCursiveJoin) {
    const cj = Math.round((state.cursiveJoin || 0) * 100);
    els.sliderCursiveJoin.value = cj;
    els.valCursiveJoin.textContent = `${cj}%`;
  }
  if (els.sliderBleedThrough) {
    const bt = Math.round((state.bleedThrough || 0) * 100);
    els.sliderBleedThrough.value = bt;
    els.valBleedThrough.textContent = `${bt}%`;
  }
  if (els.toggleTopTearEdge) {
    els.toggleTopTearEdge.checked = !!state.topTearEdge;
  }

  els.sliderIrregularity.value = Math.round(state.irregularity * 100);
  els.valIrregularity.textContent = `${Math.round(state.irregularity * 100)}%`;

  els.sliderSpacingChaos.value = Math.round(state.spacingChaos * 100);
  els.valSpacingChaos.textContent = `${Math.round(state.spacingChaos * 100)}%`;

  els.sliderPenMistakes.value = Math.round(state.penMistakes * 100);
  els.valPenMistakes.textContent = `${Math.round(state.penMistakes * 100)}%`;

  els.sliderWordTiltJitter.value = Math.round(state.wordTiltJitter * 100);
  els.valWordTiltJitter.textContent = `${Math.round(state.wordTiltJitter * 100)}%`;

  els.sliderPressureVariance.value = Math.round(state.pressureVariance * 100);
  els.valPressureVariance.textContent = `${Math.round(state.pressureVariance * 100)}%`;

  els.sliderInkSmudge.value = Math.round(state.inkSmudge * 100);
  els.valInkSmudge.textContent = `${Math.round(state.inkSmudge * 100)}%`;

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
  els.pageFormatSelect.value = state.pageFormat;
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

      // Snap line spacing to Engineering Grid pitch so baselines sit cleanly on grid rows
      if (preset.grid && preset.defaultLineSpacingPx) {
        state.lineSpacing = preset.defaultLineSpacingPx;
        els.sliderLineSpacing.value = state.lineSpacing;
        els.valLineSpacing.textContent = `${state.lineSpacing}px`;
      }
      updateRangeFills();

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

  els.toggleFlatScan.addEventListener('change', () => {
    const enableFlat = els.toggleFlatScan.checked;
    if (enableFlat) {
      if (state.lighting.photoFrame) {
        lastDeskLighting = { ...state.lighting };
      }
      state.lighting = { ...LIGHTING_PRESETS['flat-scan'] };
    } else {
      state.lighting = { ...lastDeskLighting, photoFrame: true };
    }
    const targetId = state.lighting.id || (enableFlat ? 'flat-scan' : 'natural-desk');
    document.querySelectorAll('#lightingPresetGrid .chip').forEach((c) => {
      c.classList.toggle('active', c.dataset.lighting === targetId);
    });
    syncLightingUI();
    scheduleRender(true);
  });

  els.toggleMarginLine.addEventListener('change', () => {
    state.showMarginLine = els.toggleMarginLine.checked;
    scheduleRender(true);
  });

  els.toggleTopTearEdge?.addEventListener('change', () => {
    state.topTearEdge = els.toggleTopTearEdge.checked;
    scheduleRender(true);
  });

  els.sliderPaperCrease?.addEventListener('input', () => {
    state.lighting.paperCrease = parseFloat(els.sliderPaperCrease.value) / 100;
    els.valPaperCrease.textContent = `${els.sliderPaperCrease.value}%`;
    scheduleRender();
  });

  els.sliderBleedThrough?.addEventListener('input', () => {
    state.bleedThrough = parseFloat(els.sliderBleedThrough.value) / 100;
    els.valBleedThrough.textContent = `${els.sliderBleedThrough.value}%`;
    scheduleRender();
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
    if (els.canvasHolder) {
      els.canvasHolder.classList.toggle('flat-scan-mode', !state.lighting.photoFrame);
    }
    if (els.toggleFlatScan && state.lighting.photoFrame) {
      els.toggleFlatScan.checked = false;
    }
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
  bindLightSlider(els.sliderContrast, els.valContrast, 'contrast', 0.01, (v) => `${v >= 0 ? '+' : ''}${Math.round(v)}`);
  bindLightSlider(els.sliderSaturation, els.valSaturation, 'saturation', 0.01, (v) => `${v >= 0 ? '+' : ''}${Math.round(v)}`);
  bindLightSlider(els.sliderVignette, els.valVignette, 'vignette', 0.01);
  bindLightSlider(els.sliderCameraGrain, els.valCameraGrain, 'cameraGrain', 0.01);
  if (els.sliderPenEmboss) bindLightSlider(els.sliderPenEmboss, els.valPenEmboss, 'penEmboss', 0.01);
  if (els.sliderInkSheen) bindLightSlider(els.sliderInkSheen, els.valInkSheen, 'inkSheen', 0.01);
  if (els.sliderLensSoftness) bindLightSlider(els.sliderLensSoftness, els.valLensSoftness, 'lensSoftness', 0.01);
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
      state.handProfile = preset.handProfile || 'daniel';
      state.cursiveJoin = preset.cursiveJoin ?? 0;
      if (preset.fontSize !== undefined) state.fontSize = preset.fontSize;
      if (preset.penThickness !== undefined) state.penThickness = preset.penThickness;
      if (preset.inkDarkness !== undefined) state.inkDarkness = preset.inkDarkness;
      if (preset.inkType !== undefined) state.inkType = preset.inkType;
      state.slantDeg = preset.slantDeg;
      state.messiness = preset.messiness;
      state.irregularity = preset.irregularity;
      state.floatingWords = preset.floatingWords;
      state.spacingChaos = preset.spacingChaos;
      state.baselineJitter = preset.baselineJitter;
      state.lineStartWobble = preset.lineStartWobble;
      state.sizeVariance = preset.sizeVariance;
      state.penMistakes = preset.penMistakes;
      if (preset.wordTiltJitter !== undefined) state.wordTiltJitter = preset.wordTiltJitter;
      if (preset.pressureVariance !== undefined) state.pressureVariance = preset.pressureVariance;
      if (preset.inkSmudge !== undefined) state.inkSmudge = preset.inkSmudge;
      if (preset.naturalQuirks !== undefined) {
        state.naturalQuirks = preset.naturalQuirks;
        els.toggleNaturalQuirks.checked = state.naturalQuirks;
      }
      state.letterSpacing = preset.letterSpacing;
      state.wordSpacing = preset.wordSpacing;
      renderImportedProfilesBar();
      syncNaturalnessUI();
      scheduleRender(true);
    });
  });

  els.sliderFloatingWords.addEventListener('input', () => {
    state.floatingWords = parseFloat(els.sliderFloatingWords.value) / 100;
    els.valFloatingWords.textContent = `${els.sliderFloatingWords.value}%`;
    scheduleRender();
  });

  els.sliderCursiveJoin?.addEventListener('input', () => {
    state.cursiveJoin = parseFloat(els.sliderCursiveJoin.value) / 100;
    els.valCursiveJoin.textContent = `${els.sliderCursiveJoin.value}%`;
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

  els.sliderWordTiltJitter.addEventListener('input', () => {
    state.wordTiltJitter = parseFloat(els.sliderWordTiltJitter.value) / 100;
    els.valWordTiltJitter.textContent = `${els.sliderWordTiltJitter.value}%`;
    scheduleRender();
  });

  els.sliderPressureVariance.addEventListener('input', () => {
    state.pressureVariance = parseFloat(els.sliderPressureVariance.value) / 100;
    els.valPressureVariance.textContent = `${els.sliderPressureVariance.value}%`;
    scheduleRender();
  });

  els.sliderInkSmudge.addEventListener('input', () => {
    state.inkSmudge = parseFloat(els.sliderInkSmudge.value) / 100;
    els.valInkSmudge.textContent = `${els.sliderInkSmudge.value}%`;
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
          dynamicProfiles,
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
      renderHandwritingPage(off, state.text, state, pageIdx, customGlyphs, scale, customGlyphVersion, dynamicProfiles);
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

// ================= DYNAMIC IMPORTED PROFILES (TablesDB) =================
function applyImportedProfile(profile, glyphMap) {
  if (!profile) return;
  if (glyphMap) {
    dynamicProfiles[profile.$id] = glyphMap;
  }
  state.handProfile = profile.$id;
  const dna = profile.styleDna || {};
  if (dna.slantDeg !== undefined) state.slantDeg = dna.slantDeg;
  if (dna.cursiveJoin !== undefined) state.cursiveJoin = dna.cursiveJoin;
  if (dna.letterSpacing !== undefined) state.letterSpacing = dna.letterSpacing;
  if (dna.wordSpacing !== undefined) state.wordSpacing = dna.wordSpacing;
  if (dna.pressureVariance !== undefined) state.pressureVariance = dna.pressureVariance;
  if (dna.messiness !== undefined) state.messiness = dna.messiness;
  if (dna.irregularity !== undefined) state.irregularity = dna.irregularity;
  if (dna.floatingWords !== undefined) state.floatingWords = dna.floatingWords;
  if (dna.baselineJitter !== undefined) state.baselineJitter = dna.baselineJitter;
  if (dna.sizeVariance !== undefined) state.sizeVariance = dna.sizeVariance;
  if (dna.inkType && INK_PRESETS[dna.inkType]) state.inkType = dna.inkType;

  customGlyphVersion++;
  document.querySelectorAll('#stylePresetGrid .chip').forEach((c) => c.classList.remove('active'));
  renderImportedProfilesBar();
  syncNaturalnessUI();
  renderNow();
}

function renderImportedProfilesBar() {
  if (!els.importedProfilesGroup || !els.importedProfileGrid) return;
  if (!importedProfileRecords.length) {
    els.importedProfilesGroup.classList.add('hidden');
    return;
  }
  els.importedProfilesGroup.classList.remove('hidden');
  els.importedProfileGrid.innerHTML = '';

  for (const prof of importedProfileRecords) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    if (state.handProfile === prof.$id) btn.classList.add('active');
    btn.textContent = prof.name || 'Imported Hand';
    btn.title = `${prof.glyphCount || 0} glyphs (${prof.sourceType || 'custom'})`;
    btn.addEventListener('click', async () => {
      if (!dynamicProfiles[prof.$id]) {
        dynamicProfiles[prof.$id] = await HandProfileRepo.loadProfileGlyphMap(prof.$id);
      }
      applyImportedProfile(prof, dynamicProfiles[prof.$id]);
      showToast(`Activated hand profile "${prof.name}"`);
    });
    els.importedProfileGrid.appendChild(btn);
  }
}

async function refreshImportedProfiles() {
  try {
    importedProfileRecords = await HandProfileRepo.listProfiles();
    renderImportedProfilesBar();
  } catch {
    // offline safe
  }
}

// ================= GLYPH LAB (MULTI-VARIANT + STYLUS PRESSURE) =================
function initGlyphLab() {
  const modal = document.getElementById('glyphModal');
  const picker = document.getElementById('glyphPicker');
  const drawCanvas = document.getElementById('glyphDrawCanvas');
  const dCtx = drawCanvas.getContext('2d');
  const activeLabel = document.getElementById('activeGlyphLabel');
  const variantPillsEl = document.getElementById('glyphVariantPills');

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
  let activeVariantIdx = 0;
  let currentStrokes = []; // normalized [[x, y, pressure], ...]
  let drawingStroke = null;

  function getActiveVariantsForChar(ch) {
    if (customGlyphs[ch] && customGlyphs[ch].length > 0) return customGlyphs[ch];
    const dyn = dynamicProfiles[state.handProfile]?.[ch];
    if (dyn && dyn.length > 0) return dyn;
    return BASE_GLYPHS[ch] || [];
  }

  function renderVariantPills() {
    if (!variantPillsEl) return;
    const list = getActiveVariantsForChar(activeChar);
    const total = Math.max(1, list.length);
    if (activeVariantIdx >= total) activeVariantIdx = total - 1;

    variantPillsEl.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'variant-pill' + (i === activeVariantIdx ? ' active' : '');
      b.textContent = `v${i + 1}`;
      b.addEventListener('click', () => {
        activeVariantIdx = i;
        loadCharIntoPad(activeChar, i);
      });
      variantPillsEl.appendChild(b);
    }
  }

  function redrawPad() {
    const W = drawCanvas.width;
    const H = drawCanvas.height;
    dCtx.clearRect(0, 0, W, H);

    // Subtle yellow-pad style guide lines
    dCtx.lineWidth = 1;
    const ascY = PAD_BASE_Y - 1.85 * PAD_SCALE;
    dCtx.strokeStyle = 'rgba(78, 114, 224, 0.45)';
    dCtx.setLineDash([4, 4]);
    dCtx.beginPath();
    dCtx.moveTo(0, ascY);
    dCtx.lineTo(W, ascY);
    dCtx.stroke();

    const xhY = PAD_BASE_Y - 1.0 * PAD_SCALE;
    dCtx.strokeStyle = 'rgba(42, 152, 82, 0.55)';
    dCtx.beginPath();
    dCtx.moveTo(0, xhY);
    dCtx.lineTo(W, xhY);
    dCtx.stroke();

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

    // Active strokes with live stylus/captured pressure width preview
    dCtx.strokeStyle = '#1b1c20';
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
      for (let i = 1; i < stroke.length; i++) {
        const p0 = stroke[i - 1];
        const p1 = stroke[i];
        const press = p1.length >= 3 ? p1[2] : 1.0;
        dCtx.lineWidth = Math.max(1.5, Math.min(6.0, 3.1 * press));
        dCtx.beginPath();
        dCtx.moveTo(PAD_ORIGIN_X + p0[0] * PAD_SCALE, PAD_BASE_Y + p0[1] * PAD_SCALE);
        dCtx.lineTo(PAD_ORIGIN_X + p1[0] * PAD_SCALE, PAD_BASE_Y + p1[1] * PAD_SCALE);
        dCtx.stroke();
      }
    }
  }

  function loadCharIntoPad(ch, vIdx = 0) {
    activeChar = ch;
    activeVariantIdx = vIdx;
    activeLabel.textContent = ch;
    const list = getActiveVariantsForChar(ch);
    const existing = list[vIdx] || list[0];
    currentStrokes = existing
      ? existing.strokes.map((s) => s.map((pt) => (pt.length >= 3 ? [pt[0], pt[1], pt[2]] : [pt[0], pt[1], 1.0])))
      : [];
    picker.querySelectorAll('.glyph-key').forEach((k) => {
      k.classList.toggle('active', k.dataset.char === ch);
      k.classList.toggle('customized', !!customGlyphs[k.dataset.char]);
    });
    renderVariantPills();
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
      btn.addEventListener('click', () => loadCharIntoPad(ch, 0));
      picker.appendChild(btn);
    }
  }

  function getPadPoint(evt) {
    const rect = drawCanvas.getBoundingClientRect();
    const x = ((evt.clientX - rect.left) / rect.width) * drawCanvas.width;
    const y = ((evt.clientY - rect.top) / rect.height) * drawCanvas.height;
    // Capture real stylus/pen pressure when available (mouse defaults to 0.5 -> normalized 1.0)
    const rawP = evt.pointerType === 'pen' && evt.pressure > 0 ? evt.pressure * 1.9 : 1.0;
    const pressure = Math.max(0.45, Math.min(1.65, rawP));
    return [(x - PAD_ORIGIN_X) / PAD_SCALE, (y - PAD_BASE_Y) / PAD_SCALE, Number(pressure.toFixed(2))];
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
      drawingStroke.push([drawingStroke[0][0] + 0.03, drawingStroke[0][1] + 0.03, drawingStroke[0][2] || 1.0]);
    }
    currentStrokes.push(drawingStroke);
    drawingStroke = null;
    redrawPad();
  };

  drawCanvas.addEventListener('pointerup', finishStroke);
  drawCanvas.addEventListener('pointercancel', finishStroke);

  document.getElementById('btnOpenGlyphLab').addEventListener('click', () => {
    buildPicker();
    loadCharIntoPad(activeChar, 0);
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

  document.getElementById('btnGlyphAddVariant')?.addEventListener('click', () => {
    const existingList = customGlyphs[activeChar] || getActiveVariantsForChar(activeChar);
    if (existingList.length >= 6) {
      showToast('Max 6 variants per character');
      return;
    }
    activeVariantIdx = existingList.length;
    currentStrokes = [];
    // Show provisional pill for the new variant
    if (variantPillsEl) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'variant-pill active';
      b.textContent = `v${activeVariantIdx + 1}`;
      variantPillsEl.querySelectorAll('.variant-pill').forEach((p) => p.classList.remove('active'));
      variantPillsEl.appendChild(b);
    }
    redrawPad();
    showToast(`Draw Variant ${activeVariantIdx + 1} for "${activeChar}" and click Save`);
  });

  document.getElementById('btnGlyphSave').addEventListener('click', async () => {
    if (currentStrokes.length === 0) {
      showToast('Draw at least one stroke before saving');
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    for (const st of currentStrokes) {
      for (const pt of st) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
      }
    }
    const shiftX = minX - 0.08;
    const normalized = currentStrokes.map((st) =>
      st.map((pt) => [
        Number((pt[0] - shiftX).toFixed(3)),
        Number(pt[1].toFixed(3)),
        Number((pt[2] ?? 1.0).toFixed(2))
      ])
    );
    const width = Math.max(0.28, Number((maxX - minX + 0.20).toFixed(3)));
    const newGlyph = { w: width, strokes: normalized, origin: 'drawn', confidence: 1.0 };

    // If editing an imported TablesDB profile, sync directly to TablesDB + dynamicProfiles!
    if (dynamicProfiles[state.handProfile]) {
      const list = dynamicProfiles[state.handProfile][activeChar]
        ? [...dynamicProfiles[state.handProfile][activeChar]]
        : [];
      list[activeVariantIdx] = newGlyph;
      dynamicProfiles[state.handProfile][activeChar] = list;
      await HandProfileRepo.upsertGlyphVariant(state.handProfile, activeChar, activeVariantIdx, newGlyph);
    } else {
      const baseList = customGlyphs[activeChar] ? [...customGlyphs[activeChar]] : [];
      baseList[activeVariantIdx] = newGlyph;
      customGlyphs[activeChar] = baseList;
      saveCustomGlyphs(customGlyphs);
    }

    customGlyphVersion++;
    updateCustomBadge();
    loadCharIntoPad(activeChar, activeVariantIdx);
    renderNow();
    showToast(`Saved "${activeChar}" (Variant ${activeVariantIdx + 1})`);
  });

  document.getElementById('btnGlyphResetOne').addEventListener('click', () => {
    delete customGlyphs[activeChar];
    customGlyphVersion++;
    saveCustomGlyphs(customGlyphs);
    updateCustomBadge();
    loadCharIntoPad(activeChar, 0);
    renderNow();
    showToast(`Reset "${activeChar}" to default`);
  });

  document.getElementById('btnGlyphResetAll').addEventListener('click', () => {
    customGlyphs = {};
    customGlyphVersion++;
    saveCustomGlyphs(customGlyphs);
    updateCustomBadge();
    loadCharIntoPad(activeChar, 0);
    renderNow();
    showToast('Reset all letters to defaults');
  });
}

// ================= BOOT =================
initRenderWorker();
initControls();
initGlyphLab();

initImportWizard({
  showToast,
  onProfileImported: (profile, glyphMap) => {
    importedProfileRecords = [profile, ...importedProfileRecords.filter((p) => p.$id !== profile.$id)];
    applyImportedProfile(profile, glyphMap);
  }
});

initDocsDrawer({
  showToast,
  getCurrentDocPayload: () => ({
    content: state.text,
    profileId: state.handProfile,
    seed: state.seed,
    settings: snapshotConfig()
  }),
  onLoadDocument: (doc) => {
    state.text = doc.content || '';
    els.textInput.value = state.text;
    state.seed = doc.seed || 2026;
    if (doc.settings && typeof doc.settings === 'object') {
      Object.assign(state, doc.settings);
      if (doc.settings.lighting) state.lighting = { ...state.lighting, ...doc.settings.lighting };
    }
    if (doc.profileId) state.handProfile = doc.profileId;
    state.currentPage = 0;
    updateStats();
    syncLightingUI();
    syncNaturalnessUI();
    renderImportedProfilesBar();
    renderNow();
  }
});

// Initialize Appwrite TablesDB session + load saved imported profiles in background (non-blocking!)
initAppwriteSession().then(() => refreshImportedProfiles());

document.querySelectorAll('input[type="range"]').forEach((el) => {
  el.addEventListener('input', updateRangeFills);
});
updateRangeFills();
renderNow();
