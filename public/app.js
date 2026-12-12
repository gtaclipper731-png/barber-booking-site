const $ = s => document.querySelector(s);
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = t => { let [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return `${h}:${String(m).padStart(2, '0')}${ap}`; };
const asDate = ds => { const [y, m, d] = ds.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (ds, n) => new Date(asDate(ds).getTime() + n * 864e5).toISOString().slice(0, 10);
const fmtDate = ds => asDate(ds).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

let info, pick = { service: null, date: null, time: null, payMethod: null };

// Set when someone arrives from the "how was your cut?" email; sent quietly with their review.
const reviewRef = (new URLSearchParams(location.search).get('review') || '').toUpperCase().slice(0, 12);
async function init() {
  $('#year').textContent = new Date().getFullYear();
  info = await fetch('/api/info').then(r => r.json());
  const b = info.business;

  $('#tagline').textContent = b.tagline;
  if (b.notice) { $('#notice').textContent = b.notice; $('#notice').hidden = false; }
  const tt = b.tiktokUrl || 'https://www.tiktok.com/@' + encodeURIComponent(b.tiktok);
  $('#heroPrices').innerHTML = info.services.map(s =>
    `<div class="hc-row"><span>${esc(s.name)}</span><b>$${esc(s.price)}</b></div>`).join('');
  $('#mobileBarBtn').textContent = `Book a cut · from $${Math.min(...info.services.map(s => s.price))}`;
  $('#tiktokCuts').href = tt;
  renderGallery();
  if (location.hash === '#cuts' && !$('#cuts').hidden) $('#cuts').scrollIntoView();
  renderReviews();
  // Link from the "how was your cut?" email: /?review=TB4K7X#reviews
  if (reviewRef) { openReviewForm(); $('#reviews').scrollIntoView(); }
  for (const id of ['#tiktokHero', '#tiktokLink', '#doneTiktok']) $(id).href = tt;
  $('#tiktokLink').textContent = 'TikTok: @' + b.tiktok;
  $('#doneTiktok').textContent = '@' + b.tiktok;
  if (b.phone) {
    $('#phoneLine').hidden = false;
    $('#phoneLink').textContent = 'Call / text: ' + b.phone;
    $('#phoneLink').href = 'tel:' + b.phone.replace(/[^0-9+]/g, '');
  }
  $('#location').textContent = b.location;
  $('#locNote').hidden = /\d/.test(b.location.split(' ')[0]); // hide note if full street address shown
  $('#map').src = 'https://maps.google.com/maps?q=' + encodeURIComponent(b.location) + '&z=15&output=embed';

  // price cards
  $('#serviceCards').innerHTML = info.services.map((s, i) => `
    <div class="card ${i === 0 ? 'hot' : ''}">
      <div class="price">$${esc(s.price)}</div>
      <div class="name">${esc(s.name)}</div>
      <div class="desc">${esc(s.desc)}</div>
      <div class="dur">about ${s.minutes >= 60 ? (s.minutes / 60) + ' hr' + (s.minutes > 60 ? 's' : '') : s.minutes + ' min'}</div>
    </div>`).join('');

  // hours table
  const todayKey = DAYS[asDate(info.today).getUTCDay()];
  $('#hours').innerHTML = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(d => {
    const h = info.hours[d];
    return `<tr class="${d === todayKey ? 'today' : ''}"><td>${DAY_NAMES[d]}</td><td>${h.open ? fmtTime(h.start) + ' – ' + fmtTime(h.end) : 'Closed'}</td></tr>`;
  }).join('') + Object.keys(info.specialDays || {}).sort()
    .filter(ds => ds <= addDays(info.today, 14) && !info.blockedDates.includes(ds))
    .map(ds => { const sp = info.specialDays[ds];
      return `<tr class="special"><td>${asDate(ds).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</td><td>${fmtTime(sp.start)} – ${fmtTime(sp.end)}</td></tr>`; }).join('');

  // booking: services
  $('#serviceChoices').innerHTML = info.services.map(s =>
    `<button type="button" class="choice" data-id="${esc(s.id)}"><b>${esc(s.name)}</b><small>$${esc(s.price)}</small></button>`).join('');
  $('#serviceChoices').onclick = e => {
    const btn = e.target.closest('.choice'); if (!btn) return;
    pick.service = btn.dataset.id; pick.time = null;
    document.querySelectorAll('#serviceChoices .choice').forEach(x => x.classList.toggle('on', x === btn));
    renderPayChoices(); loadTimes(); update();
  };

  // booking: days
  let html = '';
  for (let i = 0; i <= info.bookingWindowDays; i++) {
    const ds = addDays(info.today, i), d = asDate(ds), key = DAYS[d.getUTCDay()];
    const closed = info.blockedDates.includes(ds) || !(info.specialDays?.[ds] || info.hours[key].open);
    html += `<button type="button" class="day" data-date="${ds}" ${closed ? 'disabled title="Closed"' : ''}>
      <div class="dow">${i === 0 ? 'Today' : i === 1 ? 'Tmrw' : key}</div>
      <div class="dnum">${d.getUTCDate()}</div>
      <div class="mon">${d.toLocaleDateString('en-AU', { month: 'short', timeZone: 'UTC' })}</div></button>`;
  }
  $('#days').innerHTML = html;
  $('#days').onclick = e => {
    const btn = e.target.closest('.day'); if (!btn || btn.disabled) return;
    pick.date = btn.dataset.date; pick.time = null;
    document.querySelectorAll('.day').forEach(x => x.classList.toggle('on', x === btn));
    loadTimes(); update();
  };

  $('#times').onclick = e => {
    const btn = e.target.closest('.time'); if (!btn) return;
    pick.time = btn.dataset.time;
    document.querySelectorAll('.time').forEach(x => x.classList.toggle('on', x === btn));
    update();
  };

  // notes for the barber: quick-pick chips add text to the box
  const notes = $('#bookForm').notes;
  $('#quickNotes').onclick = e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const txt = btn.textContent;
    let parts = notes.value.split(',').map(s => s.trim()).filter(Boolean);
    parts = parts.includes(txt) ? parts.filter(p => p !== txt) : [...parts, txt];
    notes.value = parts.join(', ').slice(0, 300);
    syncChips(); update();
  };
  notes.addEventListener('input', syncChips);

  // payment choices
  renderPayChoices();
  $('#payChoices').onclick = e => {
    const btn = e.target.closest('.choice'); if (!btn) return;
    pick.payMethod = btn.dataset.pay;
    document.querySelectorAll('#payChoices .choice').forEach(x => x.classList.toggle('on', x === btn));
    update();
  };
  $('#payList').textContent = info.payMethods.map(p => p.label).join(' · ');

  // ---- phone helpers ----
  // after each pick, slide the next step into view so people don't have to hunt for it
  const isPhone = () => innerWidth < 700;
  const steps = [...document.querySelectorAll('#bookForm .step')];
  const goStep = i => { if (isPhone() && steps[i]) setTimeout(() => steps[i].scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); };
  $('#serviceChoices').addEventListener('click', e => { if (e.target.closest('.choice') && !pick.date) goStep(1); else if (e.target.closest('.choice')) goStep(2); });
  $('#days').addEventListener('click', e => { const d = e.target.closest('.day'); if (d && !d.disabled) goStep(2); });
  $('#times').addEventListener('click', e => { if (e.target.closest('.time')) goStep(3); });
  // hide the sticky "Book" bar while the booking form is on screen
  const bar = $('#mobileBar');
  new IntersectionObserver(([en]) => bar.classList.toggle('away', en.isIntersecting), { threshold: 0.05 }).observe($('#book'));

  $('#bookForm').oninput = update;
  $('#bookForm').onsubmit = submit;
  $('#payBox').onclick = e => {
    const c = e.target.closest('.copy'); if (!c) return;
    navigator.clipboard?.writeText(c.dataset.copy);
    c.textContent = 'Copied!'; setTimeout(() => c.textContent = 'Copy', 1200);
  };
  $('#again').onclick = () => { $('#done').hidden = true; $('#bookForm').hidden = false; pick.time = null; loadTimes(); update(); };
}

function syncChips() {
  const parts = $('#bookForm').notes.value.split(',').map(s => s.trim());
  document.querySelectorAll('#quickNotes button').forEach(b => b.classList.toggle('on', parts.includes(b.textContent)));
  $('#noteCount').textContent = $('#bookForm').notes.value.length;
}

// ---------- reviews ----------
let rvAll = false, rvStars = 0;
const starStr = n => '★'.repeat(n) + '☆'.repeat(5 - n);
function renderReviews() {
  const r = info.reviews || { count: 0, avg: 0, list: [] };
  $('#rvSummary').innerHTML = r.count
    ? `<span class="stars">${starStr(Math.round(r.avg))}</span> <b>${r.avg.toFixed(1)}</b> from ${r.count} review${r.count === 1 ? '' : 's'}`
    : 'No reviews yet. Had a cut? Be the first.';
  const LIMIT = 6, list = rvAll ? r.list : r.list.slice(0, LIMIT);
  $('#rvList').innerHTML = list.map(x => `
    <article class="rv">
      <div class="rv-top"><span class="stars" aria-label="${x.stars} out of 5">${starStr(x.stars)}</span>
        <span class="muted">${asDate(x.date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</span></div>
      <p>${esc(x.text)}</p>
      <div class="rv-name">${esc(x.name)}${x.verified ? ' <span class="rv-ok" title="Booked through this site">✓ Verified booking</span>' : ''}</div>
      ${x.reply ? `<div class="rv-reply"><b>Reply from Toilet Barberz:</b> ${esc(x.reply)}</div>` : ''}
    </article>`).join('');
  $('#rvMore').hidden = rvAll || r.list.length <= LIMIT;
}
$('#rvMore').onclick = () => { rvAll = true; renderReviews(); };
function setStars(n) { rvStars = n; document.querySelectorAll('#starsPick button').forEach(b => b.classList.toggle('on', +b.dataset.s <= n)); }
function openReviewForm() { $('#rvForm').hidden = false; $('#rvOpen').hidden = true; $('#rvThanks').hidden = true; }
$('#rvOpen').onclick = () => { openReviewForm(); $('#rvForm').name.focus(); };
$('#rvCancel').onclick = () => { $('#rvForm').hidden = true; $('#rvOpen').hidden = false; $('#rvError').textContent = ''; };
$('#starsPick').onclick = e => { const b = e.target.closest('button'); if (b) setStars(+b.dataset.s); };
$('#rvForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  $('#rvError').textContent = '';
  $('#rvSend').disabled = true; $('#rvSend').textContent = 'Posting…';
  try {
    const r = await fetch('/api/review', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stars: rvStars, name: f.name.value, ref: reviewRef || '', text: f.text.value }) });
    const data = await r.json();
    if (!r.ok) { $('#rvError').textContent = data.error; return; }
    info.reviews = data.reviews; renderReviews();
    f.reset(); setStars(0); f.hidden = true; $('#rvOpen').hidden = false;
    $('#rvThanks').textContent = 'Thanks! Your review is up. 🙌';
    $('#rvThanks').hidden = false;
    history.replaceState(null, '', location.pathname + '#reviews');
  } catch { $('#rvError').textContent = 'Couldn\'t connect. Check your internet and try again.'; }
  finally { $('#rvSend').disabled = false; $('#rvSend').textContent = 'Post review'; }
};

// ---------- photo gallery ----------
let showAll = false, lbIndex = 0;
function renderGallery() {
  const photos = info.photos || [];
  $('#cuts').hidden = !photos.length; $('#navCuts').hidden = !photos.length;
  if (!photos.length) return;
  const LIMIT = innerWidth < 700 ? 6 : 8;
  const list = showAll ? photos : photos.slice(0, LIMIT);
  $('#gallery').innerHTML = list.map((p, i) => `
    <button type="button" data-i="${i}"><img src="${esc(p.url)}" alt="${esc(p.caption || 'Haircut by Toilet Barberz')}" loading="lazy">
    ${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}</button>`).join('')
    + (!showAll && photos.length > LIMIT ? `<button type="button" class="more" data-more>See all ${photos.length}</button>` : '');
}
function openLightbox(i) {
  const photos = info.photos; lbIndex = (i + photos.length) % photos.length;
  $('#lbImg').src = photos[lbIndex].url; $('#lbImg').alt = photos[lbIndex].caption || '';
  $('#lbCap').textContent = photos[lbIndex].caption || '';
  $('#lightbox').hidden = false; document.body.style.overflow = 'hidden';
}
function closeLightbox() { $('#lightbox').hidden = true; document.body.style.overflow = ''; }
$('#gallery').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if ('more' in b.dataset) { showAll = true; renderGallery(); return; }
  openLightbox(+b.dataset.i);
};
$('#lightbox').onclick = e => {
  if (e.target.closest('.lb-prev')) openLightbox(lbIndex - 1);
  else if (e.target.closest('.lb-next')) openLightbox(lbIndex + 1);
  else if (e.target.closest('.lb-close') || e.target === $('#lightbox')) closeLightbox();
};
document.addEventListener('keydown', e => {
  if ($('#lightbox').hidden) return;
  if (e.key === 'Escape') closeLightbox();
  if (e.key === 'ArrowLeft') openLightbox(lbIndex - 1);
  if (e.key === 'ArrowRight') openLightbox(lbIndex + 1);
});
// swipe left/right on phones
let touchX = null;
$('#lightbox').addEventListener('touchstart', e => { touchX = e.touches[0].clientX; }, { passive: true });
$('#lightbox').addEventListener('touchend', e => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX; touchX = null;
  if (Math.abs(dx) > 50) openLightbox(lbIndex + (dx < 0 ? 1 : -1));
});

// Card / Apple Pay only shows for services that have a Stripe link set up.
const PAY_SUB = { card: 'Apple Pay, Google Pay or card', payid: 'Instant from your bank app', bank: 'BSB + account number', cash: 'Pay on the day' };
function renderPayChoices() {
  const methods = info.payMethods.filter(p => p.id !== 'card' || !pick.service || info.cardServices.includes(pick.service));
  if (!methods.some(p => p.id === pick.payMethod)) pick.payMethod = null;
  $('#payChoices').innerHTML = methods.map(p =>
    `<button type="button" class="choice ${p.id === pick.payMethod ? 'on' : ''}" data-pay="${p.id}"><b>${esc(p.label)}</b><small>${PAY_SUB[p.id]}</small></button>`).join('');
}

function payBoxHTML(pay, b) {
  if (pay.method === 'card') return `<h4>Pay by card or Apple Pay</h4>
      <div class="payrow"><span>Amount</span><b>$${esc(b.price)}</b></div>
      <a class="btn btn-wide" href="${esc(pay.url)}" target="_blank" rel="noopener">Pay $${esc(b.price)} now</a>
      <p>Secure checkout by Stripe. Apple Pay shows up automatically on iPhone. You can also pay later using this button, as long as it's before your appointment.</p>`;
  const row = (label, val) => `<div class="payrow"><span>${label}</span><div><b>${esc(val)}</b><button type="button" class="copy" data-copy="${esc(val)}">Copy</button></div></div>`;
  const ref = row('Reference', b.ref);
  const amt = `<div class="payrow"><span>Amount</span><b>$${esc(b.price)}</b></div>`;
  if (pay.method === 'payid') {
    if (!pay.payid) return `<h4>PayID</h4>${amt}${ref}<p>He'll message you his PayID. Use the reference so he knows it's you.</p>`;
    return `<h4>Pay by PayID</h4>${row('PayID', pay.payid)}${pay.name ? `<div class="payrow"><span>Name</span><b>${esc(pay.name)}</b></div>` : ''}${amt}${ref}
      <p>Open your banking app → Pay → PayID. Put the reference in the description.</p>`;
  }
  if (pay.method === 'bank') {
    if (!pay.bsb || !pay.accountNumber) return `<h4>Bank transfer</h4>${amt}${ref}<p>He'll message you his bank details. Use the reference so he knows it's you.</p>`;
    return `<h4>Pay by bank transfer</h4>${pay.accountName ? `<div class="payrow"><span>Account name</span><b>${esc(pay.accountName)}</b></div>` : ''}
      ${row('BSB', pay.bsb)}${row('Account no.', pay.accountNumber)}${amt}${ref}
      <p>Transfers can take up to a day, so pay before your appointment. Put the reference in the description.</p>`;
  }
  return `<h4>Pay in person</h4>${amt}<p>${esc(pay.note || 'Pay on the day.')}</p>`;
}

async function loadTimes() {
  const box = $('#times');
  if (!pick.service || !pick.date) { box.innerHTML = `<p class="muted">${!pick.service ? 'Choose what you\'re getting first.' : 'Choose a day first.'}</p>`; return; }
  box.innerHTML = '<p class="muted">Loading times…</p>';
  const { slots } = await fetch(`/api/slots?date=${pick.date}&service=${encodeURIComponent(pick.service)}`).then(r => r.json());
  box.innerHTML = slots.length
    ? slots.map(t => `<button type="button" class="time ${t === pick.time ? 'on' : ''}" data-time="${t}">${fmtTime(t)}</button>`).join('')
    : '<p class="muted">No times left this day. Try another day.</p>';
}

function update() {
  const f = $('#bookForm');
  const svc = info.services.find(s => s.id === pick.service);
  const ready = svc && pick.date && pick.time && pick.payMethod && f.name.value.trim() && (f.phone.value.trim() || f.email.value.trim() || f.social.value.trim());
  $('#bookBtn').disabled = !ready;
  $('#noteCount').textContent = f.notes.value.length;
  const sum = $('#summary');
  if (svc && pick.date && pick.time) {
    const pm = info.payMethods.find(p => p.id === pick.payMethod);
    sum.innerHTML = `<b>${esc(svc.name)}</b> · ${fmtDate(pick.date)} at ${fmtTime(pick.time)} · <b>$${esc(svc.price)}</b>${pm ? ' · ' + esc(pm.label) : ''}`;
    sum.classList.add('show');
  } else sum.classList.remove('show');
}

async function submit(e) {
  e.preventDefault();
  const f = e.target;
  $('#bookError').textContent = '';
  $('#bookBtn').disabled = true; $('#bookBtn').textContent = 'Booking…';
  try {
    const r = await fetch('/api/book', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pick, name: f.name.value, phone: f.phone.value, email: f.email.value, social: f.social.value, notes: f.notes.value })
    });
    const data = await r.json();
    if (!r.ok) { $('#bookError').textContent = data.error; if (r.status === 409) { pick.time = null; loadTimes(); } return; }
    const b = data.booking;
    $('#doneText').innerHTML = `<b>${esc(b.serviceName)}</b> on <b>${fmtDate(b.date)}</b> at <b>${fmtTime(b.time)}</b>.<br>Booking ref: <b>${esc(b.ref)}</b>`;
    $('#doneAddr').textContent = data.address;
    $('#payBox').innerHTML = payBoxHTML(data.pay, b);
    $('#calIcs').href = data.calendar.ics; $('#calGoogle').href = data.calendar.google;
    $('#doneEmailed').hidden = !data.emailed;
    $('#doneEmailed').textContent = data.emailed ? `Your confirmation has been emailed to ${b.email}. Check your junk folder if you can't see it.` : '';
    f.reset(); syncChips(); pick = { service: null, date: null, time: null, payMethod: null }; renderPayChoices();
    document.querySelectorAll('.on').forEach(x => x.classList.remove('on'));
    f.hidden = true; $('#done').hidden = false;
    $('#book').scrollIntoView({ behavior: 'smooth' });
  } catch { $('#bookError').textContent = 'Couldn\'t connect. Check your internet and try again.'; }
  finally { $('#bookBtn').textContent = 'Confirm booking'; update(); }
}

init();
