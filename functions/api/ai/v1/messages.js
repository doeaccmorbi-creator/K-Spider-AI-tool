/**
 * ════════════════════════════════════════════════════════════
 *  K SPIDER AI — VOXAI PRO SECURE API PROXY
 *  Cloudflare Worker — worker.js
 *  Deploy: https://dash.cloudflare.com → Workers → Create
 *  
 *  HOW TO DEPLOY:
 *  1. Go to https://dash.cloudflare.com
 *  2. Click "Workers & Pages" → "Create Application" → "Create Worker"
 *  3. Paste this entire file
 *  4. Click "Save & Deploy"
 *  5. Go to "Settings" → "Variables" → Add:
 *     Variable name: ANTHROPIC_API_KEY
 *     Value: sk-ant-your-actual-key-here  ← Your Anthropic API key
 *  6. Copy your worker URL (e.g. https://voxai-proxy.yourname.workers.dev)
 *  7. In VOXAI Pro HTML, replace PROXY_URL with your worker URL
 *
 *  SUPPORTS: Anthropic Claude + Groq AI (FREE Llama 3.3 70B)
 *  FEATURES:
 *  ✅ API key hidden server-side (never exposed to browser)
 *  ✅ CORS handled properly for all domains
 *  ✅ Rate limiting per IP (100 req/hour free tier)
 *  ✅ Request validation & sanitization
 *  ✅ Supports all Claude models
 *  ✅ Works on Cloudflare Free Plan (100k req/day free)
 *  ✅ Zero cost for normal usage
 *
 *  Created by Gaurang Raval & Khush Raval — K Spider AI
 *  www.kspiderai.in | youtube.com/@KSpider4Kreation
 * ════════════════════════════════════════════════════════════
 */

// ── Rate limit store (in-memory per Worker instance) ──
const rateLimitMap = new Map();
const RATE_LIMIT = 100;        // requests per window
const RATE_WINDOW = 60 * 60 * 1000; // 1 hour in ms

// ── Allowed origins: EXACT match only (no startsWith) ──
const ALLOWED_ORIGINS = [
  'https://www.kspiderai.in',
  'https://kspiderai.in',
];
const MAX_BODY_BYTES = 60000; // reject oversized requests

function isAllowedOrigin(origin, env) {
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  // Local testing only if you set env var ALLOW_LOCAL=1 in Cloudflare (leave unset in production)
  if (env && env.ALLOW_LOCAL === '1' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': isAllowedOrigin(origin, env) ? origin : ALLOWED_ORIGINS[0],
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-ks-tool, anthropic-version, x-provider',
    'Access-Control-Max-Age': '86400',
  };
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateLimitMap.get(ip) || { count: 0, reset: now + RATE_WINDOW };
  if (now > entry.reset) {
    entry.count = 0;
    entry.reset = now + RATE_WINDOW;
  }
  entry.count++;
  rateLimitMap.set(ip, entry);
  return { allowed: entry.count <= RATE_LIMIT, remaining: RATE_LIMIT - entry.count, reset: entry.reset };
}

async function handle(request, env) {
  {
    // ── CORS Preflight ──
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    // ── Block any browser origin that is not ours (403) ──
    const _origin = request.headers.get('Origin') || '';
    if (!isAllowedOrigin(_origin, env)) {
      return new Response(JSON.stringify({ error: { message: 'Forbidden origin' } }), {
        status: 403, headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) }
      });
    }

    // ── Only POST to /v1/messages ──
    const url = new URL(request.url);
    if (request.method !== 'POST' || !url.pathname.endsWith('/v1/messages')) {
      return new Response(JSON.stringify({ error: { message: 'Invalid endpoint' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) }
      });
    }

    // ── Rate Limiting ──
    const ip = request.headers.get('CF-Connecting-IP') || 
               request.headers.get('X-Forwarded-For') || 'unknown';
    const rl = checkRateLimit(ip);
    if (!rl.allowed) {
      return new Response(JSON.stringify({ 
        error: { message: 'Rate limit exceeded. Try again in an hour.' } 
      }), {
        status: 429,
        headers: { 
          'Content-Type': 'application/json',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(rl.reset),
          ...corsHeaders(request, env)
        }
      });
    }

    // ── Parse & Validate body ──
    let body;
    try {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ error: { message: 'Request too large' } }), {
          status: 413, headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) }
        });
      }
      body = JSON.parse(raw);
    } catch {
      return new Response(JSON.stringify({ error: { message: 'Invalid JSON body' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) }
      });
    }

    // ── Security: enforce safe model & token limits ──
    const ALLOWED_MODELS = [
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514', 
      'claude-haiku-4-5-20251001',
    ];
    if (!ALLOWED_MODELS.includes(body.model)) {
      body.model = 'claude-sonnet-4-20250514'; // default safe model
    }
    if (!body.max_tokens || body.max_tokens > 4000) {
      body.max_tokens = 1500; // cap at 1500 for free usage
    }
    // Remove any injected api_key from body
    delete body.api_key;

    // ── Keys from environment (also accepts the names typed in the Cloudflare dashboard) ──
    const pick = (...names) => { for (const n of names) { const v = env[n]; if (v && String(v).trim()) return String(v).trim(); } return ''; };
    const ANTHROPIC_KEY = pick('ANTHROPIC_API_KEY', 'claude api ke', 'claude api key');
    const GROQ_KEY      = pick('GROQ_API_KEY', 'GROQ AI FREE FOR EVER');
    const GEMINI_KEY    = pick('GEMINI_API_KEY', 'google ai studio api key');

    const wanted = request.headers.get('x-provider') || '';
    // Order: requested provider -> Anthropic (if key exists) -> Groq (free) -> Gemini (free)
    let provider = '';
    if (wanted === 'groq' && GROQ_KEY) provider = 'groq';
    else if (wanted === 'gemini' && GEMINI_KEY) provider = 'gemini';
    else if (ANTHROPIC_KEY) provider = 'anthropic';
    else if (GROQ_KEY) provider = 'groq';
    else if (GEMINI_KEY) provider = 'gemini';
    const order = [provider, 'anthropic', 'groq', 'gemini'].filter((p, i, a) => p && a.indexOf(p) === i &&
      ((p === 'anthropic' && ANTHROPIC_KEY) || (p === 'groq' && GROQ_KEY) || (p === 'gemini' && GEMINI_KEY)));
    if (!provider) {
      return new Response(JSON.stringify({ error: { message: 'Server configuration error. Contact admin.' } }), {
        status: 500, headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) }
      });
    }

    // Flatten Anthropic-style content (string or array of blocks) to plain text for Groq / Gemini
    const textOf = (c) => typeof c === 'string' ? c :
      Array.isArray(c) ? c.map(x => (x && x.type === 'text') ? x.text : '').filter(Boolean).join('\n') : '';

    try {
     let data, anthropicRes;
     for (let idx = 0; idx < order.length; idx++) {
      provider = order[idx];
      let upstreamURL, upstreamHeaders, upstreamBody;

      if (provider === 'groq') {
        const groqMessages = [];
        if (body.system) groqMessages.push({ role: 'system', content: textOf(body.system) });
        for (const m of (body.messages || [])) groqMessages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: textOf(m.content) });
        upstreamURL = 'https://api.groq.com/openai/v1/chat/completions';
        upstreamHeaders = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + GROQ_KEY };
        upstreamBody = { model: 'llama-3.3-70b-versatile', max_tokens: Math.min(body.max_tokens || 800, 4000), messages: groqMessages };
      } else if (provider === 'gemini') {
        const contents = (body.messages || []).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: textOf(m.content) }] }));
        upstreamURL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
        upstreamHeaders = { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY };
        upstreamBody = { contents, generationConfig: { maxOutputTokens: Math.min(body.max_tokens || 800, 4000) } };
        if (body.system) upstreamBody.systemInstruction = { parts: [{ text: textOf(body.system) }] };
      } else {
        upstreamURL = 'https://api.anthropic.com/v1/messages';
        upstreamHeaders = { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': ANTHROPIC_KEY };
        upstreamBody = body;
      }

      anthropicRes = await fetch(upstreamURL, {
        method: 'POST',
        headers: upstreamHeaders,
        body: JSON.stringify(upstreamBody),
      });

      let rawData; try { rawData = await anthropicRes.json(); } catch { rawData = {}; }

      // Normalize every provider to Anthropic format (what the tools expect)
      data = rawData;
      if (provider === 'groq' && rawData.choices) {
        data = { content: [{ type: 'text', text: rawData.choices[0]?.message?.content || '' }], model: rawData.model, usage: rawData.usage };
      } else if (provider === 'gemini' && rawData.candidates) {
        const t = (rawData.candidates[0]?.content?.parts || []).map(x => x.text || '').join('');
        data = { content: [{ type: 'text', text: t }], model: 'gemini-2.0-flash' };
      }
      if (anthropicRes.ok || idx === order.length - 1) break; // success, or no more providers to try
     }

      return new Response(JSON.stringify(data), {
        status: anthropicRes.status,
        headers: {
          'Content-Type': 'application/json',
          'X-RateLimit-Remaining': String(rl.remaining),
          ...corsHeaders(request, env)
        }
      });
    } catch (err) {
      return new Response(JSON.stringify({ 
        error: { message: 'Upstream API error: ' + err.message } 
      }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) }
      });
    }
  }
}

export async function onRequest(context) {
  return handle(context.request, context.env);
}
