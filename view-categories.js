// ID - Category reports (Sales, Labour, Material, Expenditure, Fabric)
import { esc, money, rangeFor, fmtDate, fmtDay, fmtDateTime, addDays } from './util.js';
import { state, rpc, fetchAll, tz, catByCode, methodLabel, userName } from './db.js';
import { loadingHTML, errorHTML, toastError } from './ui.js';
import { txnRowHTML, bindTxnRows } from './view-transactions.js';
import { donutHTML, barsHTML } from './charts.js';
import { exportCSV, transactionRows } from './exporter.js';

const CODES = ['sales', 'labour', 'material', 'expenditure', 'fabric'];

export async function mount(view) {
  const F = { preset: 'month', ...rangeFor('month', tz()), code: 'sales' };
  const byId = new Map();
  let summary = [], records = [], shown = 40;

  view.innerHTML = `
    <div class="page-head"><div><h1>Category Reports</h1><div class="sub" id="rng"></div></div>
      <button class="btn btn-ghost" id="csv">Export CSV</button></div>
    <div class="chips" id="presets">
      ${[['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['month', 'This month'], ['custom', 'Custom range']].map(([k, l]) => `<button class="chip ${k === 'month' ? 'active' : ''}" data-p="${k}">${l}</button>`).join('')}
    </div>
    <div class="field-row" id="custom" hidden><label class="field"><span>From</span><input type="date" id="from"></label><label class="field"><span>To</span><input type="date" id="to"></label></div>
    <div id="body">${loadingHTML()}</div>`;
  const body = view.querySelector('#body');

  async function load() {
    view.querySelector('#rng').textContent = F.from === F.to ? fmtDay(F.from) : `${fmtDate(F.from)} – ${fmtDate(F.to)}`;
    body.innerHTML = loadingHTML();
    try {
      const cat = catByCode(F.code);
      const [s, recs] = await Promise.all([
        rpc('category_summary', { p_from: F.from, p_to: F.to }),
        fetchAll((c) => c.from('transactions').select('*').eq('status', 'active').eq('category_id', cat.id).gte('txn_date', F.from).lte('txn_date', F.to).order('txn_at', { ascending: false }))
      ]);
      summary = s; records = recs; shown = 40; records.forEach((t) => byId.set(t.id, t));
      draw();
    } catch (e) { body.innerHTML = errorHTML(e); const b = body.querySelector('#retry-btn'); if (b) b.addEventListener('click', load); }
  }

  function draw() {
    const cur = summary.find((c) => c.code === F.code);
    const expense = summary.filter((c) => c.direction === 'debit' && ['labour', 'material', 'expenditure', 'fabric'].includes(c.code));
    const days = {};
    records.forEach((t) => { days[t.txn_date] = (days[t.txn_date] || 0) + Number(t.amount); });
    const series = []; let d = F.from; let guard = 0;
    while (d <= F.to && guard++ < 92) { series.push({ label: d.slice(8) + '/' + d.slice(5, 7), value: days[d] || 0 }); d = addDays(d, 1); }
    const totalExpense = expense.reduce((a, b) => a + Number(b.total), 0);
    body.innerHTML = `
      <div class="cat-cards">${CODES.map((code) => {
        const c = summary.find((x) => x.code === code) || { name: code, total: 0, count: 0, direction: 'debit' };
        return `<button class="cat-card ${code === F.code ? 'active' : ''}" data-code="${code}"><div class="n">${esc(c.name)}</div>
          <div class="v ${c.direction}">${money(c.total)}</div><div class="c">${c.count} transaction${c.count === 1 ? '' : 's'}</div></button>`;
      }).join('')}</div>
      <div class="chart-row mt">
        <div class="card"><div class="card-head"><h3>Expense chart</h3><span class="muted small">Labour · Material · Expenditure · Fabric</span></div>
          ${donutHTML(expense.map((c) => ({ label: c.name, value: Number(c.total) })), { total: totalExpense })}</div>
        <div class="card bars"><div class="card-head"><h3>${esc(cur?.name || '')} per day</h3><span class="muted small">${esc(cur ? money(cur.total) : '')}</span></div>
          ${barsHTML(series, { color: cur?.direction === 'credit' ? '#0b7d55' : '#c4303a' })}</div>
      </div>
      <div class="card mt">
        <div class="card-head"><h2>${esc(cur?.name || '')} records</h2><span class="muted small">${cur?.count || 0} · total <b class="${cur?.direction}">${money(cur?.total || 0)}</b></span></div>
        <div class="txn-list" id="recs">${records.length ? records.slice(0, shown).map(txnRowHTML).join('') : '<div class="empty">No records in this period.</div>'}</div>
        ${records.length > shown ? '<div class="center mt-s"><button class="btn btn-ghost" id="more">Show more</button></div>' : ''}
      </div>`;
    bindTxnRows(body.querySelector('#recs'), (id) => byId.get(id), load);
    const more = body.querySelector('#more'); if (more) more.addEventListener('click', () => { shown += 60; draw(); });
    body.querySelectorAll('[data-code]').forEach((b) => b.addEventListener('click', () => { F.code = b.dataset.code; load(); }));
  }

  view.querySelector('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    F.preset = b.dataset.p;
    view.querySelectorAll('#presets .chip').forEach((c) => c.classList.toggle('active', c === b));
    view.querySelector('#custom').hidden = F.preset !== 'custom';
    if (F.preset !== 'custom') { Object.assign(F, rangeFor(F.preset, tz())); load(); }
    else { view.querySelector('#from').value = F.from; view.querySelector('#to').value = F.to; }
  });
  const custom = () => {
    const f = view.querySelector('#from').value, t = view.querySelector('#to').value;
    if (f && t && f <= t) { F.from = f; F.to = t; load(); } else if (f && t) toastError(new Error('The end date is before the start date.'));
  };
  view.querySelector('#from').addEventListener('change', custom);
  view.querySelector('#to').addEventListener('change', custom);

  view.querySelector('#csv').addEventListener('click', async () => {
    try {
      const rows = transactionRows(records, { tz: tz(), catName: (id) => state.categories.find((c) => c.id === id)?.name || '', methodLabel, userName });
      await exportCSV(`ID-${F.code}-${F.from}-to-${F.to}.csv`, rows);
    } catch (e) { toastError(e); }
  });

  await load();
  return { refresh: load };
}
