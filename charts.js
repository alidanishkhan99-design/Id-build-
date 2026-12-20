// ID - tiny SVG charts (no libraries, work offline)
import { esc, money } from './util.js';

export const PALETTE = ['#1b2b5e', '#3f6db5', '#7ea6d9', '#b08a3e', '#7a8aa6', '#a0405a', '#2f8f83'];

/** Donut chart + legend. items = [{label, value}] (values > 0 only) */
export function donutHTML(items, { total = null } = {}) {
  const rows = items.filter((i) => i.value > 0);
  const sum = total ?? rows.reduce((a, b) => a + b.value, 0);
  if (!rows.length || sum <= 0) return '<div class="empty">No expenses in this period.</div>';
  const R = 15.915; // circumference = 100
  let offset = 25; // start at top
  const arcs = rows.map((r, i) => {
    const pct = (r.value / sum) * 100;
    const a = `<circle cx="21" cy="21" r="${R}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="6" stroke-dasharray="${pct} ${100 - pct}" stroke-dashoffset="${offset}"></circle>`;
    offset -= pct; if (offset < 0) offset += 100;
    return a;
  }).join('');
  const legend = rows.map((r, i) => `
    <div class="li"><span class="sw" style="background:${PALETTE[i % PALETTE.length]}"></span><span>${esc(r.label)}</span>
    <b>${money(r.value)} <small class="muted">${((r.value / sum) * 100).toFixed(0)}%</small></b></div>`).join('');
  return `<div class="donut-wrap">
    <svg viewBox="0 0 42 42" role="img" aria-label="Expense breakdown">
      <circle cx="21" cy="21" r="${R}" fill="none" stroke="#eaeff6" stroke-width="6"></circle>${arcs}
      <text x="21" y="20" text-anchor="middle" font-size="3.2" fill="#5b6a86">Total</text>
      <text x="21" y="25" text-anchor="middle" font-size="3.6" font-weight="700" fill="#0c1530">${shortMoney(sum)}</text>
    </svg><div class="legend">${legend}</div></div>`;
}

export function shortMoney(n) {
  const a = Math.abs(n);
  if (a >= 1e7) return '₹' + (n / 1e7).toFixed(2) + 'Cr';
  if (a >= 1e5) return '₹' + (n / 1e5).toFixed(2) + 'L';
  if (a >= 1e3) return '₹' + (n / 1e3).toFixed(1) + 'k';
  return '₹' + Math.round(n);
}

/** Bar chart. data = [{label, value}] */
export function barsHTML(data, { color = '#1b2b5e' } = {}) {
  if (!data.length || data.every((d) => !d.value)) return '<div class="empty">No data for this period.</div>';
  const W = 600, H = 170, padL = 6, padB = 22, padT = 14;
  const max = Math.max(...data.map((d) => d.value), 1);
  const bw = (W - padL * 2) / data.length;
  const every = Math.ceil(data.length / 12);
  const bars = data.map((d, i) => {
    const h = Math.max(d.value > 0 ? 2 : 0, (d.value / max) * (H - padB - padT));
    const x = padL + i * bw + bw * 0.12;
    const y = H - padB - h;
    const lab = i % every === 0 ? `<text x="${x + bw * 0.38}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#5b6a86">${esc(d.label)}</text>` : '';
    return `<rect x="${x}" y="${y}" width="${bw * 0.76}" height="${h}" rx="2" fill="${color}"><title>${esc(d.label)}: ${money(d.value)}</title></rect>${lab}`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily totals" preserveAspectRatio="none">
    <line x1="${padL}" y1="${H - padB}" x2="${W - padL}" y2="${H - padB}" stroke="#d6dfeb"/>
    <text x="${W - padL}" y="10" text-anchor="end" font-size="10" fill="#5b6a86">max ${shortMoney(max)}</text>${bars}</svg>`;
}
