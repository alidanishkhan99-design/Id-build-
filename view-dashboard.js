// ID - Finance dashboard
import { esc, money, fmtDay, qty } from './util.js';
import { state, can, rpc, query } from './db.js';
import { loadingHTML, errorHTML } from './ui.js';
import { txnRowHTML, bindTxnRows } from './view-transactions.js';

export async function mount(view) {
  const byId = new Map();
  let openRecent = true;
  try { openRecent = localStorage.getItem('id_recent_open') !== '0'; } catch { /* ignore */ }

  async function draw() {
    try {
      const [sum, recent] = await Promise.all([
        rpc('dashboard_summary'),
        query((c) => c.from('transactions').select('*').order('txn_at', { ascending: false }).limit(10))
      ]);
      recent.forEach((t) => byId.set(t.id, t));
      const b = sum.balance, d = sum.day;
      view.innerHTML = `
        <div class="page-head">
          <div><h1>Dashboard</h1><div class="sub">${esc(state.settings.business_name)} · ${esc(fmtDay(sum.today))}</div></div>
          ${can('transactions') ? '<a class="btn btn-primary" href="#/transactions">＋ New transaction</a>' : ''}
        </div>
        <div class="hero">
          <div class="lbl">Current available business balance</div>
          <div class="big">${money(b.total)}</div>
          <div class="split">
            <div><small>Cash in hand</small><b>${money(b.cash)}</b></div>
            <div><small>Bank / UPI</small><b>${money(b.bank)}</b></div>
            <div><small>Total invested capital</small><b>${money(b.invested_capital)}</b></div>
          </div>
        </div>
        <h2 style="margin:1.2rem 0 .6rem">Today</h2>
        <div class="grid grid-4">
          <div class="stat"><div class="lbl">Opening balance</div><div class="val">${money(d.opening)}</div></div>
          <div class="stat is-credit"><div class="lbl">Total credits</div><div class="val">+${money(d.credits).replace('₹', '₹')}</div></div>
          <div class="stat is-debit"><div class="lbl">Total debits</div><div class="val">−${money(d.debits)}</div></div>
          <div class="stat"><div class="lbl">Closing balance</div><div class="val">${money(d.closing)}</div></div>
        </div>
        <div class="card" style="margin-top:1.2rem">
          <div class="card-head"><h2>Recent transactions</h2>
            <div class="row"><a class="small" href="#/transactions">View all</a>
            <button class="collapse-toggle" id="toggle">${openRecent ? 'Collapse ▲' : 'Expand ▼'}</button></div></div>
          <div id="recent" class="txn-list" ${openRecent ? '' : 'hidden'}>${recent.length ? recent.map(txnRowHTML).join('') : '<div class="empty">No transactions yet. Add your first one from the Transactions tab.</div>'}</div>
        </div>`;
      const rec = view.querySelector('#recent');
      bindTxnRows(rec, (id) => byId.get(id), draw);
      view.querySelector('#toggle').addEventListener('click', (e) => {
        openRecent = rec.hidden; rec.hidden = !openRecent;
        e.currentTarget.textContent = openRecent ? 'Collapse ▲' : 'Expand ▼';
        try { localStorage.setItem('id_recent_open', openRecent ? '1' : '0'); } catch { /* ignore */ }
      });
    } catch (e) {
      view.innerHTML = errorHTML(e); const b = view.querySelector('#retry-btn'); if (b) b.addEventListener('click', () => { view.innerHTML = loadingHTML(); draw(); });
    }
  }
  await draw();
  return { refresh: draw };
}
