// ═══════════════════════════════════════════════════════════════
// K SPIDER AI TOOL — RAZORPAY ONLINE PAYMENT (browser side)
// File: payment.js  |  Version: 2.0 (secure, server-verified)
// ═══════════════════════════════════════════════════════════════
// HOW IT WORKS
//   1. Browser asks our Cloud Function to create an order
//      (the PRICE is decided on the server, never here)
//   2. Razorpay payment window opens
//   3. After payment, browser sends the 3 Razorpay values to our
//      Cloud Function which checks the signature and ONLY THEN
//      activates the plan.
// This file never sees the Razorpay secret key — it cannot.
//
// Requires: Firebase Auth login (firebase-config.js loaded first)
// ═══════════════════════════════════════════════════════════════

(function () {

  // 👇 Cloudflare Worker ka URL yahan paste karein (guide ka Step 5). Aakhir mein "/" na lagayein.
  var API_BASE = 'https://ks-razorpay.doeaccmorbi.workers.dev';
  var busy = false;

  // ── Load Razorpay checkout script on demand ──
  function loadRazorpay(callback, onError) {
    if (window.Razorpay) { callback(); return; }
    var s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = callback;
    s.onerror = function () { if (onError) onError(); };
    document.head.appendChild(s);
  }

  // ── Wait for the logged-in Firebase user (max ~5s) ──
  function getFirebaseUser() {
    return new Promise(function (resolve) {
      try {
        if (typeof firebase === 'undefined' || typeof firebase.auth !== 'function') { resolve(null); return; }
        var cur = firebase.auth().currentUser;
        if (cur) { resolve(cur); return; }
        var done = false;
        var unsub = firebase.auth().onAuthStateChanged(function (u) {
          if (done) return;
          done = true; try { unsub(); } catch (e) {}
          resolve(u || null);
        });
        setTimeout(function () { if (!done) { done = true; try { unsub(); } catch (e) {} resolve(null); } }, 5000);
      } catch (e) { resolve(null); }
    });
  }

  var ROUTES = { createRazorpayOrder: 'create-order', verifyRazorpayPayment: 'verify-payment' };

  function callApi(name, token, body) {
    if (API_BASE.indexOf('PASTE_YOUR') === 0) {
      return Promise.resolve({ status: 500, body: { ok: false, error: 'Payment server abhi set nahi hua (payment.js mein Worker URL daalna baaki hai).' } });
    }
    return fetch(API_BASE + '/' + (ROUTES[name] || name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
    });
  }

  function notify(msg, type) {
    if (typeof window.toast === 'function') { window.toast(msg, type || 'error', 6000); }
    else { alert(msg); }
  }

  // ═══════════════════════════════════════════
  // MAIN: start an online payment
  //   opts for a site-wide plan:
  //     { kind:'site', plan:'premium'|'franchise', billing:'yearly'|'monthly', name, mobile }
  //   opts for a single tool:
  //     { kind:'tool', toolId, toolName, durKey:'1m'|'3m'|'6m'|'1y', name, mobile }
  //   Returns a Promise (resolves when the flow ends; never rejects)
  // ═══════════════════════════════════════════
  window.KS_razorpayPay = function (opts) {
    opts = opts || {};
    if (busy) return Promise.resolve();
    busy = true;
    function finish() { busy = false; }

    return getFirebaseUser().then(function (fbUser) {
      if (!fbUser) {
        finish();
        notify('Online payment ke liye pehle Google se login karein, phir dobara try karein.', 'warn');
        return;
      }
      return fbUser.getIdToken().then(function (token) {

        return callApi('createRazorpayOrder', token, {
          kind: opts.kind === 'tool' ? 'tool' : 'site',
          plan: opts.plan, billing: opts.billing,
          toolId: opts.toolId, toolName: opts.toolName, durKey: opts.durKey,
          name: opts.name || fbUser.displayName || '', mobile: opts.mobile || ''
        }).then(function (res) {
          var d = res.body || {};
          if (!res.status || res.status >= 400 || !d.ok) {
            finish();
            notify(d.error || 'Order create nahi ho paya. Thodi der baad try karein.', 'error');
            return;
          }

          loadRazorpay(function () {
            openCheckout(d, opts, fbUser, token, finish);
          }, function () {
            finish();
            notify('Payment window load nahi hui. Internet check karke dobara try karein.', 'error');
          });
        });
      });
    }).catch(function (e) {
      finish();
      console.error('[KSpider Payment]', e);
      notify('Network problem. Dobara try karein.', 'error');
    });
  };

  // ═══════════════════════════════════════════
  // Razorpay window
  // ═══════════════════════════════════════════
  function openCheckout(order, opts, fbUser, token, finish) {
    var settled = false;

    var options = {
      key: order.key_id,
      amount: order.amount,
      currency: order.currency,
      order_id: order.order_id,
      name: 'K Spider AI Tool',
      description: order.description || 'K Spider AI plan',
      prefill: {
        name: opts.name || fbUser.displayName || '',
        email: fbUser.email || '',
        contact: opts.mobile || ''
      },
      notes: { receipt: order.receipt },
      theme: { color: '#b8792a' },
      modal: {
        ondismiss: function () {
          if (settled) return;
          finish();
          showPaymentModal('cancelled');
        }
      },
      handler: function (response) {
        settled = true;
        verifyPayment(response, token, fbUser, order, finish, opts);
      }
    };

    try {
      var rzp = new window.Razorpay(options);
      rzp.on('payment.failed', function (response) {
        if (settled) return;
        settled = true;
        finish();
        var reason = response && response.error && response.error.description ? response.error.description : '';
        showPaymentModal('failed', { detail: reason });
      });
      rzp.open();
    } catch (e) {
      finish();
      console.error('[KSpider Payment] Razorpay open error:', e);
      notify('Payment gateway error. Thodi der baad try karein.', 'error');
    }
  }

  // ═══════════════════════════════════════════
  // Send the 3 values to the server for signature check
  // ═══════════════════════════════════════════
  function verifyPayment(response, token, fbUser, order, finish, opts) {
    opts = opts || {};
    showPaymentModal('verifying');

    // Token may be old if user spent long on the payment screen — get a fresh one
    fbUser.getIdToken(true).catch(function () { return token; }).then(function (freshToken) {
      return callApi('verifyRazorpayPayment', freshToken, {
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_order_id: response.razorpay_order_id,
        razorpay_signature: response.razorpay_signature
      });
    }).then(function (res) {
      finish();
      var d = res.body || {};
      if (res.status === 200 && d.ok) {
        showPaymentModal('success', {
          paymentId: response.razorpay_payment_id,
          receipt: order.receipt,
          expiry: d.expiry || null,
          kind: opts.kind === 'tool' ? 'tool' : 'site',
          toolName: opts.toolName || '',
          onSuccess: opts.onSuccess
        });
      } else {
        showPaymentModal('verify_failed', { detail: d.error || '', paymentId: response.razorpay_payment_id });
      }
    }).catch(function (e) {
      finish();
      console.error('[KSpider Payment] verify error:', e);
      showPaymentModal('verify_failed', { detail: 'Network problem', paymentId: response.razorpay_payment_id });
    });
  }

  // ═══════════════════════════════════════════
  // Result popup (built with textContent — no HTML injection possible)
  // ═══════════════════════════════════════════
  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch (e) { return String(iso); }
  }

  function closePayModal() {
    var m = document.getElementById('ks-pay-modal');
    if (m) m.remove();
  }

  function showPaymentModal(state, extra) {
    extra = extra || {};
    closePayModal();

    var cfg = {
      verifying: { icon: '⏳', title: 'Payment verify ho raha hai…', msg: 'Kripya wait karein. Is page ko band na karein.', btn: null, tone: 'neutral' },
      success: {
        icon: '🎉', title: 'Payment Successful!',
        msg: (extra.kind === 'tool'
               ? 'Aapka "' + (extra.toolName || 'tool') + '" plan activate ho gaya hai.'
               : 'Aapka plan activate ho gaya hai. Ab premium tools use kar sakte hain.') +
             (extra.expiry ? '\nValid till: ' + fmtDate(extra.expiry) : '') +
             (extra.paymentId ? '\nPayment ID: ' + extra.paymentId : ''),
        btn: extra.kind === 'tool' && typeof extra.onSuccess === 'function' ? '🚀 Open Tool Now' : '🚀 Start Using Tools',
        tone: 'success',
        action: function () {
          if (typeof extra.onSuccess === 'function') { closePayModal(); extra.onSuccess(); }
          else { window.location.reload(); }
        }
      },
      failed: {
        icon: '❌', title: 'Payment Failed',
        msg: 'Payment complete nahi hui. Agar paisa kat gaya ho to 5–7 din mein wapas aa jayega.' + (extra.detail ? '\n(' + extra.detail + ')' : ''),
        btn: 'Try Again', tone: 'error', action: closePayModal
      },
      cancelled: {
        icon: '🚫', title: 'Payment Cancelled',
        msg: 'Aapne payment cancel kar diya. Koi paisa nahi kata.',
        btn: 'Close', tone: 'neutral', action: closePayModal
      },
      verify_failed: {
        icon: '⚠️', title: 'Verification Pending',
        msg: 'Payment verify nahi ho paya. Agar paisa kat gaya hai to chinta na karein — plan thodi der mein apne aap activate ho jayega. Na ho to support ko Payment ID bhejein.' +
             (extra.paymentId ? '\nPayment ID: ' + extra.paymentId : '') + (extra.detail ? '\n(' + extra.detail + ')' : ''),
        btn: 'Contact Support', tone: 'warning',
        action: function () { window.location.href = 'mailto:kspider221206@gmail.com?subject=' + encodeURIComponent('Payment issue ' + (extra.paymentId || '')); }
      }
    };
    var c = cfg[state] || cfg.failed;

    var tones = {
      success: 'background:rgba(5,150,105,.1);color:#059669;border:1px solid rgba(5,150,105,.2);',
      error: 'background:rgba(220,38,38,.1);color:#dc2626;border:1px solid rgba(220,38,38,.2);',
      neutral: 'background:rgba(0,0,0,.05);color:#4a4639;border:1px solid rgba(0,0,0,.1);',
      warning: 'background:rgba(245,158,11,.1);color:#b45309;border:1px solid rgba(245,158,11,.25);'
    };

    var wrap = document.createElement('div');
    wrap.id = 'ks-pay-modal';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:1000000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font-family:DM Sans,-apple-system,sans-serif;';

    var card = document.createElement('div');
    card.style.cssText = 'background:#fff;border-radius:20px;padding:36px 28px;max-width:400px;width:90%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.25);';

    var ic = document.createElement('div'); ic.style.cssText = 'font-size:3.2rem;margin-bottom:10px;'; ic.textContent = c.icon;
    var tt = document.createElement('div'); tt.style.cssText = 'font-size:1.25rem;font-weight:700;color:#1a1814;margin-bottom:10px;'; tt.textContent = c.title;
    var mm = document.createElement('div'); mm.style.cssText = 'padding:12px 14px;border-radius:10px;font-size:.84rem;line-height:1.5;margin-bottom:18px;white-space:pre-line;word-break:break-word;' + tones[c.tone]; mm.textContent = c.msg;
    card.appendChild(ic); card.appendChild(tt); card.appendChild(mm);

    if (c.btn) {
      var b = document.createElement('button');
      b.style.cssText = 'width:100%;padding:14px;background:linear-gradient(135deg,#b8792a,#d4922e);color:#fff;border:none;border-radius:12px;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;';
      b.textContent = c.btn;
      b.onclick = c.action;
      card.appendChild(b);
    }
    wrap.appendChild(card);
    document.body.appendChild(wrap);
  }
  window.KS_showPaymentModal = showPaymentModal;

  window.KS_showPaymentError = function (msg) {
    showPaymentModal('failed', { detail: msg });
  };

  // ── Backward compatible helper (older pages called KS_initPayment) ──
  window.KS_initPayment = function (planKey, isYearly) {
    return window.KS_razorpayPay({
      kind: 'site',
      plan: planKey === 'franchise' ? 'franchise' : 'premium',
      billing: isYearly ? 'yearly' : 'monthly'
    });
  };

  // ── Upgrade prompts: scroll to pricing section ──
  window.openPricingModal = function () {
    var pricingSection = document.getElementById('pricing') || document.querySelector('[data-section="pricing"]');
    if (pricingSection) pricingSection.scrollIntoView({ behavior: 'smooth' });
    else window.location.href = 'index.html#pricing';
  };

  console.log('[KSpider] Payment module v2 loaded ✓');

})();
