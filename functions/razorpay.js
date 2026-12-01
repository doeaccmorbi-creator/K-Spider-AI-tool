/**
 * ════════════════════════════════════════════════════════════════
 *  K SPIDER AI — RAZORPAY ONLINE PAYMENTS (Firebase Cloud Functions)
 *  File    : functions/razorpay.js  (loaded from functions/index.js)
 *  Region  : asia-south1 (Mumbai)
 *
 *  3 functions:
 *   1. createRazorpayOrder   POST  → creates an order on Razorpay
 *   2. verifyRazorpayPayment POST  → checks the payment signature and,
 *                                    only if it is genuine, activates the plan
 *   3. razorpayWebhook       POST  → safety net: if the user closes the
 *                                    browser right after paying, Razorpay
 *                                    tells us and we still activate the plan
 *
 *  SECURITY RULES FOLLOWED:
 *   • Razorpay KEY_SECRET lives only in Firebase Secret Manager
 *   • The PRICE is always calculated here on the server (from Firestore
 *     admin/pricing etc.) — the browser can never choose its own price
 *   • The user is identified from their Firebase login token, not from
 *     anything the browser claims
 *   • A plan is activated only after the HMAC-SHA256 signature matches
 *   • Activating the same order twice is impossible (idempotent)
 * ════════════════════════════════════════════════════════════════
 */

const crypto = require('crypto');
const Razorpay = require('razorpay');
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

// ── Secrets (set with `firebase functions:secrets:set NAME`) ──
const RAZORPAY_KEY_ID         = defineSecret('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET     = defineSecret('RAZORPAY_KEY_SECRET');
const RAZORPAY_WEBHOOK_SECRET = defineSecret('RAZORPAY_WEBHOOK_SECRET');

const REGION = 'asia-south1';

const ALLOWED_ORIGINS = [
  'https://www.kspiderai.in',
  'https://kspiderai.in',
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  'http://localhost:3000'
];

// ── Default prices (same defaults the website itself uses) ──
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

// ───────────────────────── helpers ─────────────────────────

function db() { return getFirestore(); }

function emailKey(email) {                       // same rule the website uses for users/{doc}
  return String(email || '').replace(/[.#$\/\[\]]/g, '_');
}

function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[<>]/g, '').trim().slice(0, max);
}

function setCors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  else res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGINS[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function rzpClient() {
  return new Razorpay({ key_id: RAZORPAY_KEY_ID.value(), key_secret: RAZORPAY_KEY_SECRET.value() });
}

async function getUserFromToken(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return null;
  try {
    const t = await getAuth().verifyIdToken(m[1]);
    if (!t.email) return null;
    return { uid: t.uid, email: String(t.email).toLowerCase(), emailVerified: t.email_verified === true, name: t.name || '' };
  } catch (e) {
    return null;
  }
}

function safeEqual(a, b) {
  const A = Buffer.from(String(a || ''), 'utf8');
  const B = Buffer.from(String(b || ''), 'utf8');
  if (A.length !== B.length) return false;
  return crypto.timingSafeEqual(A, B);
}

// ───────────────────── price calculation (server only) ─────────────────────

async function priceForSite(plan, billing) {
  const snap = await db().collection('admin').doc('pricing').get();
  const p = snap.exists ? (snap.data() || {}) : {};
  const map = {
    premium_yearly:    Number(p.premium_yr)   || DEFAULT_SITE_PRICES.premium_yr,
    premium_monthly:   Number(p.premium_mo)   || DEFAULT_SITE_PRICES.premium_mo,
    franchise_yearly:  Number(p.franchise_yr) || DEFAULT_SITE_PRICES.franchise_yr,
    franchise_monthly: Number(p.franchise_mo) || DEFAULT_SITE_PRICES.franchise_mo
  };
  return map[plan + '_' + billing] || 0;
}

async function priceForTool(toolId, durKey) {
  let price = 0;
  const specific = await db().collection('admin').doc('tool_pricing').get();
  if (specific.exists) {
    const t = (specific.data() || {})[toolId];
    if (t && Number(t['price_' + durKey]) > 0) price = Number(t['price_' + durKey]);
  }
  if (!price) {
    const def = await db().collection('admin').doc('tool_pricing_defaults').get();
    const d = def.exists ? (def.data() || {}) : {};
    price = Number(d[durKey]) || DEFAULT_TOOL_PRICES[durKey] || 0;
  }
  return price;
}

// ───────────────────── plan activation (shared) ─────────────────────

/**
 * Activates the plan for a paid order. Safe to call many times:
 * the order is flipped to "paid" inside a transaction, so only the
 * first caller actually grants access.
 */
async function fulfilOrder(orderId, paymentId, source) {
  const orderRef = db().collection('razorpay_orders').doc(orderId);

  const claimed = await db().runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return { ok: false, reason: 'order_not_found' };
    const o = snap.data();
    if (o.status === 'paid') return { ok: true, already: true, order: o };
    tx.update(orderRef, {
      status: 'paid',
      paymentId: paymentId,
      paidAt: FieldValue.serverTimestamp(),
      fulfilledBy: source
    });
    return { ok: true, already: false, order: o };
  });

  if (!claimed.ok) return claimed;
  if (claimed.already) return claimed;

  const o = claimed.order;
  const key = emailKey(o.email);
  const userRef = db().collection('users').doc(key);
  const nowIso = new Date().toISOString();
  const amountRupees = o.amountPaise / 100;
  const userSnap = await userRef.get();
  const user = userSnap.exists ? userSnap.data() : {};

  let expiry;
  const userUpdate = {};
  let notification;

  if (o.kind === 'tool') {
    const dur = TOOL_DURATIONS[o.durKey];
    const existing = user['toolAccess_' + o.toolId];
    let base = Date.now();
    if (existing && existing.expiry && new Date(existing.expiry).getTime() > base) base = new Date(existing.expiry).getTime();
    expiry = new Date(base + dur.days * DAY_MS);
    userUpdate['toolAccess_' + o.toolId] = {
      toolId: o.toolId,
      toolName: o.toolName || o.toolId,
      expiry: expiry.toISOString(),
      durLabel: dur.label,
      paidAmount: amountRupees,
      orderId: o.receipt,
      approvedAt: nowIso,
      approvedBy: 'razorpay-auto'
    };
    userUpdate['pendingToolPlan_' + o.toolId] = FieldValue.delete();
    notification = {
      type: 'tool_plan_approved',
      title: '✅ Payment Successful!',
      message: 'Your "' + (o.toolName || o.toolId) + '" plan (' + dur.label + ') is active till ' + expiry.toLocaleDateString('en-IN') + '.',
      toolId: o.toolId, toolName: o.toolName || o.toolId
    };
  } else {
    const days = o.billing === 'monthly' ? 30 : 365;
    let base = Date.now();
    if (user.planType === o.plan && user.planExpiry && new Date(user.planExpiry).getTime() > base) base = new Date(user.planExpiry).getTime();
    expiry = new Date(base + days * DAY_MS);
    Object.assign(userUpdate, {
      email: o.email,
      planType: o.plan,
      paymentStatus: 'paid',
      planExpiry: expiry.toISOString(),
      accessStart: nowIso,
      paidAmount: amountRupees,
      paymentMethod: 'razorpay',
      paymentRef: paymentId,
      orderId: o.receipt,
      disabled: false,
      lastGrantedBy: 'razorpay-auto',
      lastGrantedAt: FieldValue.serverTimestamp(),
      pendingPlan: FieldValue.delete(),
      pendingOrderId: FieldValue.delete()
    });
    if (o.name && !user.name) userUpdate.name = o.name;
    if (o.mobile && !user.mobile) userUpdate.mobile = o.mobile;
    notification = {
      type: 'plan_approved',
      title: '✅ Payment Successful!',
      message: 'Your ' + o.plan.toUpperCase() + ' plan is active till ' + expiry.toLocaleDateString('en-IN') + '.',
      planType: o.plan
    };
  }

  const batch = db().batch();
  batch.set(userRef, userUpdate, { merge: true });

  // Payment record — same shape the admin panel already understands
  batch.set(db().collection('payments').doc('rzp_' + orderId), {
    orderId: o.receipt,
    userEmail: o.email,
    userName: o.name || '',
    userMobile: o.mobile || '',
    planType: o.kind === 'tool' ? 'tool_plan' : o.plan,
    toolId: o.toolId || null,
    toolName: o.toolName || null,
    durKey: o.durKey || null,
    durLabel: o.kind === 'tool' ? TOOL_DURATIONS[o.durKey].label : (o.billing === 'monthly' ? '1 Month' : '1 Year'),
    amount: amountRupees,
    utr: paymentId,
    razorpayOrderId: orderId,
    razorpayPaymentId: paymentId,
    status: 'success',
    type: 'razorpay_online',
    paymentMethod: 'razorpay',
    approvedBy: 'razorpay-auto',
    submittedAt: o.createdAtIso || nowIso,
    userID: key,
    timestamp: FieldValue.serverTimestamp(),
    approvedAt: FieldValue.serverTimestamp(),
    refundPolicy: '75% within 7 days'
  });

  batch.set(userRef.collection('notifications').doc(), Object.assign({ read: false, createdAt: FieldValue.serverTimestamp() }, notification));

  await batch.commit();
  return { ok: true, already: false, expiry: expiry.toISOString(), order: o };
}

// ═══════════════════════ 1. CREATE ORDER ═══════════════════════

exports.createRazorpayOrder = onRequest(
  { region: REGION, secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET], timeoutSeconds: 30, memory: '256MiB', maxInstances: 10 },
  async (req, res) => {
    setCors(req, res);
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'Method not allowed' }); return; }
    if (!ALLOWED_ORIGINS.includes(req.headers.origin || '')) { res.status(403).json({ ok: false, error: 'Origin not allowed' }); return; }

    try {
      const user = await getUserFromToken(req);
      if (!user) { res.status(401).json({ ok: false, error: 'Please login again and retry.' }); return; }

      const b = req.body || {};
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
        if (!plan) { res.status(400).json({ ok: false, error: 'Invalid plan.' }); return; }
        amountRupees = await priceForSite(plan, billing);
        Object.assign(order, { plan: plan, billing: billing });
        description = 'K Spider ' + (plan === 'franchise' ? 'Franchise' : 'Premium') + ' — ' + (billing === 'monthly' ? '1 Month' : '1 Year');
      } else {
        const toolId = cleanText(b.toolId, 60);
        const durKey = String(b.durKey || '');
        if (!/^[A-Za-z0-9_-]{1,60}$/.test(toolId) || !TOOL_DURATIONS[durKey]) {
          res.status(400).json({ ok: false, error: 'Invalid tool or duration.' }); return;
        }
        // Already has an active plan for this tool? Don't charge twice.
        const uSnap = await db().collection('users').doc(emailKey(user.email)).get();
        const active = uSnap.exists ? uSnap.data()['toolAccess_' + toolId] : null;
        if (active && active.expiry && new Date(active.expiry).getTime() > Date.now() + 7 * DAY_MS) {
          res.status(409).json({ ok: false, error: 'Aapka is tool ka plan pehle se active hai.' }); return;
        }
        amountRupees = await priceForTool(toolId, durKey);
        const toolName = cleanText(b.toolName, 80) || toolId;
        Object.assign(order, { toolId: toolId, toolName: toolName, durKey: durKey });
        description = toolName + ' — ' + TOOL_DURATIONS[durKey].label;
      }

      const amountPaise = Math.round(amountRupees * 100);
      if (!amountPaise || amountPaise < MIN_AMOUNT_PAISE) {
        res.status(400).json({ ok: false, error: 'Price is not available for this plan right now.' }); return;
      }

      const receipt = 'KSRZP-' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();

      const rzp = rzpClient();
      let rzpOrder;
      try {
        rzpOrder = await rzp.orders.create({
          amount: amountPaise,
          currency: 'INR',
          receipt: receipt,
          notes: { email: user.email, kind: kind, plan: order.plan || '', toolId: order.toolId || '', durKey: order.durKey || '' }
        });
      } catch (e) {
        const code = e && e.statusCode;
        console.error('[createRazorpayOrder] Razorpay error:', code, e && e.error ? JSON.stringify(e.error) : e);
        if (code === 401) { res.status(401).json({ ok: false, error: 'Payment gateway login failed. Please contact support.' }); return; }
        res.status(500).json({ ok: false, error: 'Payment gateway error. Please try again.' }); return;
      }

      await db().collection('razorpay_orders').doc(rzpOrder.id).set(Object.assign(order, {
        receipt: receipt,
        amountPaise: amountPaise,
        currency: 'INR',
        description: description,
        createdAt: FieldValue.serverTimestamp(),
        createdAtIso: new Date().toISOString()
      }));

      res.status(200).json({
        ok: true,
        order_id: rzpOrder.id,
        amount: amountPaise,
        currency: 'INR',
        key_id: RAZORPAY_KEY_ID.value(),   // public key — safe for browser
        description: description,
        receipt: receipt
      });
    } catch (err) {
      console.error('[createRazorpayOrder] Unexpected:', err);
      res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
    }
  }
);

// ═══════════════════════ 2. VERIFY PAYMENT ═══════════════════════

exports.verifyRazorpayPayment = onRequest(
  { region: REGION, secrets: [RAZORPAY_KEY_SECRET], timeoutSeconds: 30, memory: '256MiB', maxInstances: 10 },
  async (req, res) => {
    setCors(req, res);
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'Method not allowed' }); return; }
    if (!ALLOWED_ORIGINS.includes(req.headers.origin || '')) { res.status(403).json({ ok: false, error: 'Origin not allowed' }); return; }

    try {
      const user = await getUserFromToken(req);
      if (!user) { res.status(401).json({ ok: false, error: 'Please login again.' }); return; }

      const b = req.body || {};
      const orderId = String(b.razorpay_order_id || '');
      const paymentId = String(b.razorpay_payment_id || '');
      const signature = String(b.razorpay_signature || '');
      if (!orderId || !paymentId || !signature) {
        res.status(400).json({ ok: false, error: 'Missing payment details.' }); return;
      }

      const orderSnap = await db().collection('razorpay_orders').doc(orderId).get();
      if (!orderSnap.exists) { res.status(404).json({ ok: false, error: 'Order not found.' }); return; }
      const order = orderSnap.data();
      if (order.email !== user.email) { res.status(403).json({ ok: false, error: 'This order belongs to a different account.' }); return; }

      // HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
      const expected = crypto.createHmac('sha256', RAZORPAY_KEY_SECRET.value())
        .update(orderId + '|' + paymentId).digest('hex');

      if (!safeEqual(expected, signature)) {
        console.warn('[verifyRazorpayPayment] Signature mismatch for order', orderId);
        await orderSnap.ref.update({ lastFailedVerifyAt: FieldValue.serverTimestamp() }).catch(() => {});
        res.status(400).json({ ok: false, error: 'Payment verification failed. If money was deducted, contact support with your payment ID.' });
        return;
      }

      const result = await fulfilOrder(orderId, paymentId, 'verify');
      if (!result.ok) { res.status(500).json({ ok: false, error: 'Could not activate plan. Contact support with payment ID: ' + paymentId }); return; }

      res.status(200).json({
        ok: true,
        already: !!result.already,
        kind: order.kind,
        plan: order.plan || null,
        toolId: order.toolId || null,
        expiry: result.expiry || null,
        receipt: order.receipt,
        paymentId: paymentId
      });
    } catch (err) {
      console.error('[verifyRazorpayPayment] Unexpected:', err);
      res.status(500).json({ ok: false, error: 'Verification error. If money was deducted, contact support.' });
    }
  }
);

// ═══════════════════════ 3. WEBHOOK (safety net) ═══════════════════════

exports.razorpayWebhook = onRequest(
  { region: REGION, secrets: [RAZORPAY_WEBHOOK_SECRET], timeoutSeconds: 30, memory: '256MiB', maxInstances: 5 },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
    try {
      const sig = req.headers['x-razorpay-signature'];
      const raw = req.rawBody;
      if (!sig || !raw) { res.status(400).send('Bad request'); return; }

      const expected = crypto.createHmac('sha256', RAZORPAY_WEBHOOK_SECRET.value()).update(raw).digest('hex');
      if (!safeEqual(expected, sig)) { res.status(400).send('Invalid signature'); return; }

      const evt = req.body || {};
      if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
        const pay = evt.payload && evt.payload.payment && evt.payload.payment.entity;
        const orderId = pay && pay.order_id;
        const paymentId = pay && pay.id;
        if (orderId && paymentId) {
          const snap = await db().collection('razorpay_orders').doc(orderId).get();
          if (snap.exists && snap.data().amountPaise === pay.amount) {
            await fulfilOrder(orderId, paymentId, 'webhook');
          }
        }
      }
      res.status(200).send('ok');
    } catch (err) {
      console.error('[razorpayWebhook] Error:', err);
      res.status(500).send('error');   // Razorpay will retry
    }
  }
);
