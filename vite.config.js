import { defineConfig, loadEnv } from 'vite';

const GROQ_STYLE_PROMPT = `You are a forensic handwriting analyst. Read the handwritten lines in this image accurately and estimate quantitative style parameters.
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

function localGroqDevProxy(env) {
  return {
    name: 'scriptcraft-local-groq-proxy',
    configureServer(server) {
      server.middlewares.use('/api/ai-proxy', async (req, res, next) => {
        if (req.method !== 'POST') return next();
        try {
          const chunks = [];
          let total = 0;
          for await (const chunk of req) {
            total += chunk.length;
            if (total > 3 * 1024 * 1024) {
              res.statusCode = 413;
              res.end(JSON.stringify({ error: 'Image payload too large (max 3 MB)' }));
              return;
            }
            chunks.push(chunk);
          }

          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (typeof body.imageDataUrl !== 'string' || !body.imageDataUrl.startsWith('data:image/')) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid imageDataUrl: must start with data:image/' }));
            return;
          }
          const apiKey = env.GROQ_API_KEY || process.env.GROQ_API_KEY;
          if (!apiKey) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'GROQ_API_KEY missing in .env.local (or deploy Appwrite Function ai-handwriting-proxy).' }));
            return;
          }

          const model = env.GROQ_VISION_MODEL || process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
          const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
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
                    { type: 'text', text: GROQ_STYLE_PROMPT },
                    { type: 'image_url', image_url: { url: body.imageDataUrl } }
                  ]
                }
              ]
            })
          });

          const text = await groqRes.text();
          if (!groqRes.ok) {
            res.statusCode = groqRes.status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `Groq API error (${groqRes.status}): ${text.slice(0, 260)}` }));
            return;
          }

          const json = JSON.parse(text);
          const raw = json.choices?.[0]?.message?.content || '{}';
          const match = String(raw).match(/\{[\s\S]*\}/);
          const parsed = match ? JSON.parse(match[0]) : {};

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({
            provider: 'groq',
            via: 'vite-dev-proxy',
            lines: Array.isArray(parsed.lines) ? parsed.lines.map(String) : [],
            styleDna: parsed.styleDna || {}
          }));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Local Groq proxy error' }));
        }
      });
    }
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [localGroqDevProxy(env)],
    server: {
      port: 8765,
      strictPort: false
    },
    worker: {
      format: 'es'
    },
    build: {
      target: 'es2022',
      minify: 'esbuild'
    }
  };
});
