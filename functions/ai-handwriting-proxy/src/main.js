/**
 * Appwrite Function: ai-handwriting-proxy (Stateless Zero-Data-Retention Proxy)
 *
 * Security & Privacy Guarantees:
 *   - Keeps GROQ_API_KEY and CF_API_TOKEN strictly server-side (never exposed to browser)
 *   - Verifies Appwrite authenticated caller header (x-appwrite-user-id)
 *   - Enforces max payload size (2.5 MB) to prevent abuse
 *   - Processes base64 image strictly in RAM — NEVER writes to Storage, DB, or logs
 *   - Supports:
 *       * Groq (ZDR enabled in Groq Console): qwen/qwen3.8-27b (override via GROQ_VISION_MODEL)
 *       * Cloudflare Workers AI (Edge ZDR):   @cf/meta/llama-4-scout-17b-16e-instruct
 */

const PROMPT = `You are a forensic handwriting analyst. Read the handwritten lines in this image accurately and estimate quantitative style parameters.
Return ONLY valid JSON:
{
  "lines": ["line 1 text", "line 2 text"],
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
Allowed inkType values ONLY: "black-ballpoint", "black-gel", "blue-ballpoint", "navy-gel", "fountain-blue-black", "fineliner-04", "pencil".`;

function extractJson(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Model returned non-JSON output');
  const parsed = JSON.parse(m[0]);
  return {
    lines: Array.isArray(parsed.lines) ? parsed.lines.map(String) : [],
    styleDna: parsed.styleDna && typeof parsed.styleDna === 'object' ? parsed.styleDna : {}
  };
}

async function callGroq(imageDataUrl) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY is not configured in Appwrite Function env vars.');
  const model = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: PROMPT },
            { type: 'image_url', image_url: { url: imageDataUrl } }
          ]
        }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const json = await res.json();
  return extractJson(json.choices?.[0]?.message?.content);
}

async function callCloudflare(imageDataUrl) {
  const accountId = process.env.CF_ACCOUNT_ID;
  const apiToken = process.env.CF_API_TOKEN;
  if (!accountId || !apiToken) {
    throw new Error('CF_ACCOUNT_ID and CF_API_TOKEN must be configured in Appwrite Function env vars.');
  }
  const model = process.env.CF_VISION_MODEL || '@cf/meta/llama-4-scout-17b-16e-instruct';

  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`
      },
      body: JSON.stringify({
        max_tokens: 900,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: PROMPT },
              { type: 'image_url', image_url: { url: imageDataUrl } }
            ]
          }
        ]
      })
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Cloudflare Workers AI error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const json = await res.json();
  const raw = json.result?.response || json.result?.choices?.[0]?.message?.content || '';
  return typeof raw === 'object' ? raw : extractJson(raw);
}

export default async ({ req, res, error }) => {
  try {
    const userId = req.headers['x-appwrite-user-id'];
    if (!userId) {
      return res.json({ error: 'Unauthorized: active Appwrite session required' }, 401);
    }

    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    if (rawBody.length > 2.6 * 1024 * 1024) {
      return res.json({ error: 'Payload too large (max 2.5 MB image)' }, 413);
    }

    const payload = typeof req.body === 'object' && req.body !== null ? req.body : JSON.parse(rawBody || '{}');
    const { provider, imageDataUrl } = payload;

    if (!imageDataUrl || typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
      return res.json({ error: 'Invalid imageDataUrl' }, 400);
    }

    let result;
    if (provider === 'groq') {
      result = await callGroq(imageDataUrl);
    } else if (provider === 'cloudflare') {
      result = await callCloudflare(imageDataUrl);
    } else {
      return res.json({ error: `Unsupported cloud provider: ${provider}` }, 400);
    }

    return res.json({
      provider,
      zdr: true,
      lines: result.lines || [],
      styleDna: result.styleDna || {}
    });
  } catch (err) {
    error(`ai-handwriting-proxy failed: ${err?.message || err}`);
    return res.json({ error: err?.message || 'Internal AI proxy error' }, 500);
  }
};
