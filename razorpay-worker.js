/**
 * ════════════════════════════════════════════════════════════════
 *  K SPIDER AI — RAZORPAY ONLINE PAYMENTS  (Cloudflare Worker)
 *  Koi Firebase Blaze plan / card ki zaroorat nahi.
 *
 *  Routes:
 *   POST /create-order     → Razorpay order banata hai (price server par nikalta hai)
 *   POST /verify-payment   → signature check karke hi plan activate karta hai
 *   POST /webhook          → safety net (user browser band kar de tab bhi plan activate)
 *
 *  SECRETS (Cloudflare → Worker → Settings → Variables and Secrets):
 *   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET,
 *   FIREBASE_SERVICE_ACCOUNT  (poori service-account JSON file ka text)
 *   FIREBASE_PROJECT_ID       (optional, default: kspideraimain)
 *
 *  SECURITY:
 *   • Price sirf yahan Firestore (admin/pricing, admin/tool_pricing) se nikalta hai
 *   • User ki pehchaan Firebase login token (signature check ke saath) se hoti hai
 *   • Plan sirf tab activate hota hai jab HMAC-SHA256 signature match kare
 *   • Ek order do baar activate nahi ho sakta (atomic Firestore commit)
 * ════════════════════════════════════════════════════════════════
 */

const DEFAULT_PROJECT = 'kspideraimain';

const ALLOWED_ORIGINS = [
  'https://www.kspiderai.in',
  'https://kspiderai.in',
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  'http://localhost:3000'
];

const DEFAULT_SITE_PRICES = { premium_yr: 2999, premium_mo: 499, franchise_yr: 9999, franchise_mo: 1999 };
const DEFAULT_TOOL_PRICES = { '1m': 299, '3m': 799, '6m': 2000, '1y': 3000 };
const TOOL_DURATIONS = {
  '1m': { days: 30,  label: '1 Month'  },
  '3m': { days: 90,  label: '3 Months' },
  '6m': { days: 180, label: '6 Months' },
  '1y': { days: 365, label: '1 Year'   }
};
const MIN_AMOUNT_PAISE = 100;
const DAY_MS = 864e5;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ───────────────────────── small helpers ─────────────────────────

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function bytesToB64url(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function randHex(n) {
  const u = new Uint8Array(n);
  crypto.getRandomValues(u);
  return toHex(u);
}
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}
function safeEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function emailKey(email) {                       // same rule the website uses for users/{doc}
  return String(email || '').replace(/[.#$\/\[\]]/g, '_');
}
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[<>]/g, '').trim().slice(0, max);
}
function projectId(env) { return env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT; }

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}
function json(request, status, body) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: Object.assign({ 'Content-Type': 'application/json' }, corsHeaders(request))
  });
}

// ───────────────────── Firebase login token check ─────────────────────

let jwkCache = { keys: null, exp: 0 };
async function getJwks() {
  if (jwkCache.keys && Date.now() < jwkCache.exp) return jwkCache.keys;
  const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('jwks fetch failed');
  const j = await r.json();
  jwkCache = { keys: j.keys, exp: Date.now() + 3600e3 };
  return j.keys;
}

async function verifyFirebaseToken(token, pid) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(dec.decode(b64urlToBytes(parts[0])));
    const payload = JSON.parse(dec.decode(b64urlToBytes(parts[1])));
    if (header.alg !== 'RS256') return null;
    const keys = await getJwks();
    const jwk = keys.find(k => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
    if (!ok) return null;
    const now = Math.floor(Date.now() / 1000);
    if (payload.aud !== pid) return null;
    if (payload.iss !== 'https://securetoken.google.com/' + pid) return null;
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp < now) return null;
    if (typeof payload.iat === 'number' && payload.iat > now + 300) return null;
    if (!payload.email) return null;
    return { uid: payload.sub, email: String(payload.email).toLowerCase(), name: payload.name || '' };
  } catch (e) {
    return null;
  }
}

// ───────────────────── Firestore (REST, service account) ─────────────────────

let tokenCache = { t: null, exp: 0 };
async function getAccessToken(env) {
  if (tokenCache.t && Date.now() < tokenCache.exp - 60000) return tokenCache.t;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600
  };
  const unsigned = bytesToB64url(enc.encode(JSON.stringify(header))) + '.' + bytesToB64url(enc.encode(JSON.stringify(claim)));
  const pem = String(sa.private_key).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const keyBytes = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', keyBytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned));
  const jwt = unsigned + '.' + bytesToB64url(sig);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt
  });
  if (!r.ok) throw new Error('google token error ' + r.status);
  const j = await r.json();
  tokenCache = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokenCache.t;
}

// JS value  <->  Firestore value
function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  return { mapValue: { fields: toFields(v) } };
}
function toFields(obj) {
  const f = {};
  Object.keys(obj).forEach(k => { f[k] = toValue(obj[k]); });
  return f;
}
function fromValue(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  return null;
}
function fromFields(f) {
  const o = {};
  Object.keys(f || {}).forEach(k => { o[k] = fromValue(f[k]); });
  return o;
}
function fieldPath(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : '`' + name.replace(/`/g, '\\`') + '`';
}

function docsBase(env) {
  return 'https://firestore.googleapis.com/v1/projects/' + projectId(env) + '/databases/(default)/documents';
}
function docName(env, path) {
  return 'projects/' + projectId(env) + '/databases/(default)/documents/' + path;
}

async function fsGet(env, path) {
  const tok = await getAccessToken(env);
  const url = docsBase(env) + '/' + path.split('/').map(encodeURIComponent).join('/');
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('firestore get ' + r.status);
  const d = await r.json();
  return fromFields(d.fields || {});
}

// returns { ok:true } or { conflict:true }; throws on other errors
async function fsCommit(env, writes) {
  const tok = await getAccessToken(env);
  const r = await fetch(docsBase(env) + ':commit', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: writes })
  });
  if (r.ok) return { ok: true };
  let body = {};
  try { body = await r.json(); } catch (e) {}
  const st = body && body.error && body.error.status;
  if (r.status === 409 || st === 'ALREADY_EXISTS' || st === 'FAILED_PRECONDITION') return { conflict: true };
  console.error('firestore commit failed', r.status, JSON.stringify(body));
  throw new Error('firestore commit ' + r.status);
}

// ───────────────────── Price (server side only) ─────────────────────

async function priceForSite(env, plan, billing) {
  const p = (await fsGet(env, 'admin/pricing')) || {};
  const map = {
    premium_yearly:    Number(p.premium_yr)   || DEFAULT_SITE_PRICES.premium_yr,
    premium_monthly:   Number(p.premium_mo)   || DEFAULT_SITE_PRICES.premium_mo,
    franchise_yearly:  Number(p.franchise_yr) || DEFAULT_SITE_PRICES.franchise_yr,
    franchise_monthly: Number(p.franchise_mo) || DEFAULT_SITE_PRICES.franchise_mo
  };
  return map[plan + '_' + billing] || 0;
}
async function priceForTool(env, toolId, durKey) {
  let price = 0;
  const all = await fsGet(env, 'admin/tool_pricing');
  if (all && all[toolId] && Number(all[toolId]['price_' + durKey]) > 0) price = Number(all[toolId]['price_' + durKey]);
  if (!price) {
    const d = (await fsGet(env, 'admin/tool_pricing_defaults')) || {};
    price = Number(d[durKey]) || DEFAULT_TOOL_PRICES[durKey] || 0;
  }
  return price;
}

// ───────────────────── Plan activation (shared) ─────────────────────

async function fulfilOrder(env, orderId, paymentId, source) {
  const order = await fsGet(env, 'razorpay_orders/' + orderId);
  if (!order) return { ok: false, reason: 'order_not_found' };
  if (order.status === 'paid') return { ok: true, already: true, order: order };

  const key = emailKey(order.email);
  const user = (await fsGet(env, 'users/' + key)) || {};
  const nowIso = new Date().toISOString();
  const nowDate = new Date();
  const amountRupees = order.amountPaise / 100;

  let expiry;
  const userFields = {};      // fields to set
  const deletePaths = [];     // fields to delete
  let notification;
  let durLabel;

  if (order.kind === 'tool') {
    const dur = TOOL_DURATIONS[order.durKey];
    durLabel = dur.label;
    const existing = user['toolAccess_' + order.toolId];
    let base = Date.now();
    if (existing && existing.expiry && new Date(existing.expiry).getTime() > base) base = new Date(existing.expiry).getTime();
    expiry = new Date(base + dur.days * DAY_MS);
    userFields['toolAccess_' + order.toolId] = {
      toolId: order.toolId,
      toolName: order.toolName || order.toolId,
      expiry: expiry.toISOString(),
      durLabel: dur.label,
      paidAmount: amountRupees,
      orderId: order.receipt,
      approvedAt: nowIso,
      approvedBy: 'razorpay-auto'
    };
    deletePaths.push('pendingToolPlan_' + order.toolId);
    notification = {
      type: 'tool_plan_approved',
      title: '✅ Payment Successful!',
      message: 'Your "' + (order.toolName || order.toolId) + '" plan (' + dur.label + ') is active till ' + expiry.toLocaleDateString('en-IN') + '.',
      toolId: order.toolId, toolName: order.toolName || order.toolId
    };
  } else {
    const days = order.billing === 'monthly' ? 30 : 365;
    durLabel = order.billing === 'monthly' ? '1 Month' : '1 Year';
    let base = Date.now();
    if (user.planType === order.plan && user.planExpiry && new Date(user.planExpiry).getTime() > base) base = new Date(user.planExpiry).getTime();
    expiry = new Date(base + days * DAY_MS);
    Object.assign(userFields, {
      email: order.email,
      planType: order.plan,
      paymentStatus: 'paid',
      planExpiry: expiry.toISOString(),
      accessStart: nowIso,
      paidAmount: amountRupees,
      paymentMethod: 'razorpay',
      paymentRef: paymentId,
      orderId: order.receipt,
      disabled: false,
      lastGrantedBy: 'razorpay-auto',
      lastGrantedAt: nowDate
    });
    if (order.name && !user.name) userFields.name = order.name;
    if (order.mobile && !user.mobile) userFields.mobile = order.mobile;
    deletePaths.push('pendingPlan', 'pendingOrderId');
    notification = {
      type: 'plan_approved',
      title: '✅ Payment Successful!',
      message: 'Your ' + String(order.plan).toUpperCase() + ' plan is active till ' + expiry.toLocaleDateString('en-IN') + '.',
      planType: order.plan
    };
  }

  const writes = [
    // 1) Payment record. exists:false => only the FIRST caller can create it,
    //    so the whole commit is rejected if this order was already activated.
    {
      update: {
        name: docName(env, 'payments/rzp_' + orderId),
        fields: toFields({
          orderId: order.receipt,
          userEmail: order.email,
          userName: order.name || '',
          userMobile: order.mobile || '',
          planType: order.kind === 'tool' ? 'tool_plan' : order.plan,
          toolId: order.toolId || null,
          toolName: order.toolName || null,
          durKey: order.durKey || null,
          durLabel: durLabel,
          amount: amountRupees,
          utr: paymentId,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          status: 'success',
          type: 'razorpay_online',
          paymentMethod: 'razorpay',
          approvedBy: 'razorpay-auto',
          submittedAt: order.createdAtIso || nowIso,
          userID: key,
          timestamp: nowDate,
          approvedAt: nowDate,
          refundPolicy: '75% within 7 days'
        })
      },
      currentDocument: { exists: false }
    },
    // 2) Activate plan on the user document (merge only these fields)
    {
      update: { name: docName(env, 'users/' + key), fields: toFields(userFields) },
      updateMask: { fieldPaths: Object.keys(userFields).concat(deletePaths).map(fieldPath) }
    },
    // 3) Notification for the user
    {
      update: {
        name: docName(env, 'users/' + key + '/notifications/' + randHex(10)),
        fields: toFields(Object.assign({ read: false, createdAt: nowDate }, notification))
      },
      currentDocument: { exists: false }
    },
    // 4) Mark the order as paid
    {
      update: {
        name: docName(env, 'razorpay_orders/' + orderId),
        fields: toFields({ status: 'paid', paymentId: paymentId, paidAt: nowDate, fulfilledBy: source })
      },
      updateMask: { fieldPaths: ['status', 'paymentId', 'paidAt', 'fulfilledBy'] },
      currentDocument: { exists: true }
    }
  ];

  const res = await fsCommit(env, writes);
  if (res.conflict) return { ok: true, already: true, order: order };
  return { ok: true, already: false, expiry: expiry.toISOString(), order: order };
}

// ═══════════════════════ 1. CREATE ORDER ═══════════════════════

async function createOrder(request, env) {
  const pid = projectId(env);
  const bearer = /^Bearer (.+)$/.exec(request.headers.get('Authorization') || '');
  const user = bearer ? await verifyFirebaseToken(bearer[1], pid) : null;
  if (!user) return json(request, 401, { ok: false, error: 'Please login again and retry.' });

  let b;
  try { b = await request.json(); } catch (e) { b = {}; }
  const kind = b.kind === 'tool' ? 'tool' : 'site';
  const order = {
    kind: kind,
    email: user.email,
    uid: user.uid,
    name: cleanText(b.name, 80),
    mobile: cleanText(b.mobile, 15).replace(/[^0-9+]/g, ''),
    status: 'created'
  };
  let amountRupees = 0;
  let description = '';

  if (kind === 'site') {
    const plan = b.plan === 'franchise' ? 'franchise' : (b.plan === 'premium' ? 'premium' : null);
    const billing = b.billing === 'monthly' ? 'monthly' : 'yearly';
    if (!plan) return json(request, 400, { ok: false, error: 'Invalid plan.' });
    amountRupees = await priceForSite(env, plan, billing);
    Object.assign(order, { plan: plan, billing: billing });
    description = 'K Spider ' + (plan === 'franchise' ? 'Franchise' : 'Premium') + ' — ' + (billing === 'monthly' ? '1 Month' : '1 Year');
  } else {
    const toolId = cleanText(b.toolId, 60);
    const durKey = String(b.durKey || '');
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(toolId) || !TOOL_DURATIONS[durKey]) {
      return json(request, 400, { ok: false, error: 'Invalid tool or duration.' });
    }
    const u = await fsGet(env, 'users/' + emailKey(user.email));
    const active = u && u['toolAccess_' + toolId];
    if (active && active.expiry && new Date(active.expiry).getTime() > Date.now() + 7 * DAY_MS) {
      return json(request, 409, { ok: false, error: 'Aapka is tool ka plan pehle se active hai.' });
    }
    amountRupees = await priceForTool(env, toolId, durKey);
    const toolName = cleanText(b.toolName, 80) || toolId;
    Object.assign(order, { toolId: toolId, toolName: toolName, durKey: durKey });
    description = toolName + ' — ' + TOOL_DURATIONS[durKey].label;
  }

  const amountPaise = Math.round(amountRupees * 100);
  if (!amountPaise || amountPaise < MIN_AMOUNT_PAISE) {
    return json(request, 400, { ok: false, error: 'Price is not available for this plan right now.' });
  }

  const receipt = 'KSRZP-' + Date.now().toString(36).toUpperCase() + randHex(2).toUpperCase();

  const rr = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + btoa(env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: receipt,
      notes: { email: user.email, kind: kind, plan: order.plan || '', toolId: order.toolId || '', durKey: order.durKey || '' }
    })
  });
  if (rr.status === 401) {
    console.error('Razorpay auth failed — check RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET');
    return json(request, 401, { ok: false, error: 'Payment gateway login failed. Please contact support.' });
  }
  if (!rr.ok) {
    console.error('Razorpay order error', rr.status, await rr.text());
    return json(request, 500, { ok: false, error: 'Payment gateway error. Please try again.' });
  }
  const rzpOrder = await rr.json();

  const nowDate = new Date();
  await fsCommit(env, [{
    update: {
      name: docName(env, 'razorpay_orders/' + rzpOrder.id),
      fields: toFields(Object.assign(order, {
        receipt: receipt,
        amountPaise: amountPaise,
        currency: 'INR',
        description: description,
        createdAt: nowDate,
        createdAtIso: nowDate.toISOString()
      }))
    },
    currentDocument: { exists: false }
  }]);

  return json(request, 200, {
    ok: true,
    order_id: rzpOrder.id,
    amount: amountPaise,
    currency: 'INR',
    key_id: env.RAZORPAY_KEY_ID,      // public key — safe for browser
    description: description,
    receipt: receipt
  });
}

// ═══════════════════════ 2. VERIFY PAYMENT ═══════════════════════

async function verifyPayment(request, env) {
  const pid = projectId(env);
  const bearer = /^Bearer (.+)$/.exec(request.headers.get('Authorization') || '');
  const user = bearer ? await verifyFirebaseToken(bearer[1], pid) : null;
  if (!user) return json(request, 401, { ok: false, error: 'Please login again.' });

  let b;
  try { b = await request.json(); } catch (e) { b = {}; }
  const orderId = String(b.razorpay_order_id || '');
  const paymentId = String(b.razorpay_payment_id || '');
  const signature = String(b.razorpay_signature || '');
  if (!orderId || !paymentId || !signature) return json(request, 400, { ok: false, error: 'Missing payment details.' });
  if (!/^[A-Za-z0-9_]{5,60}$/.test(orderId)) return json(request, 400, { ok: false, error: 'Invalid order.' });

  const order = await fsGet(env, 'razorpay_orders/' + orderId);
  if (!order) return json(request, 404, { ok: false, error: 'Order not found.' });
  if (order.email !== user.email) return json(request, 403, { ok: false, error: 'This order belongs to a different account.' });

  // HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
  const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, orderId + '|' + paymentId);
  if (!safeEqual(expected, signature)) {
    console.warn('Signature mismatch for order', orderId);
    return json(request, 400, { ok: false, error: 'Payment verification failed. If money was deducted, contact support with your payment ID.' });
  }

  const result = await fulfilOrder(env, orderId, paymentId, 'verify');
  if (!result.ok) return json(request, 500, { ok: false, error: 'Could not activate plan. Contact support with payment ID: ' + paymentId });

  return json(request, 200, {
    ok: true,
    already: !!result.already,
    kind: order.kind,
    plan: order.plan || null,
    toolId: order.toolId || null,
    expiry: result.expiry || null,
    receipt: order.receipt,
    paymentId: paymentId
  });
}

// ═══════════════════════ 3. WEBHOOK ═══════════════════════

async function webhook(request, env) {
  const raw = await request.text();
  const sig = request.headers.get('x-razorpay-signature') || '';
  if (!sig || !raw) return new Response('Bad request', { status: 400 });
  const expected = await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, raw);
  if (!safeEqual(expected, sig)) return new Response('Invalid signature', { status: 400 });

  let evt;
  try { evt = JSON.parse(raw); } catch (e) { return new Response('Bad JSON', { status: 400 }); }

  if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
    const pay = evt.payload && evt.payload.payment && evt.payload.payment.entity;
    const orderId = pay && pay.order_id;
    const paymentId = pay && pay.id;
    if (orderId && paymentId && /^[A-Za-z0-9_]{5,60}$/.test(orderId)) {
      const o = await fsGet(env, 'razorpay_orders/' + orderId);
      if (o && o.amountPaise === pay.amount) {
        await fulfilOrder(env, orderId, paymentId, 'webhook');
      }
    }
  }
  return new Response('ok', { status: 200 });
}

// ═══════════════════════ ROUTER ═══════════════════════

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });

    if (path === '/' && request.method === 'GET') {
      return new Response('K Spider AI payment server is running ✓', { status: 200 });
    }
    if (request.method !== 'POST') return json(request, 405, { ok: false, error: 'Method not allowed' });

    try {
      if (path === '/webhook') return await webhook(request, env);

      // Browser routes: only from our own website
      if (!ALLOWED_ORIGINS.includes(request.headers.get('Origin') || '')) {
        return json(request, 403, { ok: false, error: 'Origin not allowed' });
      }
      if (path === '/create-order')   return await createOrder(request, env);
      if (path === '/verify-payment') return await verifyPayment(request, env);
      return json(request, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      console.error('Unhandled error:', err && err.stack || err);
      return json(request, 500, { ok: false, error: 'Something went wrong. Please try again.' });
    }
  }
};
