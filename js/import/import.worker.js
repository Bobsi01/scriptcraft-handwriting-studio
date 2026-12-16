/**
 * Dedicated Off-Thread Handwriting Import CV Web Worker
 * Keeps Sauvola binarization, Distance Transform, and Zhang-Suen skeletonization
 * completely off the main UI thread so the Studio stays responsive during photo import.
 */

import {
  extractCalibrationSheet,
  extractFreeformFromTranscriptions,
  segmentFreeformPage
} from './cv-vectorizer.js';

self.onmessage = (evt) => {
  const msg = evt.data;
  if (!msg) return;

  try {
    if (msg.type === 'extract-calibration') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      const result = extractCalibrationSheet(rgba, msg.width, msg.height);
      self.postMessage({ type: 'calibration-done', requestId: msg.requestId, result });
      return;
    }

    if (msg.type === 'segment-freeform') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      const result = segmentFreeformPage(rgba, msg.width, msg.height);
      self.postMessage({ type: 'segment-done', requestId: msg.requestId, result });
      return;
    }

    if (msg.type === 'extract-freeform') {
      const rgba = new Uint8ClampedArray(msg.buffer);
      const result = extractFreeformFromTranscriptions(
        rgba,
        msg.width,
        msg.height,
        msg.segmentedLines,
        msg.lineTexts
      );
      self.postMessage({ type: 'freeform-done', requestId: msg.requestId, result });
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err?.message || String(err)
    });
  }
};
