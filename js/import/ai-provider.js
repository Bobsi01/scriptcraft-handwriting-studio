/**
 * Pluggable Privacy-First AI Provider Layer for Handwriting Import
 *
 * Supported providers (strictly ordered from maximum local privacy -> opt-in ZDR cloud):
 *   1. 'local-cv'      — 100% Private Local CV (zero model download, zero network calls)
 *   2. 'local-browser' — 100% Private In-Browser WebGPU/WASM TrOCR (@huggingface/transformers)
 *   3. 'local-llm'     — 100% Private Localhost VLM (LM Studio :1234 / Ollama :11434)
 *   4. 'groq'          — Cloud ZDR Vision via Appwrite Function Proxy / Vite Dev Proxy (Qwen 3.8 Vision)
 *   5. 'cloudflare'    — Edge ZDR Vision via Appwrite Function Proxy (@cf/meta/llama-4-scout)
 */

import { APPWRITE_CONFIG, functions } from '../db/appwrite-client.js';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

export const AI_PROVIDERS = {
  'local-cv': {
    id: 'local-cv',
    name: 'Local CV Only (Instant • 100% Private)',
    privacyBadge: 'Zero Cloud • Offline',
    needsTranscriptForFreeform: true
  },
  'local-browser': {
    id: 'local-browser',
    name: 'In-Browser WebGPU TrOCR (100% Private)',
    privacyBadge: 'Zero Cloud • On-Device AI',
    needsTranscriptForFreeform: false
  },
  'local-llm': {
    id: 'local-llm',
    name: 'Local LM Studio / Ollama VLM (100% Private)',
    privacyBadge: 'Localhost GPU • Zero Cloud',
    needsTranscriptForFreeform: false
  },
  groq: {
    id: 'groq',
    name: 'Groq Qwen 3.8 Vision (ZDR Cloud via Appwrite)',
    privacyBadge: 'Zero Data Retention (ZDR)',
    needsTranscriptForFreeform: false
  },
  cloudflare: {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI Llama 4 (Edge ZDR)',
    privacyBadge: 'Edge ZDR • No Training',
    needsTranscriptForFreeform: false
  }
};

let cachedTrOcrPipeline = null;

/**
 * Lazily loads Hugging Face Transformers.js TrOCR-handwritten strictly in-browser
 * using WebGPU (with automatic WASM CPU fallback). Images never leave the browser.
 */
async function getLocalTrOcr(onProgress) {
  if (cachedTrOcrPipeline) return cachedTrOcrPipeline;
  onProgress?.('Loading private in-browser TrOCR handwriting model (~64 MB first run)...');
  const mod = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/+esm');
  const device = typeof navigator !== 'undefined' && 'gpu' in navigator ? 'webgpu' : 'wasm';
  try {
    cachedTrOcrPipeline = await mod.pipeline('image-to-text', 'Xenova/trocr-small-handwritten', {
      device,
      dtype: 'q8',
      progress_callback: (p) => {
        if (p && typeof p.progress === 'number') {
          onProgress?.(`Downloading local TrOCR weights (${Math.round(p.progress)}%)...`);
        }
      }
    });
  } catch {
    cachedTrOcrPipeline = await mod.pipeline('image-to-text', 'Xenova/trocr-small-handwritten', {
      device: 'wasm'
    });
  }
  return cachedTrOcrPipeline;
}

/**
 * Downscales an image canvas to a clean JPEG data URL (max 1280px wide) to minimize
 * bandwidth and strip any camera EXIF/GPS metadata automatically!
 */
export function stripExifAndEncodeJpeg(sourceCanvas, maxDim = 1280, quality = 0.86) {
  const scale = Math.min(1, maxDim / Math.max(sourceCanvas.width, sourceCanvas.height));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}

const STYLE_PROMPT = `You are a forensic handwriting analyst. Read the handwritten text line-by-line and measure quantitative handwriting characteristics.
Return ONLY valid JSON matching this exact schema:
{
  "lines": ["exact text of line 1", "exact text of line 2"],
  "styleDna": {
    "slantDeg": 1.5,
    "cursiveJoin": 0.15,
    "messiness": 0.30,
    "irregularity": 0.45,
    "floatingWords": 0.35,
    "baselineJitter": 0.30,
    "sizeVariance": 0.35,
    "letterSpacing": 0.96,
    "wordSpacing": 1.25,
    "inkType": "black-ballpoint"
  }
}
Allowed inkType values: "black-ballpoint", "black-gel", "blue-ballpoint", "navy-gel", "fountain-blue-black", "fineliner-04", "pencil".`;

function parseStructuredAiJson(rawText) {
  const str = String(rawText || '').trim();
  const match = str.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('AI response did not contain valid JSON');
  const parsed = JSON.parse(match[0]);
  return {
    lines: Array.isArray(parsed.lines) ? parsed.lines.map(String) : [],
    styleDna: parsed.styleDna && typeof parsed.styleDna === 'object' ? parsed.styleDna : {}
  };
}

/**
 * Analyzes a freeform handwriting photo using the chosen privacy-aware AI provider.
 * Returns { lines: string[], styleDna: object, providerUsed: string }.
 */
export async function analyzeHandwritingPhoto({
  provider = 'local-cv',
  sourceCanvas,
  segmentedLines = [],
  manualTranscript = '',
  localLlmUrl = env.VITE_LOCAL_AI_URL || 'http://localhost:1234/v1',
  localLlmModel = env.VITE_LOCAL_AI_MODEL || 'qwen2.5-vl-7b-instruct',
  onProgress
}) {
  // 1. Local CV Only (100% offline, instant, uses optional user-typed transcript of the photo)
  if (provider === 'local-cv') {
    const lines = manualTranscript
      ? manualTranscript.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      : [];
    return { lines, styleDna: {}, providerUsed: 'local-cv' };
  }

  // 2. In-Browser WebGPU/WASM TrOCR (100% private, transcribes each cropped line locally)
  if (provider === 'local-browser') {
    const ocr = await getLocalTrOcr(onProgress);
    const lines = [];
    for (let i = 0; i < Math.min(12, segmentedLines.length); i++) {
      const b = segmentedLines[i].box;
      onProgress?.(`Transcribing line ${i + 1} of ${Math.min(12, segmentedLines.length)} locally...`);
      const lineCanvas = document.createElement('canvas');
      lineCanvas.width = Math.max(16, Math.round(b.w + 16));
      lineCanvas.height = Math.max(16, Math.round(b.h + 12));
      const lCtx = lineCanvas.getContext('2d');
      lCtx.fillStyle = '#ffffff';
      lCtx.fillRect(0, 0, lineCanvas.width, lineCanvas.height);
      lCtx.drawImage(sourceCanvas, b.x, b.y, b.w, b.h, 8, 6, b.w, b.h);
      const dataUrl = lineCanvas.toDataURL('image/png');
      const res = await ocr(dataUrl);
      const text = Array.isArray(res) ? res[0]?.generated_text : res?.generated_text;
      lines.push(String(text || '').trim());
    }
    return { lines, styleDna: {}, providerUsed: 'local-browser' };
  }

  // 3. Local LM Studio / Ollama OpenAI-Compatible Vision Server (100% localhost private)
  if (provider === 'local-llm') {
    onProgress?.(`Sending EXIF-stripped image to local server (${localLlmUrl})...`);
    const dataUrl = stripExifAndEncodeJpeg(sourceCanvas, 1280, 0.88);
    const endpoint = `${localLlmUrl.replace(/\/+$/, '')}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: localLlmModel,
        temperature: 0.1,
        max_tokens: 900,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: STYLE_PROMPT },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ]
      })
    });
    if (!res.ok) {
      throw new Error(`Local VLM error (${res.status}). Ensure LM Studio / Ollama is running with CORS enabled.`);
    }
    const json = await res.json();
    const content = json.choices?.[0]?.message?.content || '';
    return { ...parseStructuredAiJson(content), providerUsed: 'local-llm' };
  }

  // 4. Cloud ZDR Vision: in local Vite dev, route Groq straight to /api/ai-proxy (zero 404 console noise!)
  if (provider === 'groq' || provider === 'cloudflare') {
    onProgress?.(`Analyzing via ${provider === 'groq' ? 'Groq Qwen 3.8 Vision (ZDR)' : 'Cloudflare Workers AI (Edge ZDR)'}...`);
    const dataUrl = stripExifAndEncodeJpeg(sourceCanvas, 1280, 0.85);
    const isLocalDev = Boolean(env.DEV);

    if (provider === 'groq' && isLocalDev && typeof fetch === 'function') {
      const localRes = await fetch('/api/ai-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'groq', imageDataUrl: dataUrl })
      });
      const localJson = await localRes.json().catch(() => ({}));
      if (localRes.ok) {
        return {
          lines: Array.isArray(localJson.lines) ? localJson.lines : [],
          styleDna: localJson.styleDna || {},
          providerUsed: 'groq'
        };
      }
      throw new Error(localJson.error || `Local Groq proxy returned ${localRes.status}`);
    }

    if (!APPWRITE_CONFIG.cloudEnabled) {
      throw new Error(
        provider === 'cloudflare'
          ? 'Cloudflare Workers AI requires Appwrite Cloud Sync (set VITE_APPWRITE_CLOUD_SYNC=true and deploy ai-handwriting-proxy). Use Groq or a local provider in offline mode.'
          : 'Appwrite Cloud Sync is disabled. Run in local Vite dev or enable VITE_APPWRITE_CLOUD_SYNC=true.'
      );
    }

    const execution = await functions.createExecution({
      functionId: APPWRITE_CONFIG.aiFunctionId,
      body: JSON.stringify({
        provider,
        imageDataUrl: dataUrl
      }),
      async: false
    });
    if (execution.responseStatusCode >= 400) {
      throw new Error(execution.responseBody || `Appwrite AI proxy returned ${execution.responseStatusCode}`);
    }
    const parsed = JSON.parse(execution.responseBody || '{}');
    return {
      lines: Array.isArray(parsed.lines) ? parsed.lines : [],
      styleDna: parsed.styleDna || {},
      providerUsed: provider
    };
  }

  throw new Error(`Unknown AI provider: ${provider}`);
}
