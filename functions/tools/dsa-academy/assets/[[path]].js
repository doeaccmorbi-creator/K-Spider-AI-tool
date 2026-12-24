// Dr. Shreyansh Academy -- Books Library gate (Cloudflare Pages Function)
// Every request under /tools/dsa-academy/assets/ passes through here.
//  - images and everything that is NOT a .docx  -> served as before (public)
//  - .docx books -> only for a signed-in student with active Premium (or approved staff).
//    Chapter 1 Practice Book is a free sample for any signed-in user.
//    "Teacher_Edition" files are for admin / approved faculty only.
// The student's own Firebase login token is checked by Firestore itself (its rules decide), so no secret key is needed.
const PROJECT = 'dsacademy-42f59';

function deny(status, msg) {
  return new Response(JSON.stringify({ error: msg }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
function jwtPayload(tok) {
  try {
    const p = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(p + '==='.slice((p.length + 3) % 4)));
  } catch (e) { return null; }
}
async function fsGet(path, tok) {
  const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/' + path, { headers: { Authorization: 'Bearer ' + tok } });
  if (!r.ok) return null;
  const j = await r.json();
  return j.fields || {};
}
const sv = (f, k) => (f && f[k] && f[k].stringValue) || '';
function activePremium(f) {
  if (!f || sv(f, 'plan') !== 'premium') return false;
  const t = f.planExpiry && f.planExpiry.timestampValue;
  return !t || Date.parse(t) > Date.now();
}

export async function onRequest(context) {
  const { request, next } = context;
  const url = new URL(request.url);
  if (!/\.docx$/i.test(url.pathname)) return next();           // images etc. stay public
  if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405, 'Method not allowed');

  const h = request.headers.get('Authorization') || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const pl = tok ? jwtPayload(tok) : null;
  if (!pl || pl.aud !== PROJECT || !pl.exp || pl.exp * 1000 < Date.now() || !(pl.user_id || pl.sub)) {
    return deny(401, 'Please log in to the DSA app to download books.');
  }
  const uid = pl.user_id || pl.sub;
  const file = decodeURIComponent(url.pathname.split('/').pop());
  const isTeacher = /Teacher_Edition/i.test(file);
  const isSample = /^(Chapter1_Practice_Book|Maths_Ch1_[A-Za-z]+_PracticeBook)\.docx$/i.test(file);

  const me = await fsGet('users/' + encodeURIComponent(uid), tok);      // Firestore rules: a user can read only their own profile
  if (!me) return deny(401, 'Session expired. Please log in again.');
  const role = sv(me, 'role');
  const staff = role === 'admin' || (role === 'faculty' && me.approved && me.approved.booleanValue === true);

  let ok = false;
  if (staff) ok = true;
  else if (isTeacher) ok = false;
  else if (isSample) ok = true;
  else if (activePremium(me)) ok = true;
  else if (pl.email && pl.email_verified === true) {                   // Premium follows the verified e-mail
    const pm = await fsGet('premiumByEmail/' + encodeURIComponent(String(pl.email).toLowerCase()), tok);
    ok = activePremium(pm);
  }
  if (!ok) return deny(403, isTeacher ? 'This file is for teachers only.' : 'Premium plan required to download this book.');

  const res = await next();
  if (!res.ok) return res;
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, no-store');
  out.headers.set('Content-Disposition', 'attachment; filename="' + file.replace(/[^A-Za-z0-9._-]/g, '_') + '"');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  return out;
}
