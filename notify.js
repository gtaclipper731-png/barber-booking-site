// Automatic booking messages: emails (Brevo, free) and texts (ClickSend, paid per text).
// Nothing here runs unless its keys are set on the host:
//   BREVO_API_KEY + EMAIL_FROM (+ optional EMAIL_FROM_NAME)   -> emails
//   CLICKSEND_USERNAME + CLICKSEND_API_KEY                    -> texts
// Every send is "fire and forget": a failed email never stops a booking from going through.

const TZ = 'Australia/Sydney';
const env = k => (process.env[k] || '').trim();
const BREVO_URL = env('BREVO_API_URL') || 'https://api.brevo.com/v3/smtp/email';
const CLICKSEND_URL = env('CLICKSEND_API_URL') || 'https://rest.clicksend.com/v3/sms/send';

const emailReady = () => !!(env('BREVO_API_KEY') && env('EMAIL_FROM'));
const smsReady = () => !!(env('CLICKSEND_USERNAME') && env('CLICKSEND_API_KEY'));
const validEmail = e => /^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/i.test(e || '');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fmtTime = t => { let [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return `${h}:${String(m).padStart(2, '0')}${ap}`; };
const fmtDate = ds => new Date(ds + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortDate = ds => new Date(ds + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// Sydney wall-clock date + time -> real UTC instant (handles daylight saving).
function sydneyToUtc(ds, t) {
  const [y, mo, d] = ds.split('-').map(Number), [h, mi] = t.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wall - 10 * 3600e3;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    const seen = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += wall - seen;
  }
  return new Date(guess);
}
const icsStamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

// A calendar file that works with iPhone, Google and Outlook calendars.
function makeIcs(b, biz) {
  const start = sydneyToUtc(b.date, b.time), end = new Date(start.getTime() + b.minutes * 60e3);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Toilet Barberz//Bookings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${b.id}@toilet-barberz`,
    `DTSTAMP:${icsStamp(new Date())}`,
    `DTSTART:${icsStamp(start)}`,
    `DTEND:${icsStamp(end)}`,
    `SUMMARY:${icsText(`${b.serviceName} at ${biz.name}`)}`,
    `LOCATION:${icsText(biz.address)}`,
    `DESCRIPTION:${icsText(`Booking ref ${b.ref}. $${b.price}.` + (b.notes ? `\nYour note: ${b.notes}` : ''))}`,
    'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(`${biz.name} in 2 hours`)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', ''
  ].join('\r\n');
}
function googleCalUrl(b, biz) {
  const start = sydneyToUtc(b.date, b.time), end = new Date(start.getTime() + b.minutes * 60e3);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `${b.serviceName} at ${biz.name}`,
    dates: `${icsStamp(start)}/${icsStamp(end)}`, location: biz.address, details: `Booking ref ${b.ref}` });
  return 'https://calendar.google.com/calendar/render?' + q;
}

async function sendEmail({ to, toName, subject, html, text, ics }) {
  if (!emailReady() || !validEmail(to)) return false;
  const payload = {
    sender: { email: env('EMAIL_FROM'), name: env('EMAIL_FROM_NAME') || 'Toilet Barberz' },
    to: [{ email: to, ...(toName ? { name: toName } : {}) }],
    subject, htmlContent: html, textContent: text
  };
  if (ics) payload.attachment = [{ name: 'booking.ics', content: Buffer.from(ics).toString('base64') }];
  try {
    const r = await fetch(BREVO_URL, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'api-key': env('BREVO_API_KEY'), 'Content-Type': 'application/json; charset=utf-8', accept: 'application/json' },
      body: JSON.stringify(payload) });
    if (!r.ok) { console.error('Email failed:', r.status, (await r.text()).slice(0, 300)); return false; }
    return true;
  } catch (e) { console.error('Email failed:', e.message); return false; }
}

// Australian mobile "0412 345 678" -> "+61412345678". Anything else is skipped.
function auMobile(phone) {
  const d = String(phone || '').replace(/[^\d+]/g, '');
  if (/^04\d{8}$/.test(d)) return '+61' + d.slice(1);
  if (/^\+614\d{8}$/.test(d)) return d;
  if (/^614\d{8}$/.test(d)) return '+' + d;
  return null;
}
async function sendSms(phone, body) {
  const to = auMobile(phone);
  if (!smsReady() || !to) return false;
  try {
    const auth = Buffer.from(env('CLICKSEND_USERNAME') + ':' + env('CLICKSEND_API_KEY')).toString('base64');
    const r = await fetch(CLICKSEND_URL, { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ source: 'toilet-barberz', to, body }] }) });
    if (!r.ok) { console.error('Text failed:', r.status, (await r.text()).slice(0, 300)); return false; }
    return true;
  } catch (e) { console.error('Text failed:', e.message); return false; }
}

// ---------- the messages ----------
function payLines(pay, b) {
  if (pay.method === 'card') return [`Pay $${b.price} by card or Apple Pay: ${pay.url}`];
  if (pay.method === 'payid') return pay.payid
    ? [`Pay $${b.price} by PayID to ${pay.payid}${pay.name ? ` (${pay.name})` : ''}.`, `Put ${b.ref} as the description.`]
    : [`Pay $${b.price} by PayID. The barber will message you the details.`];
  if (pay.method === 'bank') return pay.accountNumber
    ? [`Pay $${b.price} by bank transfer:`, `Name: ${pay.accountName}`, `BSB: ${pay.bsb}`, `Account: ${pay.accountNumber}`, `Put ${b.ref} as the description.`]
    : [`Pay $${b.price} by bank transfer. The barber will message you the details.`];
  return [`Pay $${b.price} in person.${pay.note ? ' ' + pay.note : ''}`];
}
function contactLine(biz, lead = 'Need to change or cancel?') {
  const bits = [];
  if (biz.phone) bits.push(`text ${biz.phone}`);
  if (biz.tiktok) bits.push(`message @${biz.tiktok} on TikTok`);
  if (!bits.length) return '';
  const how = bits.join(' or ');
  return `${lead} ${how[0].toUpperCase() + how.slice(1)}.`;
}
function wrapHtml(title, inner) {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#f7f6f3;font-family:Arial,Helvetica,sans-serif;color:#17171a">
<div style="max-width:520px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border:1px solid #e7e4dd;border-radius:14px;padding:24px">
<h2 style="margin:0 0 14px;font-size:20px">${esc(title)}</h2>${inner}</div>
<p style="color:#8a877f;font-size:12px;text-align:center;margin-top:14px">Toilet Barberz · North Epping</p></div></body></html>`;
}
const row = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#6b6860;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${v}</td></tr>`;

function customerConfirmation(b, biz, pay, siteUrl) {
  const when = `${fmtDate(b.date)} at ${fmtTime(b.time)}`;
  const pl = payLines(pay, b), contact = contactLine(biz);
  const payHtml = pl.map(l => esc(l).replace(/(https:\/\/\S+)/, '<a href="$1" style="color:#17171a">$1</a>')).join('<br>');
  const html = wrapHtml(`You're booked in, ${b.name}!`, `
<table style="border-collapse:collapse;font-size:15px;margin-bottom:16px">
${row('What', esc(b.serviceName) + ' · $' + esc(b.price))}${row('When', esc(when))}${row('Where', esc(biz.address))}${row('Ref', esc(b.ref))}
${b.notes ? row('Your note', esc(b.notes)) : ''}</table>
<div style="background:#f7f6f3;border-radius:10px;padding:14px;font-size:14px;line-height:1.5;margin-bottom:16px">${payHtml}</div>
<p style="font-size:14px;margin:0 0 16px">
<a href="${esc(googleCalUrl(b, biz))}" style="display:inline-block;background:#17171a;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">Add to Google Calendar</a>
<br><span style="color:#6b6860;font-size:13px">iPhone or Outlook: open the booking.ics file attached to this email.</span></p>
${contact ? `<p style="font-size:14px;color:#6b6860;margin:0">${esc(contact)}</p>` : ''}
<p style="font-size:14px;margin:16px 0 0">See you then! ✂️</p>`);
  const text = [`You're booked in, ${b.name}!`, '', `${b.serviceName} ($${b.price})`, when, biz.address, `Ref: ${b.ref}`,
    ...(b.notes ? [`Your note: ${b.notes}`] : []), '', ...pl, '', `Add to calendar: ${googleCalUrl(b, biz)}`, '', contact, '', 'See you then!'].join('\n');
  return { subject: `Booked: ${b.serviceName}, ${shortDate(b.date)} at ${fmtTime(b.time)}`, html, text };
}

function barberAlert(b, siteUrl) {
  const when = `${fmtDate(b.date)} at ${fmtTime(b.time)}`;
  const contact = [b.phone, b.email, b.social].filter(Boolean).join(' · ');
  const html = wrapHtml(`New booking: ${b.name}`, `
<table style="border-collapse:collapse;font-size:15px">
${row('What', esc(b.serviceName) + ' · $' + esc(b.price))}${row('When', esc(when))}${row('Contact', esc(contact || 'none left'))}
${row('Paying', esc(b.payLabel))}${row('Ref', esc(b.ref))}${b.notes ? row('Note', esc(b.notes)) : ''}</table>
${siteUrl ? `<p style="margin:18px 0 0"><a href="${esc(siteUrl)}/admin" style="color:#17171a;font-weight:600">Open the dashboard</a></p>` : ''}`);
  const text = [`New booking: ${b.name}`, `${b.serviceName} ($${b.price})`, when, `Contact: ${contact || 'none left'}`,
    `Paying: ${b.payLabel}`, `Ref: ${b.ref}`, ...(b.notes ? [`Note: ${b.notes}`] : []), ...(siteUrl ? ['', siteUrl + '/admin'] : [])].join('\n');
  return { subject: `New booking: ${b.name}, ${shortDate(b.date)} ${fmtTime(b.time)}`, html, text };
}

function customerCancelled(b, biz) {
  const when = `${fmtDate(b.date)} at ${fmtTime(b.time)}`, contact = contactLine(biz, 'Want a new time?');
  const html = wrapHtml('Your booking was cancelled', `
<p style="font-size:15px;margin:0 0 12px">Hi ${esc(b.name)}, your <b>${esc(b.serviceName)}</b> on <b>${esc(when)}</b> (ref ${esc(b.ref)}) has been cancelled.</p>
${contact ? `<p style="font-size:14px;color:#6b6860;margin:0">${esc(contact)}</p>` : ''}`);
  const text = `Hi ${b.name}, your ${b.serviceName} on ${when} (ref ${b.ref}) has been cancelled.\n${contact}`;
  return { subject: `Cancelled: ${b.serviceName}, ${shortDate(b.date)}`, html, text };
}

// Sent about an hour after the cut: "How was it? Leave a review".
function reviewRequest(b, biz, siteUrl) {
  const link = `${siteUrl}/?review=${encodeURIComponent(b.ref)}#reviews`;
  const starLinks = [5, 4, 3, 2, 1].map(() => '★').join('');
  const html = wrapHtml(`Thanks for coming in, ${b.name}!`, `
<p style="font-size:15px;margin:0 0 14px;line-height:1.5">Hope you're happy with your <b>${esc(b.serviceName)}</b>. If you've got a minute, a quick review really helps ${esc(biz.name)} get more customers.</p>
<p style="font-size:30px;color:#9a7640;letter-spacing:3px;margin:0 0 14px">${starLinks}</p>
<p style="margin:0 0 16px"><a href="${esc(link)}" style="display:inline-block;background:#17171a;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Leave a review</a></p><p style="font-size:14px;margin:16px 0 0">See you next time! ✂️</p>`);
  const text = [`Thanks for coming in, ${b.name}!`, '', `Hope you're happy with your ${b.serviceName}. If you've got a minute, a quick review really helps ${biz.name} get more customers.`,
    '', `Leave a review: ${link}`, '', 'See you next time!'].join('\n');
  return { subject: `How was your cut, ${b.name}?`, html, text };
}
async function askForReview(b, { biz, siteUrl }) {
  if (!b.email || !siteUrl) return false;
  return sendEmail({ to: b.email, toName: b.name, ...reviewRequest(b, biz, siteUrl) });
}

// Called after a booking is saved. Never throws.
function bookingMade(b, { biz, pay, notifyEmail, siteUrl, payLabel }) {
  const ics = makeIcs(b, biz);
  if (b.email) { const m = customerConfirmation(b, biz, pay, siteUrl); sendEmail({ to: b.email, toName: b.name, ...m, ics }); }
  if (notifyEmail) { const m = barberAlert({ ...b, payLabel }, siteUrl); sendEmail({ to: notifyEmail, ...m }); }
  if (b.phone) sendSms(b.phone, `Hi ${b.name}, you're booked at ${biz.name}: ${b.serviceName}, ${shortDate(b.date)} ${fmtTime(b.time)}. Ref ${b.ref}. ${contactLine(biz)}`.trim());
}
function bookingCancelled(b, { biz }) {
  if (b.email) sendEmail({ to: b.email, toName: b.name, ...customerCancelled(b, biz) });
  if (b.phone) sendSms(b.phone, `Hi ${b.name}, your ${biz.name} booking on ${shortDate(b.date)} ${fmtTime(b.time)} was cancelled. ${contactLine(biz, 'Want a new time?')}`.trim());
}

module.exports = { emailReady, smsReady, validEmail, makeIcs, googleCalUrl, sendEmail, bookingMade, bookingCancelled, askForReview, sydneyToUtc };
