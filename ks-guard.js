/**
 * ============================================================
 *  K SPIDER AI TOOL — UNIVERSAL TOOL ACCESS GUARD
 *  File: ks-guard.js
 *  Version: 2.0.0
 *
 *  HOW TO USE (unchanged):
 *  Paste this ONE line inside <head> of EVERY tool HTML file:
 *  <script src="../ks-guard.js"></script>
 *
 *  v1.x (kept, 100% backward compatible):
 *   - user registered + email verified hona zaroori hai, nahi to
 *     index.html par redirect (registration modal khulta hai)
 *   - shareable guest links (?k= ?ref= ?code= ?promo=) guard skip karte hain
 *
 *  v2.0 NEW — PREMIUM PAYMENT CHECK:
 *   Agar tool PREMIUM / FRANCHISE hai (admin ke Tools panel se set hota hai)
 *   to ye guard check karta hai ki user ne payment ki hai ya nahi:
 *     ✔ is tool ka per-tool plan (toolAccess_<tool>) active hai, YA
 *     ✔ site-wide Premium / Franchise plan active hai, YA
 *     ✔ admin ne free-trial ON kiya hai aur trial chal raha hai, YA
 *     ✔ user admin hai
 *   Nahi hone par page chhupa rehta hai aur "Buy plan" wala paywall dikhta hai.
 *   FREE tools par koi asar nahi — wo pehle jaise khulte hain.
 *
 *  NOTE: Ye check browser mein chalta hai (static site), isliye ye normal
 *  users ko rokta hai. Kisi technical user ke liye sirf server-side check
 *  (AI proxy / Worker) poori tarah rok sakta hai.
 *
 *  NAYA TOOL JODNE PAR: neeche KS_TOOLS list mein ek line add karein
 *  ("tools/file.html": ["tool-id", "free"]). Admin panel se "Add New Tool"
 *  se jude tools apne aap Firestore se pehchane jaate hain.
 * ============================================================
 */

(function () {
  'use strict';

  // ── CONFIG ──────────────────────────────────────────────
  var INDEX_URL = '../index.html';          // v1.x redirect (unchanged)
  var STORAGE_KEY = 'ks_u';
  var GUEST_LINK_PARAMS = ['k', 'ref', 'code', 'promo'];

  var PROJECT_ID = 'kspideraimain';
  var API_KEY = 'AIzaSyBHNEgIT6lIZNAWcd5Ssbr4BpBHKzqETk8';   // public web key (same as firebase-config.js)
  var FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';
  var ADMIN_EMAILS = ['kspider221206@gmail.com'];
  var CACHE_TTL = 3 * 60 * 1000;            // admin settings cache: 3 minutes
  var NET_TIMEOUT = 7000;

  // file path -> [tool id, default plan]   (admin overrides plan from Firestore)
  var KS_TOOLS = {
    "tools/whatsapp-bulk-sender.html": ["whatsapp-bulk-sender", "free"],
    "tools/resume-builder.html": ["resume-builder", "free"],
    "tools/image-master-pro.html": ["image-master-pro", "free"],
    "tools/Learn_Smarter_with.html": ["ai-teacher", "free"],
    "tools/dsa-academy/index.html": ["dr-shreyansh-academy", "free"],
    "tools/ai-business-consultant.html": ["ai-business-consultant", "free"],
    "tools/KSpider_AI_Prompt_Engine_v3_Final.html": ["ai-prompt-engine", "free"],
    "tools/KSpiderAllFileConverterTool.html": ["ai-file-converter", "free"],
    "tools/kspider_Pharmacy.html": ["pharmacy-master", "premium"],
    "tools/kspider_pharma_marketing_tool.html": ["pharma-marketing-tool", "free"],
    "tools/k-spider-India-f-book.html": ["india-fbook", "free"],
    "tools/kspider-linkshare.html": ["linkshare", "free"],
    "tools/kspider-multipost.html": ["multipost", "free"],
    "tools/brahmin-vivaah.html": ["brahmin-vivaah", "free"],
    "tools/jain-vivaah.html": ["jain-vivaah", "free"],
    "tools/brahminconnect.html": ["brahminconnect", "free"],
    "tools/Update_kspider_Doctor_AI.html": ["doctor-elite-pro-max", "premium"],
    "tools/KSpider_Doctor_AI.html": ["kspider-doctor-ai-v3", "premium"],
    "tools/kspiderai-400tools.html": ["kspider-400-tools", "free"],
    "tools/KnowledgeSpider.html": ["knowledge-spider", "free"],
    "tools/WA-Broadcast-Pro-KSpider.html": ["wa-broadcast-pro", "premium"],
    "tools/kspider-free-video-generator.html": ["free-ai-video-generator", "free"],
    "tools/kspider-cybershield.html": ["cybershield-pro", "free"],
    "tools/kspider-lead-scout-v3.html": ["lead-scout", "free"],
    "tools/kspider-webcraft-pro.html": ["webcraft-pro", "free"],
    "tools/KSpider_Studio_Tool.html": ["script-studio", "free"],
    "tools/KSpider-File-Analyzer-Tool.html": ["file-analyzer-pro", "free"],
    "tools/kspider-review-booster-tool.html": ["review-booster-pro", "free"],
    "tools/voice-agent-ai-tool.html": ["voxai-pro", "free"],
    "tools/RTO-Exam-Pro-Tool-KSpider.html": ["rto-exam-pro", "free"],
    "tools/KSpider_Job_Placement.html": ["kspider-connect-jobs", "free"],
    "tools/ks-trademind.html": ["ks-trademind", "free"],
    "tools/kspider_tools_features_adv_prompt_engine.html": ["kspider-tools-features-adv-prompt", "free"],
    "tools/kspider-social-prompt-generator.html": ["kspider-social-prompt-generator", "free"],
    "tools/kspider_Universal_Business_Pro.html": ["universal-business-marketing-pro", "free"],
    "tools/kspider_gujarat_govt_form_assistant.html": ["gujarat-govt-form-assistant", "free"]
  };
  // ────────────────────────────────────────────────────────

  function isGuestLink() {
    try {
      var qs = window.location.search || '';
      if (!qs) return false;
      var params = new URLSearchParams(qs);
      for (var i = 0; i < GUEST_LINK_PARAMS.length; i++) {
        var v = params.get(GUEST_LINK_PARAMS[i]);
        if (v && v.trim() !== '') return true;
      }
      return false;
    } catch (e) { return false; }
  }

  function getUser() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed.v || null;
    } catch (e) { return null; }
  }

  function isVerified() {
    var u = getUser();
    return !!(u && u.verified === true);
  }

  function redirectToRegister() {
    window.location.replace(INDEX_URL + '?action=register&from=' + encodeURIComponent(window.location.pathname));
  }

  // ════════════ ENTITLEMENT LOGIC (pure function — same rules as index.html) ════════════
  // c = { now, toolId, plan, isAdmin, userDoc, trialDays }
  function evaluate(c) {
    if (c.isAdmin) return { ok: true, reason: 'admin' };
    if (c.plan !== 'premium' && c.plan !== 'franchise') return { ok: true, reason: 'free' };
    var d = c.userDoc;
    if (!d) return { ok: false, reason: 'no_record' };
    if (d.disabled === true) return { ok: false, reason: 'disabled' };

    var now = c.now, toolExpired = false, planExpired = false;

    // 1) Per-tool plan
    var ta = d['toolAccess_' + c.toolId];
    if (ta && ta.expiry) {
      var te = Date.parse(ta.expiry);
      if (te > now) return { ok: true, reason: 'tool_plan', until: te };
      toolExpired = true;
    }

    // 2) Optional free trial (admin switch — default OFF)
    if (c.trialDays > 0) {
      var reg = d.registeredAt || d.verifiedAt || d.createdAt;
      var regMs = reg ? Date.parse(reg) : NaN;
      if (!isNaN(regMs)) {
        var end = regMs + c.trialDays * 864e5;
        if (now < end) return { ok: true, reason: 'trial', until: end };
      }
    }

    // 3) Site-wide plan
    var pt = d.planType || 'free';
    if (pt !== 'free') {
      var pe = d.planExpiry ? Date.parse(d.planExpiry) : 0;
      var live = !d.planExpiry || pe > now;
      if (live) {
        if (c.plan === 'premium' && (pt === 'premium' || pt === 'franchise')) return { ok: true, reason: 'site_plan', until: pe || 0 };
        if (c.plan === 'franchise' && pt === 'franchise') return { ok: true, reason: 'site_plan', until: pe || 0 };
      } else {
        planExpired = true;
      }
    }

    if (toolExpired) return { ok: false, reason: 'tool_expired' };
    if (planExpired) return { ok: false, reason: 'plan_expired' };
    return { ok: false, reason: c.plan === 'franchise' ? 'franchise_required' : 'not_purchased' };
  }

  // ════════════ Firestore REST helpers ════════════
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
    var o = {};
    Object.keys(f || {}).forEach(function (k) { o[k] = fromValue(f[k]); });
    return o;
  }
  function withTimeout(p) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, NET_TIMEOUT);
      p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  function fsGet(path) {
    return withTimeout(fetch(FS + '/' + path + '?key=' + API_KEY)).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (d) { return d ? fromFields(d.fields || {}) : null; });
  }
  function fsList(collection) {
    return withTimeout(fetch(FS + '/' + collection + '?pageSize=300&key=' + API_KEY)).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (d) {
      return (d.documents || []).map(function (x) {
        var o = fromFields(x.fields || {});
        o._docId = (x.name || '').split('/').pop();
        return o;
      });
    });
  }

  function cacheGet(key, allowStale) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && o.t && (allowStale || (Date.now() - o.t) < CACHE_TTL)) return o;
    } catch (e) {}
    return null;
  }
  function cacheSet(key, obj) {
    try { obj.t = Date.now(); localStorage.setItem(key, JSON.stringify(obj)); } catch (e) {}
  }

  // ════════════ Find which tool this page is ════════════
  function currentPath() {
    var p = (window.location.pathname || '').replace(/^\/+/, '');
    if (!p || /\/$/.test(p)) p += 'index.html';
    try { p = decodeURIComponent(p); } catch (e) {}
    return p;
  }
  function findToolLocal() {
    var p = currentPath();
    var best = null;
    Object.keys(KS_TOOLS).forEach(function (file) {
      if (p === file || p.slice(-file.length) === file) {
        if (!best || file.length > best.file.length) best = { file: file, id: KS_TOOLS[file][0], plan: KS_TOOLS[file][1] };
      }
    });
    return best;
  }

  function loadSettings(force) {
    var c = force ? null : cacheGet('ks_ts');
    if (c && c.s) return Promise.resolve(c.s);
    return fsGet('admin/tool_settings').then(function (d) {
      var slim = {};
      Object.keys(d || {}).forEach(function (id) {
        var v = d[id];
        if (v && typeof v === 'object') slim[id] = { plan: v.plan, status: v.status };
      });
      cacheSet('ks_ts', { s: slim });
      return slim;
    }).catch(function (e) {
      // network problem: use the last settings we saw (even if older) instead of guessing "free"
      var stale = cacheGet('ks_ts', true);
      if (stale && stale.s) return stale.s;
      throw e;
    });
  }
  function loadTrialDays(force) {
    var c = force ? null : cacheGet('ks_tc');
    if (c && typeof c.days === 'number') return Promise.resolve(c.days);
    return fsGet('admin/plan_features').then(function (d) {
      d = d || {};
      var days = (d.premium_trial_enabled === true) ? (parseInt(d.trial_days, 10) || 0) : 0;
      cacheSet('ks_tc', { days: days });
      return days;
    });
  }

  // Resolve {id, plan, name} for this page (embedded list, then Firestore-added tools)
  function resolveTool(force) {
    var local = findToolLocal();
    return loadSettings(force).then(function (settings) {
      if (local) {
        var s = settings[local.id];
        return { id: local.id, plan: (s && s.plan) ? s.plan : local.plan };
      }
      // not in embedded list -> tools added from admin panel
      return fsList('tools').then(function (list) {
        var p = currentPath();
        var hit = null;
        list.forEach(function (t) {
          var f = String(t.file || '').replace(/^\/+/, '');
          if (f && (p === f || p.slice(-f.length) === f)) hit = t;
        });
        if (!hit) return null;
        var id = hit.id || hit._docId;
        var s = settings[id];
        return { id: id, plan: (s && s.plan) ? s.plan : (hit.plan || 'free') };
      });
    });
  }

  // ════════════ Pass (set by index.html after it verified access) ════════════
  function hasValidPass(toolId, email) {
    try {
      var p = JSON.parse(localStorage.getItem('ks_pass') || 'null');
      return !!(p && p.e === email && p.t && p.t[toolId] && p.t[toolId] > Date.now());
    } catch (e) { return false; }
  }
  function savePass(toolId, email, untilMs) {
    try {
      var now = Date.now();
      var cap = now + 2 * 3600 * 1000;
      var exp = Math.min(cap, untilMs && untilMs > now ? untilMs : cap);
      var p = JSON.parse(localStorage.getItem('ks_pass') || 'null');
      if (!p || p.e !== email) p = { e: email, t: {} };
      Object.keys(p.t).forEach(function (k) { if (p.t[k] < now) delete p.t[k]; });
      p.t[toolId] = exp;
      localStorage.setItem('ks_pass', JSON.stringify(p));
    } catch (e) {}
  }

  // ════════════ Paywall screen ════════════
  var REASONS = {
    not_purchased:      ['🔒 Premium Tool', 'Ye ek premium tool hai. Isse use karne ke liye is tool ka plan kharidein ya Premium plan lein.'],
    tool_expired:       ['⏰ Tool Plan Expire Ho Gaya', 'Aapka is tool ka plan khatam ho gaya hai. Renew karke dobara use karein.'],
    plan_expired:       ['⏰ Plan Expire Ho Gaya', 'Aapka Premium plan khatam ho gaya hai. Renew karein ya is tool ka alag plan lein.'],
    franchise_required: ['🏢 Franchise Tool', 'Ye tool sirf Franchise plan ya is tool ke plan se khulta hai.'],
    disabled:           ['🚫 Account Suspended', 'Aapka account suspend hai. Kripya admin se sampark karein.'],
    no_record:          ['🔒 Premium Tool', 'Aapka account record nahi mila. Kripya index page par ja kar dobara login karein.'],
    error:              ['⚠️ Access Verify Nahi Ho Paya', 'Internet ya server problem ki wajah se access check nahi ho paya. Dobara try karein.']
  };

  function showPaywall(reason, tool, recheck) {
    var origin = window.location.origin || '';
    var r = REASONS[reason] || REASONS.not_purchased;
    var el = document.createElement('div');
    el.id = 'ks-paywall';
    el.style.cssText = 'visibility:visible;position:fixed;inset:0;z-index:2147483647;background:rgba(10,10,14,.96);display:flex;align-items:center;justify-content:center;padding:16px;font-family:"DM Sans",-apple-system,Segoe UI,sans-serif;';
    var card = document.createElement('div');
    card.style.cssText = 'background:#fff;color:#1a1814;border-radius:20px;padding:30px 24px;max-width:420px;width:100%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5);';
    function add(tag, css, text) { var n = document.createElement(tag); n.style.cssText = css; if (text) n.textContent = text; card.appendChild(n); return n; }
    add('div', 'font-size:2.6rem;margin-bottom:6px;', '💎');
    add('div', 'font-size:1.2rem;font-weight:800;margin-bottom:8px;', r[0]);
    add('div', 'font-size:.88rem;line-height:1.55;color:#4a4639;margin-bottom:18px;', r[1]);
    function btn(label, css, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.style.cssText = 'display:block;width:100%;padding:13px;border:none;border-radius:12px;font-size:.95rem;font-weight:700;cursor:pointer;margin-top:9px;font-family:inherit;' + css;
      b.onclick = fn; card.appendChild(b);
    }
    if (reason !== 'disabled' && reason !== 'error' && tool) {
      btn('💳 Buy This Tool Plan', 'background:linear-gradient(135deg,#b8792a,#d4922e);color:#fff;',
        function () { window.location.href = origin + '/index.html?buy=' + encodeURIComponent(tool.id) + '#tools'; });
      btn('💎 View Premium Plans', 'background:#f4ede0;color:#8a5a14;',
        function () { window.location.href = origin + '/index.html#pricing'; });
    }
    if (reason === 'error' || reason === 'not_purchased' || reason === 'tool_expired' || reason === 'plan_expired') {
      btn('🔄 Maine Payment Kar Di — Access Refresh Karein', 'background:#eef6ff;color:#1d4ed8;', function () { recheck && recheck(); });
    }
    btn('← Back to All Tools', 'background:#f1f1f1;color:#333;',
      function () { window.location.href = origin + '/index.html#tools'; });
    el.appendChild(card);
    var old = document.getElementById('ks-paywall'); if (old) old.remove();
    document.documentElement.appendChild(el);
    document.documentElement.style.overflow = 'hidden';
  }

  function reveal() {
    var pw = document.getElementById('ks-paywall'); if (pw) pw.remove();
    document.documentElement.style.overflow = '';
    document.documentElement.style.visibility = '';
  }

  // ════════════ Main check ════════════
  function checkPremium(force) {
    var user = getUser();
    var email = String(user.email || '').toLowerCase();
    var isAdmin = ADMIN_EMAILS.indexOf(email) !== -1;
    if (isAdmin) { reveal(); return; }

    resolveTool(force).then(function (tool) {
      if (!tool || (tool.plan !== 'premium' && tool.plan !== 'franchise')) { reveal(); return; }  // free tool / unknown
      if (!force && hasValidPass(tool.id, email)) { reveal(); return; }

      var key = email.replace(/[.#$\/\[\]]/g, '_');
      Promise.all([fsGet('users/' + key), loadTrialDays(force)]).then(function (res) {
        var out = evaluate({ now: Date.now(), toolId: tool.id, plan: tool.plan, isAdmin: false, userDoc: res[0], trialDays: res[1] });
        if (out.ok) { savePass(tool.id, email, out.until); reveal(); return; }
        showPaywall(out.reason, tool, function () { checkPremium(true); });
      }).catch(function () { fallbackViaIndex(tool); });
    }).catch(function () {
      // Could not read the admin's tool settings (network, or this page's CSP blocks Firestore) and there is
      // no saved copy. We cannot tell if this tool is free or paid, so let index.html (logged-in Firebase
      // session) decide and send the user back. fallbackViaIndex has a loop-breaker.
      var local = findToolLocal();
      if (local) fallbackViaIndex({ id: local.id, plan: local.plan });
      else reveal();   // page is not a registered tool at all
    });
  }

  // Firestore REST unreachable -> let index.html (which has authenticated Firebase) verify and send user back
  function fallbackViaIndex(tool) {
    var k = 'ks_gtry_' + tool.id;
    var last = 0;
    try { last = parseInt(sessionStorage.getItem(k), 10) || 0; } catch (e) {}
    if (Date.now() - last > 60000) {
      try { sessionStorage.setItem(k, String(Date.now())); } catch (e) {}
      window.location.replace((window.location.origin || '') + '/index.html?launch=' + encodeURIComponent(tool.id));
      return;
    }
    showPaywall('error', tool, function () { checkPremium(true); });
  }

  // ════════════ v1.x flow (unchanged) + v2 premium check ════════════
  if (isGuestLink()) return;

  document.documentElement.style.visibility = 'hidden';

  function runGuard() {
    if (!isVerified()) { redirectToRegister(); return; }
    checkPremium(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runGuard);
  } else {
    runGuard();
  }

  // exposed only for testing / debugging
  try { window.KS_GUARD = { evaluate: evaluate, findToolLocal: findToolLocal }; } catch (e) {}

})();
