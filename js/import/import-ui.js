/**
 * Interactive Handwriting Upload & Hybrid AI + CV Import Wizard Controller
 */

import { downloadCalibrationSheetPng } from './template-generator.js';
import {
  extractCalibrationSheet,
  extractFreeformFromTranscriptions,
  segmentFreeformPage
} from './cv-vectorizer.js';
import { synthesizeMissingGlyphs } from './style-synthesizer.js';
import { AI_PROVIDERS, analyzeHandwritingPhoto } from './ai-provider.js';
import { HandProfileRepo, ImportJobRepo } from '../db/repositories.js';

function drawMiniGlyphPreview(canvas, glyph) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Subtle baseline guide
  const baseY = H * 0.72;
  const scale = H * 0.28;
  ctx.strokeStyle = 'rgba(210, 75, 95, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, baseY);
  ctx.lineTo(W, baseY);
  ctx.stroke();

  const originX = Math.max(6, (W - (glyph.w || 0.62) * scale) * 0.5);
  ctx.strokeStyle = '#191b22';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const st of glyph.strokes || []) {
    if (st.length < 2) continue;
    for (let i = 1; i < st.length; i++) {
      const p0 = st[i - 1];
      const p1 = st[i];
      const press = p1.length >= 3 ? p1[2] : 1.0;
      ctx.lineWidth = Math.max(1.1, Math.min(3.2, 1.8 * press));
      ctx.beginPath();
      ctx.moveTo(originX + p0[0] * scale, baseY + p0[1] * scale);
      ctx.lineTo(originX + p1[0] * scale, baseY + p1[1] * scale);
      ctx.stroke();
    }
  }
}

export function initImportWizard({ showToast, onProfileImported }) {
  const modal = document.getElementById('importModal');
  if (!modal) return;

  const btnOpen = document.getElementById('btnOpenImport');
  const btnClose = document.getElementById('btnCloseImportModal');
  const modeCards = modal.querySelectorAll('.mode-card');
  const calibRow = document.getElementById('calibrationDownloadRow');
  const freeformConfig = document.getElementById('freeformAiConfig');
  const btnDownloadTemplate = document.getElementById('btnDownloadTemplate');
  const aiProviderSelect = document.getElementById('aiProviderSelect');
  const aiPrivacyBadge = document.getElementById('aiPrivacyBadge');
  const localLlmFields = document.getElementById('localLlmFields');
  const inputLocalLlmUrl = document.getElementById('inputLocalLlmUrl');
  const inputLocalLlmModel = document.getElementById('inputLocalLlmModel');
  const importTranscriptInput = document.getElementById('importTranscriptInput');

  const dropzone = document.getElementById('importDropzone');
  const fileInput = document.getElementById('importFileInput');
  const fileLabel = document.getElementById('importFileLabel');
  const btnRunImport = document.getElementById('btnRunImport');
  const progressText = document.getElementById('importProgressText');
  const summaryPill = document.getElementById('importSummaryPill');
  const styleDnaBar = document.getElementById('importStyleDnaBar');
  const previewGrid = document.getElementById('importGlyphPreviewGrid');
  const inputProfileName = document.getElementById('inputProfileName');
  const btnSaveProfile = document.getElementById('btnSaveImportedProfile');

  let importMode = 'calibration';
  let loadedImageCanvas = null;
  let loadedFileName = '';
  let stagedResult = null; // { glyphMap, completedGlyphMap, baseArchetype, styleDna, extractedChars, synthesizedChars }

  let importWorker = null;
  let workerReqId = 0;
  const workerPending = new Map();

  function ensureImportWorker() {
    if (importWorker || typeof Worker === 'undefined') return importWorker;
    try {
      importWorker = new Worker(new URL('./import.worker.js', import.meta.url), { type: 'module' });
      importWorker.onmessage = (e) => {
        const msg = e.data;
        const p = workerPending.get(msg?.requestId);
        if (!p) return;
        workerPending.delete(msg.requestId);
        if (msg.type === 'error') p.reject(new Error(msg.message));
        else p.resolve(msg.result);
      };
      importWorker.onerror = () => {
        importWorker = null;
      };
    } catch {
      importWorker = null;
    }
    return importWorker;
  }

  function runCvWorkerTask(type, rgba, width, height, extra = {}) {
    const w = ensureImportWorker();
    if (!w) {
      if (type === 'extract-calibration') return Promise.resolve(extractCalibrationSheet(rgba, width, height));
      if (type === 'segment-freeform') return Promise.resolve(segmentFreeformPage(rgba, width, height));
      return Promise.resolve(
        extractFreeformFromTranscriptions(rgba, width, height, extra.segmentedLines, extra.lineTexts)
      );
    }
    const reqId = ++workerReqId;
    const copy = new Uint8ClampedArray(rgba);
    return new Promise((resolve, reject) => {
      workerPending.set(reqId, { resolve, reject });
      w.postMessage(
        { type, requestId: reqId, buffer: copy.buffer, width, height, ...extra },
        [copy.buffer]
      );
    });
  }

  function setStatus(msg) {
    if (!msg) {
      progressText.classList.add('hidden');
      progressText.textContent = '';
    } else {
      progressText.classList.remove('hidden');
      progressText.textContent = msg;
    }
  }

  function updateProviderUI() {
    const prov = AI_PROVIDERS[aiProviderSelect.value] || AI_PROVIDERS['local-cv'];
    aiPrivacyBadge.textContent = prov.privacyBadge;
    localLlmFields.classList.toggle('hidden', prov.id !== 'local-llm');
  }

  modeCards.forEach((card) => {
    card.addEventListener('click', () => {
      modeCards.forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      importMode = card.dataset.importMode;
      calibRow.classList.toggle('hidden', importMode !== 'calibration');
      freeformConfig.classList.toggle('hidden', importMode !== 'freeform');
    });
  });

  aiProviderSelect.addEventListener('change', updateProviderUI);
  updateProviderUI();

  btnDownloadTemplate.addEventListener('click', async () => {
    await downloadCalibrationSheetPng();
    showToast('Downloaded ScriptCraft Calibration Sheet PNG');
  });

  async function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('Please select a PNG, JPG, or WEBP handwriting photo');
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      // Cap resolution to 2200px max side for fast, sharp local CV vectorization
      const maxDim = 2200;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const c = document.createElement('canvas');
      c.width = Math.max(32, Math.round(bitmap.width * scale));
      c.height = Math.max(32, Math.round(bitmap.height * scale));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0, c.width, c.height);
      bitmap.close();

      loadedImageCanvas = c;
      loadedFileName = file.name;
      fileLabel.textContent = `${file.name} (${c.width}×${c.height})`;
      btnRunImport.disabled = false;
      setStatus('');
    } catch (err) {
      showToast(`Could not load image: ${err?.message || err}`);
    }
  }

  fileInput.addEventListener('change', () => {
    if (fileInput.files?.[0]) handleFile(fileInput.files[0]);
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]);
  });

  function renderPreviewGrid() {
    if (!stagedResult) return;
    const { glyphMap, styleDna, extractedChars, synthesizedChars } = stagedResult;

    summaryPill.textContent = `${extractedChars} extracted • ${synthesizedChars} synthesized`;

    styleDnaBar.innerHTML = '';
    const tags = [
      `Slant: ${styleDna.slantDeg >= 0 ? '+' : ''}${styleDna.slantDeg ?? 1.5}°`,
      `Cursive: ${Math.round((styleDna.cursiveJoin ?? 0) * 100)}%`,
      `Spacing: ${(styleDna.letterSpacing ?? 0.96).toFixed(2)}×`,
      `Pressure Var: ${Math.round((styleDna.pressureVariance ?? 0.42) * 100)}%`
    ];
    for (const t of tags) {
      const sp = document.createElement('span');
      sp.className = 'dna-tag';
      sp.textContent = t;
      styleDnaBar.appendChild(sp);
    }
    styleDnaBar.classList.remove('hidden');

    previewGrid.innerHTML = '';
    const entries = Object.entries(glyphMap);
    if (entries.length === 0) {
      previewGrid.innerHTML =
        '<div class="empty-state">No ink glyphs could be cleanly traced. Try higher lighting contrast or check the transcript text.</div>';
      btnSaveProfile.disabled = true;
      return;
    }

    for (const [ch, variants] of entries) {
      variants.forEach((glyph, vIdx) => {
        const card = document.createElement('div');
        card.className = 'glyph-preview-card';

        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 64;
        drawMiniGlyphPreview(c, glyph);

        const meta = document.createElement('div');
        meta.className = 'glyph-preview-meta';
        meta.innerHTML = `<strong>${ch === ' ' ? '␣' : ch}</strong><span>v${vIdx + 1}</span>`;

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'glyph-preview-remove';
        rmBtn.title = 'Remove this extracted variant';
        rmBtn.textContent = '×';
        rmBtn.addEventListener('click', () => {
          glyphMap[ch].splice(vIdx, 1);
          if (glyphMap[ch].length === 0) delete glyphMap[ch];
          const synth = synthesizeMissingGlyphs(glyphMap, stagedResult.styleDna);
          stagedResult = {
            ...stagedResult,
            completedGlyphMap: synth.completedGlyphMap,
            baseArchetype: synth.baseArchetype,
            extractedChars: synth.extractedChars,
            synthesizedChars: synth.synthesizedChars
          };
          renderPreviewGrid();
        });

        card.appendChild(rmBtn);
        card.appendChild(c);
        card.appendChild(meta);
        previewGrid.appendChild(card);
      });
    }

    btnSaveProfile.disabled = false;
  }

  btnRunImport.addEventListener('click', async () => {
    if (!loadedImageCanvas) return;
    btnRunImport.disabled = true;
    btnSaveProfile.disabled = true;

    try {
      const ctx = loadedImageCanvas.getContext('2d', { willReadFrequently: true });
      const imgData = ctx.getImageData(0, 0, loadedImageCanvas.width, loadedImageCanvas.height);

      let extractedGlyphMap = {};
      let mergedStyleDna = {};
      let aiProviderUsed = 'local-cv';

      if (importMode === 'calibration') {
        setStatus('Detecting fiducial corners, stripping cyan/pink guides & tracing vector pressure ribbons locally...');
        const res = await runCvWorkerTask('extract-calibration', imgData.data, imgData.width, imgData.height);
        extractedGlyphMap = res.glyphMap;
        mergedStyleDna = res.styleDna;
      } else {
        const provider = aiProviderSelect.value;
        aiProviderUsed = provider;
        if (provider === 'local-cv' && !importTranscriptInput.value.trim()) {
          setStatus('Tip: For "Local CV Only" freeform mode, type what you wrote in the photo above, or pick an AI engine.');
          btnRunImport.disabled = false;
          return;
        }

        setStatus('Segmenting handwritten lines & removing yellow-pad ruling locally...');
        const seg = await runCvWorkerTask('segment-freeform', imgData.data, imgData.width, imgData.height);

        let aiRes = { lines: [], styleDna: {} };
        if (importTranscriptInput.value.trim() && provider === 'local-cv') {
          aiRes = await analyzeHandwritingPhoto({
            provider: 'local-cv',
            sourceCanvas: loadedImageCanvas,
            segmentedLines: seg.lines,
            manualTranscript: importTranscriptInput.value
          });
        } else {
          aiRes = await analyzeHandwritingPhoto({
            provider,
            sourceCanvas: loadedImageCanvas,
            segmentedLines: seg.lines,
            manualTranscript: importTranscriptInput.value,
            localLlmUrl: inputLocalLlmUrl.value.trim(),
            localLlmModel: inputLocalLlmModel.value.trim(),
            onProgress: (m) => setStatus(m)
          });
          // Allow user manual transcript to override OCR if they typed one
          if (importTranscriptInput.value.trim()) {
            aiRes.lines = importTranscriptInput.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          }
        }

        setStatus(`Aligning ${aiRes.lines.length} transcribed lines and tracing centerlines + pen pressure...`);
        const ext = await runCvWorkerTask('extract-freeform', imgData.data, imgData.width, imgData.height, {
          segmentedLines: seg.lines,
          lineTexts: aiRes.lines
        });
        extractedGlyphMap = ext.glyphMap;
        mergedStyleDna = { ...seg.cvStyle, ...aiRes.styleDna };
      }

      setStatus('Synthesizing missing rare characters via morphological style transfer...');
      const synth = synthesizeMissingGlyphs(extractedGlyphMap, mergedStyleDna);

      stagedResult = {
        glyphMap: extractedGlyphMap,
        completedGlyphMap: synth.completedGlyphMap,
        baseArchetype: synth.baseArchetype,
        styleDna: mergedStyleDna,
        extractedChars: synth.extractedChars,
        synthesizedChars: synth.synthesizedChars,
        aiProviderUsed
      };

      renderPreviewGrid();
      setStatus(
        `Extracted ${synth.extractedChars} real letters & synthesized ${synth.synthesizedChars} matching characters (base: ${synth.baseArchetype}). Review and save!`
      );
    } catch (err) {
      setStatus(`Import error: ${err?.message || err}`);
    } finally {
      btnRunImport.disabled = false;
    }
  });

  btnSaveProfile.addEventListener('click', async () => {
    if (!stagedResult) return;
    btnSaveProfile.disabled = true;
    const name = inputProfileName.value.trim() || `Imported Hand (${loadedFileName.slice(0, 14) || 'Custom'})`;

    try {
      setStatus('Saving hand profile & vector glyphs to Appwrite TablesDB + local cache...');
      const saveRes = await HandProfileRepo.saveImportedProfile({
        name,
        sourceType: importMode === 'calibration' ? 'calibration_cv' : `photo_${stagedResult.aiProviderUsed}`,
        baseProfile: stagedResult.baseArchetype,
        styleDna: stagedResult.styleDna,
        glyphMap: stagedResult.completedGlyphMap
      });

      await ImportJobRepo.recordJob({
        profileId: saveRes.profile.$id,
        mode: importMode,
        aiProvider: stagedResult.aiProviderUsed,
        status: 'completed',
        extractedCharCount: stagedResult.extractedChars,
        synthesizedCharCount: stagedResult.synthesizedChars,
        styleReport: stagedResult.styleDna
      });

      onProfileImported?.(saveRes.profile, stagedResult.completedGlyphMap);
      modal.classList.add('hidden');
      showToast(
        saveRes.synced
          ? `Saved "${name}" to Appwrite TablesDB (${saveRes.glyphCount} glyphs)`
          : `Saved "${name}" locally (${saveRes.glyphCount} glyphs — offline cache)`
      );
    } catch (err) {
      setStatus(`Failed to save profile: ${err?.message || err}`);
    } finally {
      btnSaveProfile.disabled = false;
    }
  });

  btnOpen?.addEventListener('click', () => {
    modal.classList.remove('hidden');
  });
  btnClose?.addEventListener('click', () => {
    modal.classList.add('hidden');
  });
}
