const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toHHMM = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const fmtTime = t => { let [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return `${h}:${String(m).padStart(2, '0')}${ap}`; };
const asDate = ds => { const [y, m, d] = ds.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (ds, n) => new Date(asDate(ds).getTime() + n * 864e5).toISOString().slice(0, 10);
const fmtDate = ds => asDate(ds).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const fmtShort = ds => asDate(ds).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtStamp = iso => iso ? new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'medium', timeStyle: 'short' }) : '–';
const endTime = b => toHHMM(toMin(b.time) + b.minutes);
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEK = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
const PAY = { card: 'Card / Apple Pay', payid: 'PayID', bank: 'Bank transfer', cash: 'In person' };

// stay logged in on this phone (like an app) until Log out is pressed
let token = localStorage.getItem('tb_token') || sessionStorage.getItem('tb_token');
let S, bookings, today, nowMin, dirty = false, filter = 'upcoming', schedDate;
const openIds = new Set();

async function call(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.includes('login') && !path.includes('status')) { localStorage.removeItem('tb_token'); sessionStorage.removeItem('tb_token'); location.reload(); }
  return { ok: r.ok, status: r.status, data };
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 1800); }
function markDirty() { dirty = true; $('#savebar').hidden = false; }

// ---------- login / first-time setup ----------
async function start() {
  const { data } = await call('/api/admin/status');
  if (data.authed) return load();
  $('#loginBox').hidden = false;
  if (!data.setup) {
    $('#loginTitle').textContent = 'Set up your dashboard';
    $('#loginSub').textContent = 'First time here: create a password (6+ characters). Don\'t forget it!';
    $('#loginForm').pw.autocomplete = 'new-password';
    if (data.needsCode) {
      $('#loginSub').textContent = 'First time here: enter the setup code you were given, then create a password (6+ characters).';
      $('#loginForm').insertAdjacentHTML('afterbegin', '<label>Setup code<input name="code" autocomplete="off" autocapitalize="off" required></label>');
    }
  }
  $('#loginForm').onsubmit = async e => {
    e.preventDefault();
    const { ok, data: d } = await call(data.setup ? '/api/admin/login' : '/api/admin/setup',
      { method: 'POST', body: JSON.stringify({ password: e.target.pw.value, code: e.target.code?.value }) });
    if (!ok) return $('#loginErr').textContent = d.error;
    token = d.token; localStorage.setItem('tb_token', token);
    $('#loginBox').hidden = true; load();
  };
}

let MSG = { email: false, sms: false };
async function load() {
  const { data } = await call('/api/admin/data');
  S = data.settings; bookings = data.bookings; today = data.today; nowMin = data.nowMin; photos = data.photos || []; reviews = data.reviews || [];
  MSG = data.messaging || { email: false, sms: false };
  schedDate = schedDate || today;
  $('#app').hidden = false;
  renderAll(); renderPush(); openFromHash();
  dirty = false; $('#savebar').hidden = true;
}
function renderAll() { renderOverview(); renderList(); renderAvail(); renderPay(); renderPhotos(); renderReviews(); renderDetails(); }
// refresh bookings every minute so new ones show up without reloading
setInterval(async () => {
  if (!S || dirty || document.activeElement?.closest('.bk-body, #addForm')) return;
  const { ok, data } = await call('/api/admin/data');
  if (!ok) return;
  const fresh = data.bookings.length !== bookings.length;
  bookings = data.bookings; today = data.today; nowMin = data.nowMin;
  if (!document.activeElement?.closest('.rvcard')) { reviews = data.reviews || []; renderReviews(); }
  renderOverview(); renderList();
  if (fresh) toast('Bookings updated');
}, 60000);

// ---------- tabs ----------
$$('.tab').forEach(t => t.onclick = () => { showTab(t.dataset.tab); scrollTo(0, 0); });
function showTab(name) {
  $$('.tab').forEach(x => x.classList.toggle('on', x.dataset.tab === name));
  $$('[data-pane]').forEach(p => p.hidden = p.dataset.pane !== name);
}
$('#logout').onclick = async () => { await call('/api/admin/logout', { method: 'POST' }).catch(() => {}); localStorage.removeItem('tb_token'); sessionStorage.removeItem('tb_token'); location.reload(); };

// ---------- overview ----------
function renderOverview() {
  const sum = arr => arr.reduce((a, b) => a + b.price, 0);
  const todays = bookings.filter(b => b.date === today);
  const dow = (asDate(today).getUTCDay() + 6) % 7; // 0 = Monday
  const wkStart = addDays(today, -dow), wkEnd = addDays(wkStart, 6);
  const week = bookings.filter(b => b.date >= wkStart && b.date <= wkEnd);
  const upcoming = bookings.filter(b => b.date > today || (b.date === today && toMin(b.time) + b.minutes > nowMin));
  const owed = bookings.filter(b => !b.paid && (b.date < today || (b.date === today && toMin(b.time) <= nowMin)));
  const month = today.slice(0, 7);
  const paidMonth = bookings.filter(b => b.paid && b.date.startsWith(month));
  const tile = (n, l, cls = '') => `<div class="tile"><div class="n ${cls}">${n}</div><div class="l">${l}</div></div>`;
  $('#tiles').innerHTML =
    tile(todays.length, `Today · $${sum(todays)}`) +
    tile(week.length, `This week · $${sum(week)}`) +
    tile(upcoming.length, `Upcoming · $${sum(upcoming)}`) +
    tile('$' + sum(owed), `Unpaid (already done) · ${owed.length}`, owed.length ? 'red' : '') +
    tile('$' + sum(paidMonth), `Paid this month`, 'gold') +
    tile('$' + sum(bookings.filter(b => b.paid)), 'Paid all time', 'gold');

  const next = upcoming[0];
  $('#nextUp').innerHTML = next ? `<h3>Next up</h3><div class="next">
      <div class="when">${next.date === today ? 'Today' : fmtShort(next.date)} ${fmtTime(next.time)}</div>
      <div><b>${esc(next.name)}</b> · ${esc(next.serviceName)} · $${next.price} · ${PAY[next.payMethod] || ''}
      ${next.notes ? `<div class="notepill">Note: ${esc(next.notes)}</div>` : ''}</div>
      <button class="btn btn-ghost btn-small" data-goto="${next.id}">Full details</button></div>`
    : '<h3>Next up</h3><p class="muted">No upcoming bookings yet.</p>';
  renderSchedule();
}

function renderSchedule() {
  $('#schedDate').value = schedDate;
  const sp = S.specialDays[schedDate];
  const h = sp ? { open: true, ...sp } : S.hours[DAYS[asDate(schedDate).getUTCDay()]];
  const blocked = S.blockedDates.includes(schedDate);
  const day = bookings.filter(b => b.date === schedDate);
  let from = h.open ? toMin(h.start) : 9 * 60, to = h.open ? toMin(h.end) : 18 * 60;
  for (const b of day) { from = Math.min(from, toMin(b.time)); to = Math.max(to, toMin(b.time) + b.minutes); }
  from = Math.floor(from / 30) * 30; to = Math.ceil(to / 30) * 30;
  const total = day.reduce((a, b) => a + b.price, 0);
  $('#schedInfo').innerHTML = `${fmtDate(schedDate)} · ${blocked ? '<b style="color:var(--red)">Day blocked</b>' : h.open ? `Open ${fmtTime(h.start)}–${fmtTime(h.end)}${sp ? ' (set for this date)' : ''}` : 'Closed'} · ${day.length} booking${day.length === 1 ? '' : 's'} · $${total}`;
  const ROW = 34;
  let html = '';
  for (let t = from; t < to; t += 30) {
    const busy = day.some(b => t < toMin(b.time) + b.minutes && t + 30 > toMin(b.time));
    const inHours = h.open && !blocked && t >= toMin(h.start) && t < toMin(h.end);
    html += `<div class="srow ${!busy && inHours ? 'free' : ''}"><span class="lbl">${fmtTime(toHHMM(t))}</span></div>`;
  }
  for (const b of day) {
    const top = (toMin(b.time) - from) / 30 * ROW + 2, height = b.minutes / 30 * ROW - 4;
    html += `<div class="sblock ${b.service === 'cut' ? '' : 'colour'}" style="top:${top}px;height:${height}px" data-goto="${b.id}">
      <b>${fmtTime(b.time)}–${fmtTime(endTime(b))} · ${esc(b.name)}</b> <span class="badge ${b.paid ? 'paid' : 'unpaid'}">${b.paid ? 'PAID' : 'UNPAID'}</span>
      <div class="m">${esc(b.serviceName)} · $${b.price} · ${PAY[b.payMethod] || ''}${b.notes ? ' · Note: ' + esc(b.notes) : ''}</div></div>`;
  }
  if (schedDate === today && nowMin >= from && nowMin <= to) html += `<div class="nowline" style="top:${(nowMin - from) / 30 * ROW}px"></div>`;
  $('#sched').innerHTML = html;
}
$('#schedDate').onchange = e => { if (e.target.value) { schedDate = e.target.value; renderSchedule(); } };
$('#prevDay').onclick = () => { schedDate = addDays(schedDate, -1); renderSchedule(); };
$('#nextDay').onclick = () => { schedDate = addDays(schedDate, 1); renderSchedule(); };
$('#todayBtn').onclick = () => { schedDate = today; renderSchedule(); };
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]'); if (g) openBooking(g.dataset.goto);
});
// Tapping a new-booking notification opens /admin#bk-<id>.
function openFromHash() {
  if (location.hash === '#reviews') { showTab('reviews'); history.replaceState(null, '', '/admin'); return; }
  const id = (location.hash.match(/^#bk-([a-f0-9]+)$/) || [])[1];
  if (id && openBooking(id)) history.replaceState(null, '', '/admin');
}
window.addEventListener('hashchange', openFromHash);
function openBooking(id) {
  const b = bookings.find(x => x.id === id); if (!b) return false;
  filter = 'all'; $('#search').value = ''; openIds.add(b.id);
  $$('#filter button').forEach(x => x.classList.toggle('on', x.dataset.f === 'all'));
  showTab('bookings'); renderList();
  document.getElementById('bk-' + b.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return true;
}

// ---------- all bookings ----------
function filtered() {
  const q = $('#search').value.trim().toLowerCase();
  let list = bookings.filter(b => {
    if (filter === 'upcoming') return b.date >= today;
    if (filter === 'today') return b.date === today;
    if (filter === 'past') return b.date < today;
    if (filter === 'unpaid') return !b.paid;
    return true;
  });
  if (q) list = list.filter(b => [b.name, b.phone, b.email, b.social, b.ref, b.notes, b.barberNote, b.serviceName].join(' ').toLowerCase().includes(q));
  if (filter === 'past') list = [...list].reverse();
  return list;
}
function renderList() {
  const list = filtered();
  $('#listInfo').textContent = `${list.length} booking${list.length === 1 ? '' : 's'} · $${list.reduce((a, b) => a + b.price, 0)} total · $${list.filter(b => !b.paid).reduce((a, b) => a + b.price, 0)} unpaid`;
  if (!list.length) { $('#bookingList').innerHTML = '<p class="muted" style="margin-top:18px">Nothing here yet.</p>'; }
  else {
    let html = '', last = '';
    for (const b of list) {
      if (b.date !== last) { html += `<div class="bday ${b.date === today ? 'today' : ''}">${fmtDate(b.date)}</div>`; last = b.date; }
      const tel = b.phone ? b.phone.replace(/[^0-9+]/g, '') : '';
      const handle = b.social ? b.social.replace(/^@/, '') : '';
      html += `<div class="bk ${b.date < today ? 'past' : ''} ${openIds.has(b.id) ? 'open' : ''}" id="bk-${b.id}" data-id="${b.id}">
        <div class="bk-head">
          <div class="t">${fmtTime(b.time)}</div>
          <div><div class="who">${esc(b.name)} <span class="muted">· ${esc(b.serviceName)} · $${b.price}</span></div>
            <div class="meta">${PAY[b.payMethod] || ''} · ${esc(b.ref || '')}${b.notes ? ' · <span class="notepill">has note</span>' : ''}${b.barberNote ? ' · your note' : ''}</div></div>
          <span class="badge ${b.paid ? 'paid' : 'unpaid'}">${b.paid ? 'PAID' : 'UNPAID'}</span>
        </div>
        <div class="bk-body">
          <dl class="dl">
            <dt>Booking ref</dt><dd>${esc(b.ref || '–')}</dd>
            <dt>When</dt><dd>${fmtDate(b.date)}, ${fmtTime(b.time)} – ${fmtTime(endTime(b))} (${b.minutes} min)</dd>
            <dt>Service</dt><dd>${esc(b.serviceName)} · $${b.price}</dd>
            <dt>Name</dt><dd>${esc(b.name)}</dd>
            <dt>Phone</dt><dd>${b.phone ? `<a href="tel:${esc(tel)}">${esc(b.phone)}</a> · <a href="sms:${esc(tel)}">Text</a>` : '–'}</dd>
            <dt>Email</dt><dd>${b.email ? `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : '–'}</dd>
            <dt>TikTok / Insta</dt><dd>${handle ? `<a href="https://www.tiktok.com/@${encodeURIComponent(handle)}" target="_blank" rel="noopener">@${esc(handle)}</a>` : '–'}</dd>
            <dt>Their notes for you</dt><dd>${b.notes ? `<div class="custnote">${esc(b.notes)}</div>` : '<span class="muted">No notes</span>'}</dd>
            <dt>Payment</dt><dd>${PAY[b.payMethod] || '–'} · ${b.paid ? `<span class="badge paid">PAID</span> <span class="muted">${fmtStamp(b.paidAt)}</span>` : '<span class="badge unpaid">NOT PAID YET</span>'}</dd>
            <dt>Booked</dt><dd>${fmtStamp(b.created)} · ${b.source === 'manual' ? 'added by you' : 'via website'}</dd>
            <dt>Your private note</dt><dd><textarea class="bnote" rows="2" maxlength="500" placeholder="Only you can see this (e.g. regular, likes it short)">${esc(b.barberNote || '')}</textarea></dd>
          </dl>
          <div class="bk-actions">
            <button class="btn btn-small" data-act="paid">${b.paid ? 'Mark as unpaid' : '✓ Mark as paid'}</button>
            <button class="btn btn-ghost btn-small" data-act="note">Save note</button>
            <button class="del" data-act="cancel">Cancel booking</button>
          </div>
        </div></div>`;
    }
    $('#bookingList').innerHTML = html;
  }
  $('#addService').innerHTML = S.services.map(s => `<option value="${esc(s.id)}">${esc(s.name)} ($${s.price})</option>`).join('');
}
$('#filter').onclick = e => {
  const btn = e.target.closest('button'); if (!btn) return;
  filter = btn.dataset.f; $$('#filter button').forEach(x => x.classList.toggle('on', x === btn)); renderList();
};
$('#search').oninput = renderList;
$('#bookingList').onclick = async e => {
  const card = e.target.closest('.bk'); if (!card) return;
  const b = bookings.find(x => x.id === card.dataset.id);
  if (e.target.closest('.bk-head')) {
    openIds.has(b.id) ? openIds.delete(b.id) : openIds.add(b.id);
    card.classList.toggle('open'); return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  if (act === 'paid') {
    const r = await call('/api/admin/bookings/' + b.id, { method: 'PATCH', body: JSON.stringify({ paid: !b.paid }) });
    Object.assign(b, r.data.booking); renderList(); renderOverview(); toast(b.paid ? 'Marked as paid' : 'Marked as unpaid');
  }
  if (act === 'note') {
    const r = await call('/api/admin/bookings/' + b.id, { method: 'PATCH', body: JSON.stringify({ barberNote: card.querySelector('.bnote').value }) });
    Object.assign(b, r.data.booking); renderList(); toast('Note saved');
  }
  if (act === 'cancel') {
    const told = b.date >= today && ((b.email && MSG.email) || (b.phone && MSG.sms));
    if (!confirm(`Cancel ${b.name}'s booking on ${fmtDate(b.date)} at ${fmtTime(b.time)}?\n` +
      (told ? `They'll get an automatic message saying it's cancelled.${b.paid ? ' Remember to refund them.' : ''}` : `Remember to message them${b.paid ? ' and refund them' : ''}.`))) return;
    await call('/api/admin/bookings/' + b.id, { method: 'DELETE' });
    bookings = bookings.filter(x => x.id !== b.id); renderList(); renderOverview(); toast('Booking cancelled');
  }
};
$('#exportCsv').onclick = () => {
  const cols = ['ref', 'date', 'time', 'serviceName', 'price', 'minutes', 'name', 'phone', 'social', 'notes', 'payMethod', 'paid', 'paidAt', 'barberNote', 'source', 'created'];
  const q = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');
  const csv = [cols.join(','), ...filtered().map(b => cols.map(c => q(b[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `toilet-barberz-bookings-${today}.csv`; a.click();
};
$('#addForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, body = Object.fromEntries(new FormData(f));
  let r = await call('/api/admin/bookings', { method: 'POST', body: JSON.stringify(body) });
  if (r.status === 409 && r.data.clash && confirm(r.data.error + '\nAdd it anyway?'))
    r = await call('/api/admin/bookings', { method: 'POST', body: JSON.stringify({ ...body, force: true }) });
  if (!r.ok) return $('#addErr').textContent = r.status === 409 ? '' : r.data.error;
  $('#addErr').textContent = ''; f.reset(); toast('Booking added'); load();
};

// ---------- availability ----------
function renderAvail() {
  $('#hoursEdit').innerHTML = WEEK.map(([k, name]) => {
    const h = S.hours[k];
    return `<div class="hrow ${h.open ? '' : 'closed'}" data-day="${k}">
      <b>${name}</b>
      <label class="switch"><input type="checkbox" class="open" ${h.open ? 'checked' : ''}> Open</label>
      <label>From<input type="time" class="start" value="${h.start}" step="900"></label>
      <label>Until<input type="time" class="end" value="${h.end}" step="900"></label></div>`;
  }).join('');
  renderBlocked(); renderSpecial();
  $('#spDate').min = today;
  $('#slotMinutes').value = S.slotMinutes;
  $('#windowDays').value = S.bookingWindowDays;
  $('#minNotice').value = S.minNoticeHours;
  $('#notice').value = S.business.notice || '';
  $('#blockDate').min = today;
}
function renderBlocked() {
  const upcoming = S.blockedDates.filter(d => d >= today);
  $('#blockedList').innerHTML = upcoming.length
    ? upcoming.map(d => `<span class="chip">${fmtDate(d)}<button data-d="${d}" title="Unblock">✕</button></span>`).join('')
    : '<span class="muted">No days blocked.</span>';
}
$('#hoursEdit').oninput = e => {
  const row = e.target.closest('.hrow');
  row.classList.toggle('closed', !row.querySelector('.open').checked);
  markDirty();
};
function renderSpecial() {
  const upcoming = Object.keys(S.specialDays).filter(d => d >= today).sort();
  $('#specialList').innerHTML = upcoming.length
    ? upcoming.map(d => `<span class="chip">${fmtDate(d)} · ${fmtTime(S.specialDays[d].start)}–${fmtTime(S.specialDays[d].end)}<button data-d="${d}" title="Remove">✕</button></span>`).join('')
    : '<span class="muted">No dates set. The weekly hours are used.</span>';
}
$('#spAdd').onclick = () => {
  const d = $('#spDate').value, start = $('#spStart').value, end = $('#spEnd').value;
  if (!d) return $('#spErr').textContent = 'Pick a date first.';
  if (d < today) return $('#spErr').textContent = 'That date has already passed.';
  if (!start || !end || toMin(end) <= toMin(start)) return $('#spErr').textContent = '"Until" must be after "From".';
  $('#spErr').textContent = '';
  S.specialDays[d] = { start, end };
  S.blockedDates = S.blockedDates.filter(x => x !== d);   // a date with its own times isn't a day off
  renderSpecial(); renderBlocked(); markDirty();
  const outside = bookings.filter(b => b.date === d && (toMin(b.time) < toMin(start) || toMin(b.time) + b.minutes > toMin(end)));
  if (outside.length) alert(`Heads up: ${outside.length} booking${outside.length > 1 ? 's are' : ' is'} outside these times on that day. They stay booked; move or cancel them in All bookings if needed.`);
};
$('#specialList').onclick = e => {
  const d = e.target.dataset.d; if (!d) return;
  delete S.specialDays[d]; renderSpecial(); markDirty();
};
$('#blockAdd').onclick = () => {
  const d = $('#blockDate').value; if (!d) return;
  if (!S.blockedDates.includes(d)) S.blockedDates.push(d);
  delete S.specialDays[d];   // blocking a date removes any special times for it
  S.blockedDates.sort(); renderBlocked(); renderSpecial(); markDirty();
  if (bookings.some(b => b.date === d)) alert('Heads up: you already have bookings that day. Cancel them in All bookings and message those people.');
};
$('#blockedList').onclick = e => {
  const d = e.target.dataset.d; if (!d) return;
  S.blockedDates = S.blockedDates.filter(x => x !== d); renderBlocked(); markDirty();
};
for (const id of ['#slotMinutes', '#windowDays', '#minNotice', '#notice']) $(id).addEventListener('input', markDirty);

// ---------- payments ----------
const PAY_FIELDS = ['payid', 'payidName', 'accountName', 'bsb', 'accountNumber', 'inPersonNote'];
const PAY_TOGGLES = ['cardOn', 'payidOn', 'bankOn', 'inPersonOn'];
function renderPay() {
  $('#cardLinks').innerHTML = S.services.map(s =>
    `<label>${esc(s.name)} ($${s.price}) <small>Stripe link</small><input class="cardlink" data-id="${esc(s.id)}" type="url" placeholder="https://buy.stripe.com/..." value="${esc(S.payment.cardLinks?.[s.id] || '')}"></label>`).join('');
  for (const k of PAY_FIELDS) $('#' + k).value = S.payment[k] || '';
  for (const k of PAY_TOGGLES) $('#' + k).checked = !!S.payment[k];
}
$('[data-pane=pay]').addEventListener('input', markDirty);

// ---------- photos ----------
// ---------- reviews ----------
let reviews = [];
const starStr = n => '★'.repeat(n) + '☆'.repeat(5 - n);
function renderReviews() {
  const shown = reviews.filter(r => r.approved), waiting = reviews.filter(r => !r.approved);
  const avg = shown.length ? (shown.reduce((a, r) => a + r.stars, 0) / shown.length).toFixed(1) : null;
  $('#rvAdminSummary').innerHTML = (avg ? `<span class="stars">${starStr(Math.round(avg))}</span> <b>${avg}</b> average from ${shown.length} on the website. ` : 'No reviews on the website yet. ')
    + (waiting.length ? `${waiting.length} hidden.` : '');
  $('#rvDot').hidden = true;
  const card = r => `
    <div class="panel rvcard ${r.approved ? '' : 'waiting'}" data-id="${r.id}">
      <div class="rvc-top"><span class="stars">${starStr(r.stars)}</span>
        <span class="badge ${r.approved ? 'paid' : 'unpaid'}">${r.approved ? 'ON WEBSITE' : 'HIDDEN'}</span></div>
      <p class="rvc-text">${esc(r.text)}</p>
      <div class="muted">${esc(r.name)} · ${fmtStamp(r.created)}${r.verified ? ` · ✓ booked (${esc(r.ref)})` : ''}</div>
      <textarea class="rvc-reply" rows="2" maxlength="400" placeholder="Reply publicly (optional), e.g. Thanks bro, see you next time">${esc(r.reply || '')}</textarea>
      <div class="pb-btns">
        <button class="btn btn-small" data-rv="${r.approved ? 'hide' : 'approve'}">${r.approved ? 'Hide from website' : '✓ Put on website'}</button>
        <button class="btn btn-ghost btn-small" data-rv="reply">Save reply</button>
        <button class="del" data-rv="delete">Delete</button>
      </div>
    </div>`;
  $('#rvAdminList').innerHTML = reviews.length
    ? [...waiting, ...shown].map(card).join('')
    : '<p class="muted" style="margin-top:6px">No reviews yet. They\'ll show up here as customers leave them.</p>';
}
$('#rvAdminList').onclick = async e => {
  const btn = e.target.closest('[data-rv]'); if (!btn) return;
  const el = btn.closest('.rvcard'), r = reviews.find(x => x.id === el.dataset.id), act = btn.dataset.rv;
  if (act === 'delete') {
    if (!confirm(`Delete ${r.name}'s review for good?`)) return;
    await call('/api/admin/reviews/' + r.id, { method: 'DELETE' });
    reviews = reviews.filter(x => x !== r); toast('Review deleted');
  } else {
    const patch = act === 'reply' ? { reply: el.querySelector('.rvc-reply').value } : { approved: act === 'approve' };
    const res = await call('/api/admin/reviews/' + r.id, { method: 'PATCH', body: JSON.stringify(patch) });
    if (!res.ok) return alert(res.data.error);
    Object.assign(r, res.data.review);
    toast(act === 'reply' ? 'Reply saved' : act === 'approve' ? 'On the website ✓' : 'Hidden from website');
  }
  renderReviews();
};

let photos = [];
function renderPhotos() {
  $('#photoCount').textContent = photos.length
    ? `${photos.length} photo${photos.length === 1 ? '' : 's'} on the website. The first one shows first.`
    : 'No photos yet. Add some so people can see your work.';
  $('#photoGrid').innerHTML = photos.map((ph, i) => `
    <div class="ph" data-id="${ph.id}">
      <img src="/uploads/${esc(ph.file)}" alt="" loading="lazy">
      <input class="ph-cap" value="${esc(ph.caption)}" maxlength="80" placeholder="Add caption">
      <div class="ph-actions">
        <button type="button" data-ph="left" ${i === 0 ? 'disabled' : ''} aria-label="Move earlier">◀</button>
        <button type="button" data-ph="right" ${i === photos.length - 1 ? 'disabled' : ''} aria-label="Move later">▶</button>
        <button type="button" data-ph="del" class="ph-del">Delete</button>
      </div>
    </div>`).join('');
}
// Shrink big phone photos before uploading (max 1600px, JPEG) so the site stays fast.
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      c.toBlob(b => b ? resolve(b) : reject(new Error('convert')), 'image/jpeg', 0.85);
    };
    img.onerror = () => reject(new Error('read'));
    img.src = URL.createObjectURL(file);
  });
}
$('#photoInput').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const caption = $('#photoCaption').value.trim();
  let done = 0, failed = 0;
  for (const f of files) {
    $('#uploadStatus').textContent = `Uploading ${done + failed + 1} of ${files.length}…`;
    try {
      const blob = await shrink(f);
      const r = await fetch('/api/admin/photos?caption=' + encodeURIComponent(caption), {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/jpeg' }, body: blob });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      photos.unshift(d.photo); done++; renderPhotos();
    } catch (err) { failed++; $('#uploadStatus').textContent = err.message && err.message.length > 12 ? err.message : 'One photo couldn\'t be read. Try a different one.'; }
  }
  if (!failed) $('#uploadStatus').textContent = '';
  $('#photoCaption').value = '';
  if (done) toast(`${done} photo${done === 1 ? '' : 's'} added`);
};
$('#photoGrid').onclick = async e => {
  const btn = e.target.closest('[data-ph]'); if (!btn) return;
  const id = btn.closest('.ph').dataset.id, i = photos.findIndex(p => p.id === id);
  if (btn.dataset.ph === 'del') {
    if (!confirm('Delete this photo from the website?')) return;
    await call('/api/admin/photos/' + id, { method: 'DELETE' });
    photos.splice(i, 1); renderPhotos(); toast('Photo deleted'); return;
  }
  const j = btn.dataset.ph === 'left' ? i - 1 : i + 1;
  if (j < 0 || j >= photos.length) return;
  [photos[i], photos[j]] = [photos[j], photos[i]]; renderPhotos();
  await call('/api/admin/photos/order', { method: 'PUT', body: JSON.stringify({ ids: photos.map(p => p.id) }) });
};
$('#photoGrid').addEventListener('change', async e => {
  if (!e.target.classList.contains('ph-cap')) return;
  const id = e.target.closest('.ph').dataset.id;
  const r = await call('/api/admin/photos/' + id, { method: 'PATCH', body: JSON.stringify({ caption: e.target.value }) });
  if (r.ok) { Object.assign(photos.find(p => p.id === id), r.data.photo); toast('Caption saved'); }
});

// ---------- details: add / remove services ----------
$('#addSvc').onclick = () => {
  $('#svcEdit').insertAdjacentHTML('beforeend', svcRow({ minutes: 30 }));
  const rows = $$('.svc'); rows[rows.length - 1].querySelector('.name').focus();
  markDirty();
};
$('#svcEdit').addEventListener('click', e => {
  const btn = e.target.closest('.svc-del'); if (!btn) return;
  if ($$('.svc').length <= 1) return alert('You need at least one service.');
  const row = btn.closest('.svc'), name = row.querySelector('.name').value || 'this service';
  const upcoming = bookings.filter(b => b.service === row.dataset.id && b.date >= today).length;
  if (!confirm(`Remove "${name}" from the website?` + (upcoming ? `\n\nYou still have ${upcoming} upcoming booking${upcoming === 1 ? '' : 's'} for it. Those stay booked.` : ''))) return;
  row.remove(); markDirty();
});

// ---------- details ----------
const svcRow = s => `
    <div class="svc" data-id="${esc(s.id || '')}">
      <label>Name<input class="name" value="${esc(s.name || '')}" placeholder="e.g. Kids cut" maxlength="60"></label>
      <label>Price $<input class="price" type="number" min="0" inputmode="numeric" value="${s.price ?? ''}"></label>
      <label>Minutes<input class="minutes" type="number" min="10" step="5" inputmode="numeric" value="${s.minutes ?? 30}"></label>
      <textarea class="desc" rows="2" maxlength="200" placeholder="Short description (optional)">${esc(s.desc || '')}</textarea>
      <button type="button" class="del svc-del">Remove</button>
    </div>`;
function renderDetails() {
  $('#svcEdit').innerHTML = S.services.map(svcRow).join('');
  const b = S.business;
  $('#phone').value = b.phone; $('#tiktok').value = b.tiktok; $('#tiktokUrl').value = b.tiktokUrl || ''; $('#taglineIn').value = b.tagline;
  $('#suburb').value = b.suburb; $('#address').value = b.address; $('#showFull').checked = b.showFullAddress;
  $('#notifyEmail').value = b.notifyEmail || '';
  const on = '<span class="badge paid">ON</span>', off = '<span class="badge unpaid">NOT SET UP</span>';
  $('#msgStatus').innerHTML = `
    <div>Confirmation emails to customers: ${MSG.email ? on : off}</div>
    <div>Confirmation texts to customers: ${MSG.sms ? on : off}</div>
    ${MSG.email ? '' : '<p class="muted" style="margin:8px 0 0">Emails start working once the Brevo key is added on Render. Bookings still work without it.</p>'}`;
}
$('[data-pane=details]').addEventListener('input', e => { if (!e.target.closest('#pwForm')) markDirty(); });
$('#pwForm').onsubmit = async e => {
  e.preventDefault();
  const r = await call('/api/admin/password', { method: 'PUT', body: JSON.stringify({ password: e.target.pw.value }) });
  if (!r.ok) return alert(r.data.error);
  e.target.reset(); toast('Password changed');
};

// ---------- save settings ----------
$('#save').onclick = async () => {
  const hours = {};
  $$('.hrow').forEach(r => hours[r.dataset.day] = {
    open: r.querySelector('.open').checked, start: r.querySelector('.start').value, end: r.querySelector('.end').value });
  const services = $$('.svc').filter(r => r.querySelector('.name').value.trim()).map(r => ({
    id: r.dataset.id, name: r.querySelector('.name').value, price: r.querySelector('.price').value,
    minutes: r.querySelector('.minutes').value, desc: r.querySelector('.desc').value }));
  const payment = {};
  for (const k of PAY_FIELDS) payment[k] = $('#' + k).value;
  for (const k of PAY_TOGGLES) payment[k] = $('#' + k).checked;
  payment.cardLinks = Object.fromEntries($$('.cardlink').map(i => [i.dataset.id, i.value.trim()]));
  const body = {
    hours, services, payment, blockedDates: S.blockedDates, specialDays: S.specialDays,
    slotMinutes: $('#slotMinutes').value, bookingWindowDays: $('#windowDays').value, minNoticeHours: $('#minNotice').value,
    business: { phone: $('#phone').value, tiktok: $('#tiktok').value, tiktokUrl: $('#tiktokUrl').value, tagline: $('#taglineIn').value, suburb: $('#suburb').value,
      address: $('#address').value, showFullAddress: $('#showFull').checked, notice: $('#notice').value, notifyEmail: $('#notifyEmail').value.trim() }
  };
  const r = await call('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) });
  if (!r.ok) return alert(r.data.error);
  toast('Saved ✓'); load();
};
window.addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

// ---------- installable app ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' }).catch(() => {});
const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------- phone notifications for new bookings ----------
// iPhone only allows these once the dashboard is added to the Home Screen and opened from there.
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToBytes = s => { const raw = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('sw')), 8000))]);
const deviceName = () => isIOS ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : /Mac/.test(navigator.platform) ? 'Mac' : /Win/.test(navigator.platform) ? 'Windows computer' : 'Device';
async function currentSub() { try { return await (await swReady()).pushManager.getSubscription(); } catch { return null; } }
async function renderPush() {
  const sub = pushSupported ? await currentSub() : null;
  const blocked = pushSupported && Notification.permission === 'denied';
  const needsHomeScreen = isIOS && !isInstalled;
  let text;
  if (sub) text = '✅ On for this phone. You\'ll get a notification for every new booking.';
  else if (needsHomeScreen) text = 'On iPhone: tap Share → Add to Home Screen, open Toilet Barberz from your Home Screen, then turn notifications on there.';
  else if (!pushSupported) text = 'This browser can\'t show notifications. Use Chrome on Android, or the Home Screen app on iPhone.';
  else if (blocked) text = 'Notifications are blocked for this site. Turn them on in your phone\'s Settings → Notifications, then come back here.';
  else text = 'Off on this phone. Turn it on to get a buzz for every new booking.';
  $('#pushStatus').textContent = text;
  $('#pushOn').hidden = !!sub || !pushSupported || blocked;
  $('#pushTest').hidden = $('#pushOff').hidden = !sub;
  const later = +localStorage.getItem('tb_push_later') > Date.now();
  $('#pushBanner').hidden = !!sub || later || blocked || (!pushSupported && !needsHomeScreen);
  $('#pushBannerOn').hidden = needsHomeScreen || !pushSupported;
  $('#pushBannerText').textContent = needsHomeScreen ? 'First add this to your Home Screen (Share → Add to Home Screen) and open it from there.' : 'Your phone buzzes as soon as someone books.';
}
async function turnOnPush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications weren\'t allowed'); return renderPush(); }
    const { data } = await call('/api/admin/push');
    const reg = await swReady();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.publicKey) });
    const r = await call('/api/admin/push', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON(), device: deviceName() }) });
    if (!r.ok) throw new Error(r.data.error);
    await call('/api/admin/push/test', { method: 'POST' });
    toast('Notifications on ✓');
  } catch (e) { alert('Couldn\'t turn on notifications. ' + (e.message && e.message !== 'sw' ? e.message : 'Reload the page and try again.')); }
  renderPush();
}
$('#pushOn').onclick = $('#pushBannerOn').onclick = turnOnPush;
$('#pushBannerLater').onclick = () => { localStorage.setItem('tb_push_later', Date.now() + 7 * 864e5); renderPush(); };
$('#pushTest').onclick = async () => { const r = await call('/api/admin/push/test', { method: 'POST' }); toast(r.data.sent ? 'Test sent' : 'Couldn\'t reach this phone. Turn it off and on again.'); };
$('#pushOff').onclick = async () => {
  const sub = await currentSub(); if (!sub) return renderPush();
  await call('/api/admin/push', { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) });
  await sub.unsubscribe().catch(() => {});
  toast('Notifications off'); renderPush();
};
const snoozed = +localStorage.getItem('tb_install_snooze') > Date.now();
let installEvent = null;
function showInstall() { if (!isInstalled && !snoozed) $('#installBox').hidden = false; }
// Android / Chrome / Edge: the browser can install it with one tap
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); installEvent = e;
  $('#installBtn').hidden = false;
  $('#installHow').textContent = 'Install the dashboard on your phone so it opens like an app.';
  showInstall();
});
$('#installBtn').onclick = async () => {
  if (!installEvent) return;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  if (outcome === 'accepted') { $('#installBox').hidden = true; toast('App installed'); }
};
window.addEventListener('appinstalled', () => { $('#installBox').hidden = true; });
// iPhone / iPad: Safari has no install button, so show the steps
if (isIOS) {
  const shareIcon = '<svg aria-hidden="true" width="15" height="17" viewBox="0 0 15 17" style="vertical-align:-3px;margin:0 2px"><path d="M7.5 1v10M4 4.5 7.5 1 11 4.5M5 7H2.5v8.5h10V7H10" fill="none" stroke="#0a84ff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  $('#installHow').innerHTML = `Tap the <b>Share</b> button ${shareIcon} in the bar at the bottom of Safari, scroll down, then tap <b>Add to Home Screen</b>.`;
  showInstall();
}
$('#installX').onclick = () => {
  localStorage.setItem('tb_install_snooze', Date.now() + 14 * 864e5);
  $('#installBox').hidden = true;
};

start();
