// ID - small helper functions (formatting, dates, calculator maths)

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function uuid() {
  if (crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---------- money ----------
const nf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const round2 = (n) => Math.round((num(n) + Number.EPSILON) * 100) / 100;

/** ₹1,23,456.00  (negative numbers get a − sign) */
export function money(n) {
  const v = round2(n);
  return (v < 0 ? '−' : '') + '₹' + nf.format(Math.abs(v));
}
/** +₹500.00 for credit, −₹500.00 for debit */
export function signedMoney(direction, amount) {
  return (direction === 'credit' ? '+' : '−') + '₹' + nf.format(Math.abs(num(amount)));
}
export const plainNum = (n) => nf.format(num(n));
export const qty = (n) => nf0.format(num(n));
/** plain number for CSV / PDF (no symbol) */
export const csvNum = (n) => round2(n).toFixed(2);

// ---------- dates (all dates are 'YYYY-MM-DD' strings in the business time zone) ----------
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m) => MONTHS[m - 1];
export const monthLabel = (y, m) => `${MONTHS[m - 1]} ${y}`;
export const pad = (n) => String(n).padStart(2, '0');

export function strToDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); }
export function dateToStr(d) { return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
export function addDays(s, n) { const d = strToDate(s); d.setUTCDate(d.getUTCDate() + n); return dateToStr(d); }
export function monthStart(y, m) { return `${y}-${pad(m)}-01`; }
export function monthEnd(y, m) { return dateToStr(new Date(Date.UTC(y, m, 0, 12))); }

const fDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fDay = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const fmtDate = (s) => (s ? fDate.format(strToDate(String(s).slice(0, 10))) : '');
export const fmtDay = (s) => (s ? fDay.format(strToDate(String(s).slice(0, 10))) : '');

export function fmtDateTime(iso, tz) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz || 'Asia/Kolkata'
  }).format(new Date(iso));
}
export function fmtTime(iso, tz) {
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz || 'Asia/Kolkata' }).format(new Date(iso));
}

function partsIn(date, tz) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date).forEach((x) => { p[x.type] = x.value; });
  if (p.hour === '24') p.hour = '00';
  return p;
}
export function todayIn(tz) { const p = partsIn(new Date(), tz); return `${p.year}-${p.month}-${p.day}`; }
/** value for <input type="datetime-local"> showing "now" in the business time zone */
export function nowInput(tz) { const p = partsIn(new Date(), tz); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; }
export function isoToInput(iso, tz) { const p = partsIn(new Date(iso), tz); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; }
/** the wall-clock time typed in the box is read as business-time-zone time */
export function inputToISO(local, tz) {
  const [d, t] = local.split('T'); const [y, mo, da] = d.split('-').map(Number); const [h, mi] = (t || '00:00').split(':').map(Number);
  const asUTC = Date.UTC(y, mo - 1, da, h, mi);
  const p = partsIn(new Date(asUTC), tz);
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(asUTC - (shown - asUTC)).toISOString();
}

/** Today / Yesterday / Last 7 days / This month  ->  {from,to} */
export function rangeFor(preset, tz) {
  const today = todayIn(tz);
  const [y, m] = today.split('-').map(Number);
  switch (preset) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const d = addDays(today, -1); return { from: d, to: d }; }
    case 'last7': return { from: addDays(today, -6), to: today };
    case 'month': return { from: monthStart(y, m), to: today };
    default: return { from: today, to: today };
  }
}

// ---------- calculator ----------
/** Safe evaluation of "1200+300×2-50". Returns a number (2 decimals) or null. No eval(). */
export function calcEval(expr) {
  if (!expr) return null;
  const s = String(expr).replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const re = /(\d+\.?\d*|\.\d+)|([+\-*/])/g;
  const tokens = []; let m; let used = '';
  while ((m = re.exec(s))) { tokens.push(m[1] !== undefined ? parseFloat(m[1]) : m[2]); used += m[0]; }
  if (used !== s || !tokens.length) return null;
  if (typeof tokens[tokens.length - 1] === 'string') tokens.pop();        // trailing operator
  if (!tokens.length || typeof tokens[0] === 'string') return null;
  // first pass: * and /
  const stack = [tokens[0]];
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i]; const b = tokens[i + 1];
    if (typeof op !== 'string' || typeof b !== 'number') return null;
    if (op === '*') stack.push(stack.pop() * b);
    else if (op === '/') { if (b === 0) return null; stack.push(stack.pop() / b); }
    else { stack.push(op); stack.push(b); }
  }
  let r = stack[0];
  for (let i = 1; i < stack.length; i += 2) r = stack[i] === '+' ? r + stack[i + 1] : r - stack[i + 1];
  if (!Number.isFinite(r)) return null;
  return Math.round((r + Number.EPSILON) * 100) / 100;
}

export function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30); }

/** Friendly message for any error coming from Supabase / network */
export function niceError(e) {
  const msg = (e && (e.message || e.error_description || e.details)) || String(e || 'Something went wrong');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return 'No internet connection. Please check your network and try again.';
  if (/jwt expired|invalid jwt|not authenticated/i.test(msg)) return 'Your session has expired. Please sign in again.';
  if (/permission denied|row-level security/i.test(msg)) return 'You do not have permission to do that.';
  if (/duplicate key value/i.test(msg)) return 'That already exists.';
  return msg.replace(/^error:\s*/i, '');
}
