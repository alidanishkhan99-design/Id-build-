// ID - Monthly financial reports: month cards -> full statement, close month, PDF / CSV export
import { esc, money, signedMoney, fmtDate, fmtDay, fmtDateTime, monthLabel, monthStart, monthEnd, todayIn, plainNum } from './util.js';
import { state, isAdmin, can, rpc, query, fetchAll, tz, catById, methodLabel, userName, refreshLock } from './db.js';
import { toast, toastError, loadingHTML, errorHTML, confirmDialog, busy } from './ui.js';
import { summaryLines, expenseBreakdown, statementPDF, statementCSVRows, exportCSV, deliverFile } from './exporter.js';
import { donutHTML } from './charts.js';
import { txnRowHTML, bindTxnRows } from './view-transactions.js';

export async function mount(view) {
  let overview = [];

  const helpers = () => ({ tz: tz(), catName: (id) => catById(id)?.name || '', methodLabel, userName });

  // ------------------------------------------------------------ month cards
  async function showCards() {
    view.innerHTML = loadingHTML();
    try { overview = await rpc('monthly_overview'); } catch (e) { view.innerHTML = errorHTML(e); const b = view.querySelector('#retry-btn'); if (b) b.addEventListener('click', showCards); return; }
    const years = [...new Set(overview.map((m) => m.year))].sort((a, b) => b - a);
    const today = todayIn(tz());
    view.innerHTML = `
      <div class="page-head"><div><h1>Monthly Financial Reports</h1><div class="sub">Tap a month to open its full statement. Balances are calculated from the ledger.</div></div></div>
      <div class="card mb"><div class="card-head"><h3>Custom date range</h3></div>
        <div class="field-row"><label class="field"><span>From</span><input type="date" id="rf" value="${today.slice(0, 8)}01"></label><label class="field"><span>To</span><input type="date" id="rt" value="${today}"></label></div>
        <button class="btn btn-ghost" id="rgo">View statement for this range</button></div>
      ${years.map((y) => `<h2 style="margin:1rem 0 .6rem">${y}</h2><div class="month-grid">${overview.filter((m) => m.year === y).slice().reverse().map((m) => `
        <button class="month-card ${m.is_current ? 'current' : ''}" data-y="${m.year}" data-m="${m.month}">
          <h3>${esc(monthLabel(m.year, m.month))} ${m.is_current ? '<span class="badge navy">Current</span>' : m.closed ? '<span class="badge green">Closed</span>' : '<span class="badge">Open</span>'}</h3>
          <div class="kv"><span class="muted">Opening</span><span class="num">${money(m.opening)}</span></div>
          <div class="kv"><span class="muted">Credits</span><span class="num credit">+${money(m.credits)}</span></div>
          <div class="kv"><span class="muted">Debits</span><span class="num debit">−${money(m.debits)}</span></div>
          <div class="kv close"><span>Closing</span><span class="num">${money(m.closing)}</span></div>
        </button>`).join('')}</div>`).join('')}
      ${overview.length ? '' : '<div class="empty">No months yet.</div>'}`;
    view.querySelectorAll('.month-card').forEach((c) => c.addEventListener('click', () => showStatement({ y: +c.dataset.y, m: +c.dataset.m })));
    view.querySelector('#rgo').addEventListener('click', () => {
      const f = view.querySelector('#rf').value, t = view.querySelector('#rt').value;
      if (!f || !t || f > t) return toastError(new Error('Choose a valid start and end date.'));
      showStatement({ from: f, to: t });
    });
  }

  // ------------------------------------------------------------ statement
  async function showStatement(sel) {
    view.innerHTML = loadingHTML('Preparing statement…');
    const isMonth = !!sel.y;
    const from = isMonth ? monthStart(sel.y, sel.m) : sel.from;
    const to = isMonth ? monthEnd(sel.y, sel.m) : sel.to;
    const title = isMonth ? `Monthly Financial Statement - ${monthLabel(sel.y, sel.m)}` : 'Financial Statement - custom range';
    let st, txns, closing = null;
    try {
      [st, txns] = await Promise.all([
        rpc('period_statement', { p_from: from, p_to: to }),
        fetchAll((c) => c.from('transactions').select('*').gte('txn_date', from).lte('txn_date', to).order('txn_at', { ascending: true }))
      ]);
      if (isMonth) {
        const rows = await query((c) => c.from('monthly_closings').select('id,year,month,closing_balance,closed_at,closed_by,period_end,status').eq('year', sel.y).eq('month', sel.m).eq('status', 'closed').limit(1));
        closing = rows[0] || null;
      }
    } catch (e) {
      view.innerHTML = `<button class="btn btn-ghost" id="back">← Back</button><div style="margin-top:1rem">${errorHTML(e)}</div>`;
      view.querySelector('#back').addEventListener('click', showCards);
      const b = view.querySelector('#retry-btn'); if (b) b.addEventListener('click', () => showStatement(sel));
      return;
    }

    const byDate = {};
    txns.forEach((t) => { (byDate[t.txn_date] = byDate[t.txn_date] || []).push(t); });
    const byId = new Map(txns.map((t) => [t.id, t]));
    const idx = overview.findIndex((m) => isMonth && m.year === sel.y && m.month === sel.m);
    const prevClosed = idx <= 0 || overview[idx - 1]?.closed;
    const monthOver = isMonth && monthEnd(sel.y, sel.m) < todayIn(tz());
    const latestClosed = [...overview].reverse().find((m) => m.closed);
    const canClose = isAdmin() && isMonth && !closing && monthOver && prevClosed;
    const canReopen = isAdmin() && isMonth && closing && latestClosed && latestClosed.year === sel.y && latestClosed.month === sel.m;
    const label = isMonth ? monthLabel(sel.y, sel.m) : `${fmtDate(from)} – ${fmtDate(to)}`;

    view.innerHTML = `
      <div class="page-head">
        <div class="row"><button class="btn btn-ghost btn-sm" id="back">← Months</button>
          <div><h1>${esc(label)}</h1><div class="sub">${esc(fmtDate(st.effective_from))} – ${esc(fmtDate(st.to))} ${closing ? '· <span class="badge green">Closed</span>' : isMonth && sel.y === +todayIn(tz()).slice(0, 4) && sel.m === +todayIn(tz()).slice(5, 7) ? '· <span class="badge navy">Current month – updates live</span>' : ''}</div></div></div>
        <div class="row wrap">
          <button class="btn btn-ghost btn-sm" id="pdf">PDF</button>
          <button class="btn btn-ghost btn-sm" id="csv">Excel / CSV</button>
          ${canClose ? '<button class="btn btn-primary btn-sm" id="close">Close month</button>' : ''}
          ${canReopen ? '<button class="btn btn-ghost btn-sm" id="reopen" style="color:var(--red)">Reopen</button>' : ''}
        </div>
      </div>
      ${st.before_start ? '<div class="notice">This period is before the business opening date, so there is nothing to show.</div>' : ''}
      ${st.effective_from !== from && !st.before_start ? `<div class="notice info mb">The ledger starts on ${esc(fmtDate(st.effective_from))}; earlier days are not part of the statement.</div>` : ''}
      <div class="grid grid-4">
        <div class="stat"><div class="lbl">Opening balance</div><div class="val">${money(st.opening)}</div></div>
        <div class="stat is-credit"><div class="lbl">Total credits</div><div class="val">+${money(st.credits)}</div></div>
        <div class="stat is-debit"><div class="lbl">Total debits</div><div class="val">−${money(st.debits)}</div></div>
        <div class="stat"><div class="lbl">Closing balance</div><div class="val">${money(st.closing)}</div></div>
      </div>
      <p class="muted small center">Closing Balance = Opening Balance + Credits − Debits${isMonth ? ' · Next month opens with this closing balance' : ''}</p>
      ${closing ? `<div class="notice info mb">Closed on ${esc(fmtDateTime(closing.closed_at, tz()))} by ${esc(userName(closing.closed_by))}. Snapshot closing balance ${money(closing.closing_balance)} ${Math.abs(Number(closing.closing_balance) - Number(st.closing)) < 0.005 ? '✔ matches the ledger.' : '<b style="color:var(--red)">⚠ differs from the ledger — please check the audit log.</b>'}</div>` : ''}
      <div class="chart-row">
        <div class="card"><div class="card-head"><h3>Overall summary</h3></div>
          ${summaryLines(st).map((l) => l.t === 'head' ? `<div class="stmt-row head"><span>${esc(l.label)}</span><span></span></div>`
            : `<div class="stmt-row ${l.t === 'sum' ? 'sum' : ''} ${l.t === 'final' ? 'final' : ''}"><span>${esc(l.label)}</span><span class="num ${l.cls || ''}">${money(l.value)}</span></div>`).join('')}
          <div class="stmt-row"><span class="muted">Closing cash</span><span class="num">${money(st.closing_cash)}</span></div>
          <div class="stmt-row"><span class="muted">Closing bank / UPI</span><span class="num">${money(st.closing_bank)}</span></div>
        </div>
        <div class="card"><div class="card-head"><h3>Monthly expense breakdown</h3></div>${donutHTML(expenseBreakdown(st))}</div>
      </div>
      <div class="card mt"><div class="card-head"><h2>Daily statement</h2><span class="muted small">Every calendar day · tap a day to see its transactions</span></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th class="num">Opening</th><th class="num">Credits</th><th class="num">Debits</th><th class="num">Closing</th></tr></thead><tbody>
        ${st.daily.map((d) => `<tr class="${d.count ? 'clickable' : 'zero'}" data-d="${d.date}"><td>${esc(fmtDay(d.date))}${d.count ? ` <span class="badge">${d.count}</span>` : ''}</td>
          <td class="num">${plainNum(d.opening)}</td><td class="num ${d.credits ? 'credit' : ''}">${d.credits ? plainNum(d.credits) : '–'}</td>
          <td class="num ${d.debits ? 'debit' : ''}">${d.debits ? plainNum(d.debits) : '–'}</td><td class="num"><b>${plainNum(d.closing)}</b></td></tr>`).join('')}
        </tbody></table></div></div>`;

    view.querySelector('#back').addEventListener('click', showCards);
    view.querySelectorAll('tr.clickable').forEach((tr) => tr.addEventListener('click', () => {
      const next = tr.nextElementSibling;
      if (next && next.classList.contains('daydetail')) { next.remove(); return; }
      const row = document.createElement('tr'); row.className = 'daydetail';
      row.innerHTML = `<td colspan="5"><div class="txn-list">${(byDate[tr.dataset.d] || []).map(txnRowHTML).join('')}</div></td>`;
      tr.after(row);
      bindTxnRows(row, (id) => byId.get(id), () => showStatement(sel));
    }));

    const fname = `ID-${isMonth ? `${sel.y}-${String(sel.m).padStart(2, '0')}` : `${from}-to-${to}`}`;
    view.querySelector('#pdf').addEventListener('click', async (e) => {
      try {
        const blob = await busy(e.currentTarget, statementPDF({ business: state.settings.business_name, title, st, txns, helpers: helpers() }));
        await deliverFile(blob, `${fname}.pdf`);
      } catch (err) { toastError(err); }
    });
    view.querySelector('#csv').addEventListener('click', async () => {
      try { await exportCSV(`${fname}.csv`, statementCSVRows({ business: state.settings.business_name, title, st, txns, helpers: helpers() })); } catch (err) { toastError(err); }
    });
    const closeBtn = view.querySelector('#close');
    if (closeBtn) closeBtn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: `Close ${label}?`, confirmText: 'Close month',
        message: `A snapshot of this month is saved and the month is <b>locked</b>: no entries can be added, edited or reversed in it. Later corrections must be posted as adjustments in the current month.<br><br>Closing balance: <b>${money(st.closing)}</b>`
      });
      if (!ok) return;
      try { await busy(closeBtn, rpc('close_month', { p_year: sel.y, p_month: sel.m })); await refreshLock(); toast(`${label} closed`, 'success'); await showCards(); await showStatement(sel); } catch (e) { toastError(e); }
    });
    const reopenBtn = view.querySelector('#reopen');
    if (reopenBtn) reopenBtn.addEventListener('click', async () => {
      const reason = await confirmDialog({ title: `Reopen ${label}?`, danger: true, confirmText: 'Reopen', message: 'The month is unlocked so entries can be corrected. The reopening is recorded in the audit log.', input: { label: 'Reason for reopening', required: true } });
      if (!reason) return;
      try { await busy(reopenBtn, rpc('reopen_month', { p_year: sel.y, p_month: sel.m, p_reason: reason })); await refreshLock(); toast(`${label} reopened`, 'success'); await showCards(); await showStatement(sel); } catch (e) { toastError(e); }
    });
  }

  await showCards();
  return { refresh: () => { if (view.querySelector('.month-grid')) showCards(); } };
}
