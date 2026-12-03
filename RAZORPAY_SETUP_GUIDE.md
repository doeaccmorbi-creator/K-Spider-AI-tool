# Razorpay Online Payment — Cloudflare Worker Guide (koi card / Blaze plan nahi)

Is zip mein:
- `razorpay-worker.js`  → payment server (Cloudflare Worker, free plan)
- `payment.js`, `index.html`, `security.js` → site ke naye files
- `.gitignore`

---
## STEP 1 — Firebase ki "Service Account" key lein (Worker ko Firestore mein plan likhne ke liye)
1. https://console.firebase.google.com → project **kspideraimain** → ⚙️ **Project settings** → **Service accounts** tab.
2. **Generate new private key** → **Generate key**. Ek `.json` file download hogi.
3. ⚠️ Ye file bahut powerful hai: **GitHub par upload na karein, kisi ko na bhejein, chat mein paste na karein.**
   Worker mein daalne ke baad file delete kar dein.

## STEP 2 — Cloudflare par Worker banayein
1. https://dash.cloudflare.com → left menu **Workers & Pages** → **Create** → **Create Worker**.
2. Naam: `ks-razorpay` → **Deploy** (abhi hello-world code ke saath).
3. **Edit code** dabayein → editor ka saara code delete karein → `razorpay-worker.js` ka poora text paste karein → **Deploy**.
4. Upar aapka Worker URL dikhega, jaise `https://ks-razorpay.AAPKA-NAAM.workers.dev` — **isse copy kar lein**.
   (Browser mein kholne par "K Spider AI payment server is running ✓" dikhna chahiye.)

## STEP 3 — Secrets daalein
Worker → **Settings** → **Variables and Secrets** → **Add** (Type: **Secret**). Ye 4 banayein:

| Name | Value |
|---|---|
| `RAZORPAY_KEY_ID` | Razorpay ka `rzp_test_...` Key ID |
| `RAZORPAY_KEY_SECRET` | Razorpay ka **naya (regenerate kiya)** secret |
| `RAZORPAY_WEBHOOK_SECRET` | koi bhi lamba random password (20+ letters/numbers), Step 6 mein bhi yahi lagega |
| `FIREBASE_SERVICE_ACCOUNT` | Step 1 wali `.json` file Notepad mein kholkar **poora text** copy-paste |

Phir **Deploy** dabayein.

## STEP 4 — Site ke files update karein
1. `payment.js` ko Notepad mein kholein. Upar ye line dhundhein:
   `var API_BASE = 'PASTE_YOUR_WORKER_URL_HERE';`
   Isme apna Worker URL daalein (aakhir mein `/` nahi):
   `var API_BASE = 'https://ks-razorpay.AAPKA-NAAM.workers.dev';`
2. GitHub repo `K-Spider-AI-tool` mein `index.html`, `payment.js`, `security.js`, `.gitignore` upload/replace karein.
   (Pehle upload hua `functions` folder ab zaroori nahi — hata sakte hain.)

## STEP 5 — Razorpay webhook (recommended)
Razorpay Dashboard → Account & Settings → **Webhooks** → Add New:
- URL: `https://ks-razorpay.AAPKA-NAAM.workers.dev/webhook`
- Secret: wahi jo `RAZORPAY_WEBHOOK_SECRET` mein dala
- Events: **payment.captured**, **order.paid**

## STEP 6 — Test (Test Mode)
1. www.kspiderai.in par **Google se login** → Premium → **Pay Online**.
2. Test card `4111 1111 1111 1111`, koi bhi future expiry, CVV `123`, OTP `1234`.
3. "Payment Successful" dikhna chahiye, plan activate hoga, admin panel → Payments mein `razorpay_online` entry dikhegi.
4. Kuch galat ho to Cloudflare → Worker → **Logs** (Observability) dekhein.

## STEP 7 — Live jaane ke liye
1. Razorpay KYC / "Set up your payment gateway" poora karein.
2. Live Key ID/Secret banakar Worker ke secrets `RAZORPAY_KEY_ID` aur `RAZORPAY_KEY_SECRET` badal dein, phir Deploy.
3. Live mode mein webhook dobara add karein.

## Surakshit kyun hai
- Price sirf server par Firestore se nikalta hai (browser se sasta nahi kharid sakte).
- User ki pehchaan Firebase login token (signature check ke saath) se hoti hai.
- Plan tabhi activate hota hai jab Razorpay signature match kare; ek order do baar activate nahi ho sakta.
- Razorpay secret aur service account sirf Cloudflare ke secrets mein rehte hain, site ke code mein kabhi nahi.
