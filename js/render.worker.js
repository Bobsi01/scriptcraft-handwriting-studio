/**
 * Dedicated Render Web Worker (OffscreenCanvas + WebGL2)
 *
 * Keeps 100% of typography layout, spline synthesis, Path2D rasterization,
 * WebGL2 lighting shaders, and 2x HD PNG/JPG export encoding completely OFF
 * the main UI thread for zero-jank 120fps responsiveness.
 */

import { HandwritingRenderer } from './engine.js';

const previewRenderer = new HandwritingRenderer();
const exportRenderer = new HandwritingRenderer();

const previewSurface = new OffscreenCanvas(1, 1);
const exportSurface = new OffscreenCanvas(1, 1);

let pendingPreview = null;
let isRendering = false;

function processPreviewQueue() {
  if (isRendering || !pendingPreview) return;
  isRendering = true;

  // Always grab the latest coalesced state and drop stale intermediate slider frames!
  const job = pendingPreview;
  pendingPreview = null;

  try {
    const meta = previewRenderer.render(
      previewSurface,
      job.text,
      job.config,
      job.pageIndex,
      job.customGlyphs,
      job.scale || 1,
      job.customGlyphVersion || 0,
      job.dynamicProfiles || null
    );

    const bitmap = previewSurface.transferToImageBitmap();
    self.postMessage(
      {
        type: 'frame',
        requestId: job.requestId,
        bitmap,
        width: previewSurface.width,
        height: previewSurface.height,
        meta
      },
      [bitmap]
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: job.requestId,
      message: err?.message || String(err)
    });
  } finally {
    isRendering = false;
    if (pendingPreview) {
      // Yield one microtask so any newly arrived message coalesces before next frame
      Promise.resolve().then(processPreviewQueue);
    }
  }
}

self.onmessage = async (evt) => {
  const msg = evt.data;
  if (!msg) return;

  if (msg.type === 'render') {
    pendingPreview = msg;
    processPreviewQueue();
    return;
  }

  if (msg.type === 'export') {
    try {
      const {
        requestId,
        text,
        config,
        pages,
        customGlyphs,
        customGlyphVersion,
        dynamicProfiles,
        scale,
        mimeType,
        quality
      } = msg;
      const blobs = [];
      for (const pageIdx of pages) {
        exportRenderer.render(
          exportSurface,
          text,
          config,
          pageIdx,
          customGlyphs,
          scale || 2,
          customGlyphVersion || 0,
          dynamicProfiles || null
        );
        const blob = await exportSurface.convertToBlob({
          type: mimeType || 'image/png',
          quality: quality ?? 0.94
        });
        blobs.push({ pageIdx, blob });
      }
      self.postMessage({ type: 'export-done', requestId, blobs });
    } catch (err) {
      self.postMessage({
        type: 'export-error',
        requestId: msg.requestId,
        message: err?.message || String(err)
      });
    }
  }
};
