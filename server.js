// Toilet Barberz — website + booking server (no dependencies, just Node).
// Run:  node server.js   then open http://localhost:3000  (admin: /admin)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const notify = require('./notify');
const webpush = require('web-push');
// The site's public address, used for links in emails. Render sets RENDER_EXTERNAL_URL by itself.
const SITE_URL = (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC = path.join(__dirname, 'public');
const TZ = 'Australia/Sydney';
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const DEFAULT_SETTINGS = {
  business: {
    name: 'Toilet Barberz',
    tagline: 'Fresh cuts. Flush prices.',
    phone: '',
    tiktok: 'toliet.barberz',
    tiktokUrl: 'https://www.tiktok.com/@toliet.barberz',
    suburb: 'North Epping NSW 2121',
    address: '123 Example St, North Epping NSW 2121',
    showFullAddress: false,
    notice: '',
    notifyEmail: ''   // the barber gets an email here for every new booking
  },
  services: [
    { id: 'cut', name: 'Any Haircut', price: 15, minutes: 30,
      desc: 'Tapers, skin fades, buzz cuts, crops, mullets & more. Every cut, same price.' },
    { id: 'colour', name: 'Highlights or Bleach', price: 50, minutes: 90,
      desc: 'Highlights, full bleach, frosted tips or platinum. Colour only.' },
    { id: 'combo', name: 'Highlights + Cut', price: 60, minutes: 120,
      desc: 'Any cut plus highlights or bleach. The full glow-up.' }
  ],
  hours: {
    mon: { open: true, start: '15:30', end: '19:00' },
    tue: { open: true, start: '15:30', end: '19:00' },
    wed: { open: true, start: '15:30', end: '19:00' },
    thu: { open: true, start: '15:30', end: '19:00' },
    fri: { open: true, start: '15:30', end: '19:00' },
    sat: { open: true, start: '09:00', end: '17:00' },
    sun: { open: true, start: '10:00', end: '16:00' }
  },
  payment: {
    payidOn: true, payid: '', payidName: '',
    bankOn: true, accountName: '', bsb: '', accountNumber: '',
    inPersonOn: true, inPersonNote: 'Pay cash on the day.',
    cardOn: true, cardLinks: {}   // Stripe Payment Links, one per service id
  },
  slotMinutes: 30,
  bookingWindowDays: 21,
  minNoticeHours: 2,
  blockedDates: [],
  // Hours for one particular date, e.g. { '2026-12-24': { start: '10:00', end: '14:00' } }.
  // They replace the weekly hours for that date, and work even on a normally closed day.
  specialDays: {}
};

// ---------- storage ----------
function load() {
  try {
    const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    d.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings || {});
    d.settings.business = Object.assign({}, DEFAULT_SETTINGS.business, d.settings.business || {});
    d.settings.payment = Object.assign({}, DEFAULT_SETTINGS.payment, d.settings.payment || {});
    d.settings.specialDays = d.settings.specialDays || {};
    d.bookings = d.bookings || [];
    d.photos = d.photos || [];
    d.reviews = d.reviews || [];
    d.sessions = d.sessions || {};
    return d;
  } catch {
    return { settings: structuredClone(DEFAULT_SETTINGS), bookings: [], photos: [], reviews: [], admin: null };
  }
}
// Uploaded photos live next to data.json so they're kept together.
const UPLOADS = path.join(path.dirname(path.resolve(DATA_FILE)), 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
const MAX_PHOTOS = 60, MAX_PHOTO_BYTES = 8 * 1024 * 1024;
function imageExt(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.slice(0, 4).toString('hex') === '89504e47') return '.png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return '.webp';
  return null;
}
// ---------- optional cloud copy (Supabase Storage) ----------
// Free hosts wipe their disk on restart, so when SUPABASE_URL + SUPABASE_SECRET_KEY are set,
// data.json and every photo are also kept in a private Supabase Storage bucket.
// The local files act as a fast cache; the cloud copy is the one that survives.
const SB_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SB_KEY = (process.env.SUPABASE_SECRET_KEY || '').trim();
const SB_BUCKET = 'toilet-barberz';
const cloud = !!(SB_URL && SB_KEY);
async function sb(method, rel, bodyData, type) {
  const headers = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY };
  if (bodyData !== undefined) { headers['Content-Type'] = type || 'application/json'; headers['x-upsert'] = 'true'; }
  return fetch(`${SB_URL}/storage/v1/${rel}`, { method, headers, body: bodyData, signal: AbortSignal.timeout(20000) });
}
const objPath = name => `object/${SB_BUCKET}/${name}`;
async function cloudStart() {
  const b = await sb('POST', 'bucket', JSON.stringify({ id: SB_BUCKET, name: SB_BUCKET, public: false }));
  if (!b.ok) {
    const t = await b.text();
    if (!/already exists|duplicate/i.test(t)) throw new Error(`Supabase bucket setup failed (${b.status}): ${t.slice(0, 200)}`);
  }
  const r = await sb('GET', objPath('data.json'));
  if (r.ok) { fs.writeFileSync(DATA_FILE, Buffer.from(await r.arrayBuffer())); console.log('Loaded saved data from Supabase.'); return; }
  const t = await r.text();
  // Brand-new bucket: nothing saved yet. Any other error must stop the server, or it would
  // start empty and overwrite the real bookings on the next save.
  if (r.status === 404 || /not.?found/i.test(t)) { console.log('No saved data in Supabase yet, starting fresh.'); return; }
  throw new Error(`Couldn't read saved data from Supabase (${r.status}): ${t.slice(0, 200)}`);
}
let pushing = null, pushAgain = false;
function pushData() {
  if (!cloud) return;
  if (pushing) { pushAgain = true; return; }
  pushing = (async () => {
    for (let tries = 0; tries < 5; tries++) {
      try {
        const r = await sb('POST', objPath('data.json'), JSON.stringify(db));
        if (r.ok) break;
        console.error('Supabase save failed:', r.status, (await r.text()).slice(0, 200));
      } catch (e) { console.error('Supabase save failed:', e.message); }
      await sleep(1000 * (tries + 1));
    }
  })().finally(() => { pushing = null; if (pushAgain) { pushAgain = false; pushData(); } });
}
async function flushCloud() { while (pushing) await pushing; }
async function putPhoto(file, buf, type) {
  if (!cloud) return;
  const r = await sb('POST', objPath('uploads/' + file), buf, type);
  if (!r.ok) throw new Error('photo upload ' + r.status);
}
function dropPhoto(file) { if (cloud) sb('DELETE', objPath('uploads/' + file)).catch(() => {}); }
async function fetchPhoto(file) {
  if (!cloud) return null;
  const r = await sb('GET', objPath('uploads/' + file));
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFile(path.join(UPLOADS, file), buf, () => {});   // cache it locally for next time
  return buf;
}

let db;
function save() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
  pushData();
}

// ---------- time helpers (all in Sydney wall-clock) ----------
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toHHMM = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const dayNum = ds => { const [y, m, d] = ds.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const dayKey = ds => DAYS[new Date(dayNum(ds) * 86400000).getUTCDay()];
function addDays(ds, n) { return new Date((dayNum(ds) + n) * 86400000).toISOString().slice(0, 10); }
function sydneyNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, abs: dayNum(date) * 1440 + Number(p.hour) * 60 + Number(p.minute) };
}
const validDate = ds => /^\d{4}-\d{2}-\d{2}$/.test(ds) && !isNaN(dayNum(ds));
const validTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

// Opening hours for one date: a blocked day is closed, a special day uses its own hours,
// anything else uses the normal weekly hours.
function hoursFor(ds) {
  const s = db.settings;
  if (s.blockedDates.includes(ds)) return { open: false, blocked: true };
  const sp = s.specialDays[ds];
  if (sp) return { open: true, start: sp.start, end: sp.end, special: true };
  const h = s.hours[dayKey(ds)];
  return h && h.open ? { open: true, start: h.start, end: h.end } : { open: false };
}

function slotsFor(ds, serviceId, ignoreNotice = false) {
  const s = db.settings;
  const svc = s.services.find(x => x.id === serviceId);
  if (!svc || !validDate(ds)) return [];
  const now = sydneyNow();
  const offset = dayNum(ds) - dayNum(now.date);
  if (!ignoreNotice && (offset < 0 || offset > s.bookingWindowDays)) return [];
  const h = hoursFor(ds);
  if (!h.open) return [];
  const taken = db.bookings.filter(b => b.date === ds)
    .map(b => [toMin(b.time), toMin(b.time) + b.minutes]);
  const out = [];
  for (let t = toMin(h.start); t + svc.minutes <= toMin(h.end); t += s.slotMinutes) {
    if (!ignoreNotice && dayNum(ds) * 1440 + t < now.abs + s.minNoticeHours * 60) continue;
    if (taken.some(([a, b]) => t < b && t + svc.minutes > a)) continue;
    out.push(toHHMM(t));
  }
  return out;
}

const PAY_LABELS = { card: 'Card / Apple Pay', payid: 'PayID', bank: 'Bank transfer', cash: 'Pay in person' };
const STRIPE_LINK = /^https:\/\/(buy|checkout)\.stripe\.com\/[A-Za-z0-9_\/-]+$/;
// Services that have a Stripe payment link set up.
function cardServices() {
  const p = db.settings.payment;
  if (!p.cardOn) return [];
  return db.settings.services.filter(s => STRIPE_LINK.test(p.cardLinks?.[s.id] || '')).map(s => s.id);
}
function payMethods(serviceId) {
  const p = db.settings.payment, out = [];
  const cs = cardServices();
  if (serviceId ? cs.includes(serviceId) : cs.length) out.push('card');
  if (p.payidOn) out.push('payid');
  if (p.bankOn) out.push('bank');
  if (p.inPersonOn || !out.length) out.push('cash');
  return out;
}
// What the customer sees after booking, for the method they picked.
function payInstructions(booking) {
  const p = db.settings.payment, method = booking.payMethod;
  if (method === 'card') return { method, url: p.cardLinks[booking.service] + '?client_reference_id=' + booking.ref };
  if (method === 'payid') return { method, payid: p.payid, name: p.payidName };
  if (method === 'bank') return { method, accountName: p.accountName, bsb: p.bsb, accountNumber: p.accountNumber };
  return { method: 'cash', note: p.inPersonNote };
}
// ---------- phone notifications (Web Push to the installed dashboard app) ----------
// The keys are made once and kept with the rest of the data, so there's nothing to set up.
function pushSetup() {
  if (!db.vapid) { db.vapid = webpush.generateVAPIDKeys(); save(); }
  db.pushSubs = db.pushSubs || [];
  webpush.setVapidDetails(SITE_URL || 'https://toilet-barberz.onrender.com', db.vapid.publicKey, db.vapid.privateKey);
}
async function pushAll(payload) {
  const subs = db.pushSubs || [];
  if (!subs.length) return 0;
  let sent = 0; const dead = [];
  await Promise.all(subs.map(s => webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 86400, urgency: 'high' })
    .then(() => { sent++; })
    .catch(e => { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.sub.endpoint); else console.error('Push failed:', e.statusCode || e.message); })));
  if (dead.length) { db.pushSubs = db.pushSubs.filter(s => !dead.includes(s.sub.endpoint)); save(); }
  return sent;
}
const shortWhen = b => new Date(b.date + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  + ' ' + (([h, m]) => `${h % 12 || 12}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`)(b.time.split(':').map(Number));

// Emails/texts for a new booking. alertBarber is false for bookings he added himself.
function sendBookingMessages(booking, alertBarber) {
  const biz = db.settings.business;
  if (alertBarber) pushAll({ title: `New booking: ${booking.name}`, tag: 'bk-' + booking.id,
    body: `${booking.serviceName} · ${shortWhen(booking)} · $${booking.price}${booking.notes ? '\n"' + booking.notes + '"' : ''}`,
    url: '/admin#bk-' + booking.id }).catch(() => {});
  notify.bookingMade(booking, { biz, pay: payInstructions(booking), siteUrl: SITE_URL, payLabel: PAY_LABELS[booking.payMethod],
    notifyEmail: alertBarber ? biz.notifyEmail : '' });
}

function makeRef() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let r;
  do { r = 'TB' + Array.from(crypto.randomBytes(4), b => A[b % A.length]).join(''); }
  while (db.bookings.some(b => b.ref === r));
  return r;
}

// ---------- reviews ----------
const publicReview = r => ({ name: r.name, stars: r.stars, text: r.text, verified: r.verified, date: r.created.slice(0, 10), reply: r.reply || '' });
function reviewSummary() {
  const shown = db.reviews.filter(r => r.approved);
  const avg = shown.length ? Math.round(shown.reduce((a, r) => a + r.stars, 0) / shown.length * 10) / 10 : 0;
  return { count: shown.length, avg, list: shown.slice(0, 60).map(publicReview) };
}
const reviewHits = new Map();   // ip -> recent submit times, to stop spam
function tooManyReviews(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now(), recent = (reviewHits.get(ip) || []).filter(t => now - t < 3600e3);
  recent.push(now); reviewHits.set(ip, recent);
  if (reviewHits.size > 5000) reviewHits.clear();
  return recent.length > 5;
}

// About an hour after each cut, email the customer asking for a review (once per booking).
// Free hosting sleeps when nobody visits, so this also runs whenever the site wakes up;
// bookings from the last 7 days that were missed get their email then.
let lastReviewCheck = 0;
function sendReviewEmails() {
  if (!notify.emailReady() || !SITE_URL) return;
  lastReviewCheck = Date.now();
  const now = sydneyNow();
  let changed = false;
  for (const b of db.bookings) {
    if (!b.email || b.reviewAsked) continue;
    const endAbs = dayNum(b.date) * 1440 + toMin(b.time) + b.minutes;
    if (endAbs + 60 > now.abs || endAbs < now.abs - 7 * 1440) continue;
    if (db.reviews.some(r => r.bookingId === b.id)) { b.reviewAsked = 'already reviewed'; changed = true; continue; }
    b.reviewAsked = new Date().toISOString(); changed = true;
    notify.askForReview(b, { biz: db.settings.business, siteUrl: SITE_URL });
  }
  if (changed) save();
}
setInterval(() => { if (db) sendReviewEmails(); }, 10 * 60e3).unref();

function publicInfo() {
  const s = db.settings, b = s.business;
  const now = sydneyNow();
  return {
    reviews: reviewSummary(),
    business: {
      name: b.name, tagline: b.tagline, phone: b.phone, tiktok: b.tiktok, tiktokUrl: b.tiktokUrl, notice: b.notice,
      location: b.showFullAddress ? b.address : b.suburb
    },
    services: s.services, hours: s.hours, today: now.date,
    payMethods: payMethods().map(id => ({ id, label: PAY_LABELS[id] })),
    cardServices: cardServices(),
    photos: db.photos.map(ph => ({ url: '/uploads/' + ph.file, caption: ph.caption })),
    bookingWindowDays: s.bookingWindowDays, blockedDates: s.blockedDates,
    specialDays: Object.fromEntries(Object.entries(s.specialDays).filter(([d]) => d >= now.date))
  };
}

// ---------- auth ----------
// Logins last 60 days (like an app) and survive server restarts.
// Only a hash of each login token is stored, never the token itself.
const SESSION_DAYS = 60;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const bearer = req => (req.headers.authorization || '').replace('Bearer ', '');
function authed(req) {
  const t = bearer(req); if (!t) return false;
  const exp = (db.sessions || {})[tokenHash(t)];
  return !!exp && exp > Date.now();
}
function newSession() {
  const t = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  db.sessions = Object.fromEntries(Object.entries(db.sessions || {}).filter(([, exp]) => exp > now));
  db.sessions[tokenHash(t)] = now + SESSION_DAYS * 864e5;
  save();
  return t;
}

// ---------- http helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json' };
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 50000) { reject(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad json')); } });
  });
}
function rawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin.html';
  let root = PUBLIC, rel = pathname;
  if (pathname.startsWith('/uploads/')) { root = UPLOADS; rel = pathname.slice('/uploads'.length); }
  const file = path.normalize(path.join(root, decodeURIComponent(rel)));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, async (err, data) => {
    if (err && root === UPLOADS && /^[a-f0-9]{16}\.(jpg|png|webp)$/.test(path.basename(file)))
      data = await fetchPhoto(path.basename(file)).catch(() => null);
    if (!data) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' };
    if (root === UPLOADS) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    res.writeHead(200, headers);
    res.end(data);
  });
}

// ---------- routes ----------
async function api(req, res, url) {
  const p = url.pathname, m = req.method;

  if (p === '/api/info' && m === 'GET') return send(res, 200, publicInfo());

  if (p === '/api/slots' && m === 'GET')
    return send(res, 200, { slots: slotsFor(url.searchParams.get('date'), url.searchParams.get('service')) });

  if (p === '/api/book' && m === 'POST') {
    const b = await body(req);
    const svc = db.settings.services.find(x => x.id === b.service);
    const name = clean(b.name, 60), phone = clean(b.phone, 20), social = clean(b.social, 40), notes = clean(b.notes, 300);
    const email = clean(b.email, 100).toLowerCase();
    if (!svc) return send(res, 400, { error: 'Pick a service.' });
    if (!name) return send(res, 400, { error: 'Enter your name.' });
    if (!phone && !social && !email) return send(res, 400, { error: 'Leave a phone number, email or your TikTok/Insta so he can reach you.' });
    if (phone && !/^[0-9 +()-]{8,20}$/.test(phone)) return send(res, 400, { error: 'That phone number doesn\'t look right.' });
    if (email && !notify.validEmail(email)) return send(res, 400, { error: 'That email doesn\'t look right.' });
    if (!payMethods(svc.id).includes(b.payMethod)) return send(res, 400, { error: 'Pick how you want to pay.' });
    if (!slotsFor(b.date, svc.id).includes(b.time)) return send(res, 409, { error: 'Sorry, that time was just taken. Pick another one.' });
    const booking = { id: crypto.randomBytes(6).toString('hex'), ref: makeRef(), date: b.date, time: b.time, service: svc.id,
      serviceName: svc.name, price: svc.price, minutes: svc.minutes, name, phone, email, social, notes,
      payMethod: b.payMethod, paid: false, barberNote: '',
      created: new Date().toISOString(), source: 'website' };
    db.bookings.push(booking); save();
    console.log(`NEW BOOKING ${booking.ref}: ${booking.date} ${booking.time} ${svc.name} (${PAY_LABELS[b.payMethod]})`);
    sendBookingMessages(booking, true);
    return send(res, 200, { booking, address: db.settings.business.address, pay: payInstructions(booking),
      calendar: { ics: `/api/calendar/${booking.id}.ics`, google: notify.googleCalUrl(booking, db.settings.business) },
      emailed: !!(email && notify.emailReady()) });
  }

  if (p === '/api/review' && m === 'POST') {
    if (tooManyReviews(req)) return send(res, 429, { error: 'Too many reviews from here. Try again later.' });
    const r = await body(req);
    const name = clean(r.name, 40), text = clean(r.text, 600), stars = Math.round(Number(r.stars));
    const ref = clean(r.ref, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!(stars >= 1 && stars <= 5)) return send(res, 400, { error: 'Tap the stars to give a rating.' });
    if (!name) return send(res, 400, { error: 'Enter your name (first name is fine).' });
    if (text.length < 3) return send(res, 400, { error: 'Write a few words about your cut.' });
    if (/https?:\/\/|www\./i.test(text + name)) return send(res, 400, { error: 'Please leave links out of your review.' });
    // Every review goes on the website straight away; the barber can hide or delete it after.
    // The "how was your cut?" email link quietly carries the booking ref, which earns a
    // "Verified booking" tag. A bad or missing ref is simply ignored.
    let verified = false, bookingId = null;
    const bk = ref && db.bookings.find(b => b.ref === ref);
    if (bk && bk.date <= sydneyNow().date && !db.reviews.some(x => x.bookingId === bk.id)) { verified = true; bookingId = bk.id; }
    const review = { id: crypto.randomBytes(6).toString('hex'), name, stars, text, ref: verified ? ref : '', bookingId, verified,
      approved: true, reply: '', created: new Date().toISOString() };
    db.reviews.unshift(review); save();
    pushAll({ title: `New review: ${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}`, tag: 'rv-' + review.id,
      body: `${name}: "${text.slice(0, 120)}"`, url: '/admin#reviews' }).catch(() => {});
    return send(res, 200, { posted: true, reviews: reviewSummary() });
  }

  // Add-to-calendar file for a booking. The id is random and only given to the person who booked.
  const cal = p.match(/^\/api\/calendar\/([a-f0-9]{12})\.ics$/);
  if (cal && m === 'GET') {
    const bk = db.bookings.find(x => x.id === cal[1]);
    if (!bk) return send(res, 404, { error: 'Booking not found.' });
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="toilet-barberz-booking.ics"' });
    return res.end(notify.makeIcs(bk, db.settings.business));
  }

  // --- admin ---
  // On a public server, set SETUP_CODE so only someone who knows it can create the first password.
  const SETUP_CODE = process.env.SETUP_CODE || '';
  if (p === '/api/admin/status' && m === 'GET') return send(res, 200, { setup: !!db.admin, authed: !!authed(req), needsCode: !db.admin && !!SETUP_CODE });

  if (p === '/api/admin/setup' && m === 'POST') {
    if (db.admin) return send(res, 403, { error: 'Already set up.' });
    const { password, code } = await body(req);
    if (SETUP_CODE) {
      await sleep(400);
      const a = Buffer.from(String(code || '')), b = Buffer.from(SETUP_CODE);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return send(res, 403, { error: 'Wrong setup code.' });
    }
    if (!password || password.length < 6) return send(res, 400, { error: 'Use at least 6 characters.' });
    const salt = crypto.randomBytes(16).toString('hex');
    db.admin = { salt, hash: hashPw(password, salt) }; save();
    return send(res, 200, { token: newSession() });
  }

  if (p === '/api/admin/login' && m === 'POST') {
    const { password } = await body(req);
    await sleep(400);
    if (!db.admin || !password) return send(res, 401, { error: 'Wrong password.' });
    const ok = crypto.timingSafeEqual(Buffer.from(hashPw(password, db.admin.salt), 'hex'), Buffer.from(db.admin.hash, 'hex'));
    if (!ok) return send(res, 401, { error: 'Wrong password.' });
    return send(res, 200, { token: newSession() });
  }

  if (p.startsWith('/api/admin/')) {
    if (!authed(req)) return send(res, 401, { error: 'Please log in.' });

    if (p === '/api/admin/data' && m === 'GET') {
      const now = sydneyNow();
      const bookings = [...db.bookings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      return send(res, 200, { settings: db.settings, bookings, photos: db.photos, reviews: db.reviews, today: now.date, nowMin: now.abs % 1440,
        messaging: { email: notify.emailReady(), sms: notify.smsReady() } });
    }

    if (p === '/api/admin/settings' && m === 'PUT') {
      const s = await body(req);
      const cur = db.settings;
      const biz = s.business || {};
      for (const k of ['name', 'tagline', 'phone', 'tiktok', 'suburb', 'address', 'notice'])
        if (k in biz) cur.business[k] = clean(biz[k], 200).replace(/^@/, k === 'tiktok' ? '' : '@');
      if ('tiktokUrl' in biz) {
        const u = clean(biz.tiktokUrl, 300);
        if (u && !/^https:\/\/([a-z0-9-]+\.)*tiktok\.com\//i.test(u)) return send(res, 400, { error: 'The TikTok link should start with https://www.tiktok.com/ or https://vm.tiktok.com/' });
        cur.business.tiktokUrl = u;
      }
      if ('showFullAddress' in biz) cur.business.showFullAddress = !!biz.showFullAddress;
      if ('notifyEmail' in biz) {
        const e = clean(biz.notifyEmail, 100).toLowerCase();
        if (e && !notify.validEmail(e)) return send(res, 400, { error: 'The email for new-booking alerts doesn\'t look right.' });
        cur.business.notifyEmail = e;
      }
      if (Array.isArray(s.services)) {
        // New services arrive without an id; give them one. Blank rows are ignored.
        const list = s.services.filter(x => x && clean(x.name, 60)).slice(0, 20).map(x => ({
          id: /^[a-z0-9-]{1,30}$/.test(x.id || '') ? x.id : 'svc-' + crypto.randomBytes(3).toString('hex'),
          name: clean(x.name, 60), desc: clean(x.desc, 200),
          price: Math.max(0, Math.round(Number(x.price) || 0)), minutes: Math.min(480, Math.max(10, Number(x.minutes) || 30))
        }));
        if (!list.length) return send(res, 400, { error: 'You need at least one service.' });
        cur.services = list;
      }
      if (s.hours) for (const d of DAYS) {
        const h = s.hours[d]; if (!h) continue;
        if (validTime(h.start) && validTime(h.end) && toMin(h.end) > toMin(h.start))
          cur.hours[d] = { open: !!h.open, start: h.start, end: h.end };
        else if (!h.open) cur.hours[d].open = false;
        else return send(res, 400, { error: `Check the hours for ${d.toUpperCase()} — closing must be after opening.` });
      }
      if (s.slotMinutes) cur.slotMinutes = [10, 15, 20, 30, 45, 60].includes(+s.slotMinutes) ? +s.slotMinutes : 30;
      if (s.bookingWindowDays) cur.bookingWindowDays = Math.min(90, Math.max(1, +s.bookingWindowDays || 21));
      if (s.minNoticeHours !== undefined) cur.minNoticeHours = Math.min(72, Math.max(0, +s.minNoticeHours || 0));
      if (s.payment) {
        const p = s.payment, cp = cur.payment;
        for (const k of ['payidOn', 'bankOn', 'inPersonOn', 'cardOn']) if (k in p) cp[k] = !!p[k];
        if (p.cardLinks && typeof p.cardLinks === 'object') {
          const links = {};
          for (const s of cur.services) {
            const u = clean(p.cardLinks[s.id], 300).replace(/[?#].*$/, '');
            if (!u) continue;
            if (!STRIPE_LINK.test(u)) return send(res, 400, { error: `The Stripe link for "${s.name}" should start with https://buy.stripe.com/` });
            links[s.id] = u;
          }
          cp.cardLinks = links;
        }
        for (const k of ['payid', 'payidName', 'accountName', 'bsb', 'accountNumber', 'inPersonNote']) if (k in p) cp[k] = clean(p[k], 120);
        if (!cp.payidOn && !cp.bankOn && !cp.inPersonOn) cp.inPersonOn = true;
      }
      if (Array.isArray(s.blockedDates)) cur.blockedDates = [...new Set(s.blockedDates.filter(validDate))].sort();
      if (s.specialDays && typeof s.specialDays === 'object') {
        const out = {};
        for (const [d, v] of Object.entries(s.specialDays).sort().slice(-300)) {
          if (!validDate(d) || !v) continue;
          if (!validTime(v.start) || !validTime(v.end) || toMin(v.end) <= toMin(v.start))
            return send(res, 400, { error: `Check the times for ${d}: "until" must be after "from".` });
          out[d] = { start: v.start, end: v.end };
        }
        cur.specialDays = out;
        // A date can't be both blocked and specially open: the newer choice wins in the dashboard,
        // so drop any block on a date that now has its own hours.
        cur.blockedDates = cur.blockedDates.filter(d => !out[d]);
      }
      save();
      return send(res, 200, { settings: cur });
    }

    if (p === '/api/admin/bookings' && m === 'POST') {
      const b = await body(req);
      const svc = db.settings.services.find(x => x.id === b.service);
      if (!svc || !validDate(b.date) || !validTime(b.time) || !clean(b.name, 60))
        return send(res, 400, { error: 'Fill in name, service, date and time.' });
      const start = toMin(b.time);
      const clash = db.bookings.find(x => x.date === b.date && start < toMin(x.time) + x.minutes && start + svc.minutes > toMin(x.time));
      if (clash && !b.force) return send(res, 409, { error: `Clashes with ${clash.name} at ${clash.time}.`, clash: true });
      const booking = { id: crypto.randomBytes(6).toString('hex'), ref: makeRef(), date: b.date, time: b.time, service: svc.id,
        serviceName: svc.name, price: svc.price, minutes: svc.minutes, name: clean(b.name, 60),
        phone: clean(b.phone, 20), email: notify.validEmail(clean(b.email, 100)) ? clean(b.email, 100).toLowerCase() : '',
        social: clean(b.social, 40), notes: clean(b.notes, 300),
        payMethod: PAY_LABELS[b.payMethod] ? b.payMethod : 'cash', paid: !!b.paid, barberNote: '',
        created: new Date().toISOString(), source: 'manual' };
      db.bookings.push(booking); save();
      sendBookingMessages(booking, false);
      return send(res, 200, { booking });
    }

    const one = p.match(/^\/api\/admin\/bookings\/([a-f0-9]+)$/);
    if (one && m === 'DELETE') {
      const gone = db.bookings.find(b => b.id === one[1]);
      db.bookings = db.bookings.filter(b => b.id !== one[1]); save();
      // Tell the customer, but only for bookings that haven't happened yet.
      if (gone && gone.date >= sydneyNow().date && url.searchParams.get('notify') !== '0')
        notify.bookingCancelled(gone, { biz: db.settings.business });
      return send(res, 200, { ok: true });
    }
    if (one && m === 'PATCH') {
      const b = db.bookings.find(x => x.id === one[1]);
      if (!b) return send(res, 404, { error: 'Booking not found.' });
      const u = await body(req);
      if ('paid' in u) { b.paid = !!u.paid; b.paidAt = b.paid ? new Date().toISOString() : null; }
      if ('barberNote' in u) b.barberNote = clean(u.barberNote, 500);
      if ('payMethod' in u && PAY_LABELS[u.payMethod]) b.payMethod = u.payMethod;
      save();
      return send(res, 200, { booking: b });
    }

    // --- photos ---
    if (p === '/api/admin/photos' && m === 'POST') {
      if (db.photos.length >= MAX_PHOTOS) return send(res, 400, { error: `You can have up to ${MAX_PHOTOS} photos. Delete some first.` });
      let buf;
      try { buf = await rawBody(req, MAX_PHOTO_BYTES); } catch { return send(res, 413, { error: 'That photo is too big (max 8 MB).' }); }
      const ext = imageExt(buf);
      if (!ext) return send(res, 400, { error: 'That file isn\'t a photo (use JPG, PNG or WebP).' });
      const id = crypto.randomBytes(8).toString('hex'), file = id + ext;
      try { await putPhoto(file, buf, MIME[ext]); } catch { return send(res, 502, { error: 'Couldn\'t save that photo online. Try again.' }); }
      fs.writeFileSync(path.join(UPLOADS, file), buf);
      const photo = { id, file, caption: clean(url.searchParams.get('caption'), 80), created: new Date().toISOString() };
      db.photos.unshift(photo); save();
      return send(res, 200, { photo });
    }
    if (p === '/api/admin/photos' && m === 'GET') return send(res, 200, { photos: db.photos });
    if (p === '/api/admin/photos/order' && m === 'PUT') {
      const { ids } = await body(req);
      if (!Array.isArray(ids)) return send(res, 400, { error: 'Bad order.' });
      const byId = new Map(db.photos.map(ph => [ph.id, ph]));
      const ordered = ids.map(i => byId.get(i)).filter(Boolean);
      db.photos = [...ordered, ...db.photos.filter(ph => !ids.includes(ph.id))]; save();
      return send(res, 200, { photos: db.photos });
    }
    const ph = p.match(/^\/api\/admin\/photos\/([a-f0-9]{16})$/);
    if (ph && m === 'PATCH') {
      const photo = db.photos.find(x => x.id === ph[1]);
      if (!photo) return send(res, 404, { error: 'Photo not found.' });
      const u = await body(req);
      if ('caption' in u) photo.caption = clean(u.caption, 80);
      save(); return send(res, 200, { photo });
    }
    if (ph && m === 'DELETE') {
      const photo = db.photos.find(x => x.id === ph[1]);
      if (photo) { fs.rm(path.join(UPLOADS, photo.file), { force: true }, () => {}); dropPhoto(photo.file); db.photos = db.photos.filter(x => x !== photo); save(); }
      return send(res, 200, { ok: true });
    }

    // --- reviews ---
    const rv = p.match(/^\/api\/admin\/reviews\/([a-f0-9]{12})$/);
    if (rv && m === 'PATCH') {
      const r = db.reviews.find(x => x.id === rv[1]);
      if (!r) return send(res, 404, { error: 'Review not found.' });
      const u = await body(req);
      if ('approved' in u) r.approved = !!u.approved;
      if ('reply' in u) r.reply = clean(u.reply, 400);
      save(); return send(res, 200, { review: r });
    }
    if (rv && m === 'DELETE') {
      db.reviews = db.reviews.filter(x => x.id !== rv[1]); save();
      return send(res, 200, { ok: true });
    }

    // --- phone notifications ---
    if (p === '/api/admin/push' && m === 'GET')
      return send(res, 200, { publicKey: db.vapid.publicKey, devices: db.pushSubs.length });
    if (p === '/api/admin/push' && m === 'POST') {
      const { subscription, device } = await body(req);
      if (!subscription || typeof subscription.endpoint !== 'string' || !/^https:\/\//.test(subscription.endpoint) || !subscription.keys?.p256dh || !subscription.keys?.auth)
        return send(res, 400, { error: 'That phone didn\'t give a valid notification address.' });
      const sub = { endpoint: subscription.endpoint, keys: { p256dh: String(subscription.keys.p256dh), auth: String(subscription.keys.auth) } };
      db.pushSubs = db.pushSubs.filter(s => s.sub.endpoint !== sub.endpoint).slice(-19);
      db.pushSubs.push({ sub, device: clean(device, 60), added: new Date().toISOString() }); save();
      return send(res, 200, { devices: db.pushSubs.length });
    }
    if (p === '/api/admin/push' && m === 'DELETE') {
      const { endpoint } = await body(req);
      db.pushSubs = db.pushSubs.filter(s => s.sub.endpoint !== endpoint); save();
      return send(res, 200, { devices: db.pushSubs.length });
    }
    if (p === '/api/admin/push/test' && m === 'POST') {
      const sent = await pushAll({ title: 'Notifications are on ✂️', body: 'You\'ll get one of these for every new booking.', tag: 'test', url: '/admin' });
      return send(res, 200, { sent });
    }

    if (p === '/api/admin/logout' && m === 'POST') {
      delete db.sessions[tokenHash(bearer(req))]; save();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/admin/password' && m === 'PUT') {
      const { password } = await body(req);
      if (!password || password.length < 6) return send(res, 400, { error: 'Use at least 6 characters.' });
      const salt = crypto.randomBytes(16).toString('hex');
      db.admin = { salt, hash: hashPw(password, salt) };
      // log out every other phone/computer, keep this one
      const mine = tokenHash(bearer(req));
      db.sessions = { [mine]: db.sessions[mine] };
      save();
      return send(res, 200, { ok: true });
    }
  }
  send(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (Date.now() - lastReviewCheck > 5 * 60e3) { try { sendReviewEmails(); } catch (e) { console.error('Review emails:', e.message); } }
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else serveStatic(req, res, url.pathname);
  } catch (e) {
    send(res, 400, { error: 'Something went wrong. Try again.' });
  }
});

(async () => {
  if (cloud) {
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SB_URL)) console.warn('SUPABASE_URL should look like https://xxxx.supabase.co');
    for (let tries = 1; ; tries++) {
      try { await cloudStart(); break; }
      catch (e) { console.error(e.message); if (tries >= 5) process.exit(1); await sleep(3000 * tries); }
    }
  } else console.log('Saving to this computer only (no Supabase settings).');
  db = load();
  if (!fs.existsSync(DATA_FILE)) save();
  pushSetup();
  server.listen(PORT, () => console.log(`Toilet Barberz running → http://localhost:${PORT}  (admin: /admin)`));
})();

// When the host stops the server (e.g. a free plan going to sleep), finish any cloud save first.
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => {
  server.close();
  await Promise.race([flushCloud(), sleep(8000)]);
  process.exit(0);
});
