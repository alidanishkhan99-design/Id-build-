// ID - Settings (administrator): business, opening balance, capital, payment methods, users, month closing, exports, audit log
import { esc, money, fmtDate, fmtDateTime, monthLabel, todayIn, slug, num, csvNum } from './util.js';
import { state, rpc, query, fetchAll, tz, isAdmin, loadReference, refreshLock, MODULES, EXTRA_PERMS, methodLabel, userName, catById } from './db.js';
import { toast, toastError, loadingHTML, errorHTML, confirmDialog, busy } from './ui.js';
import { exportCSV, transactionRows, deliverFile } from './exporter.js';

const TABS = [
  ['business', 'Business'], ['opening', 'Opening balance'], ['capital', 'Capital investment'], ['methods', 'Payment methods'],
  ['users', 'Users & permissions'], ['closing', 'Monthly closing'], ['exports', 'Data exports'], ['audit', 'Audit log']
];

export async function mount(view) {
  if (!isAdmin()) { view.innerHTML = '<div class="empty">Settings are available to administrators only.</div>'; return; }
  let tab = 'business';
  view.innerHTML = `<div class="page-head"><div><h1>Settings</h1><div class="sub">Administrator only</div></div></div>
    <div class="chips subnav" id="tabs">${TABS.map(([k, l]) => `<button class="chip ${k === tab ? 'active' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
    <div id="pane"></div>`;
  const pane = view.querySelector('#pane');
  view.querySelector('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return; tab = b.dataset.t;
    view.querySelectorAll('#tabs .chip').forEach((c) => c.classList.toggle('active', c === b)); show();
  });
  const PANES = { business, opening, capital, methods, users, closing, exports, audit };
  async function show() { pane.innerHTML = loadingHTML(); try { await PANES[tab](pane); } catch (e) { pane.innerHTML = errorHTML(e); const b = pane.querySelector('#retry-btn'); if (b) b.addEventListener('click', show); } }
  await show();
  return { refresh: null };
}

// ------------------------------------------------------------------ business details
async function business(pane) {
  const s = state.settings;
  pane.innerHTML = `<div class="card"><h2 style="margin-bottom:.8rem">Business details</h2><form>
    <label class="field"><span>Business name</span><input name="business_name" value="${esc(s.business_name)}" required></label>
    <label class="field"><span>Address</span><textarea name="address" rows="2">${esc(s.address)}</textarea></label>
    <div class="field-row"><label class="field"><span>Phone</span><input name="phone" value="${esc(s.phone)}"></label>
    <label class="field"><span>Email</span><input name="email" type="email" value="${esc(s.email)}"></label></div>
    <label class="field"><span>GSTIN (optional)</span><input name="gstin" value="${esc(s.gstin)}"></label>
    <button class="btn btn-primary" type="submit">Save</button></form></div>`;
  pane.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try {
      await busy(f.querySelector('button'), query((c) => c.from('business_settings').update({
        business_name: f.business_name.value.trim() || 'My Garment Factory', address: f.address.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), gstin: f.gstin.value.trim()
      }).eq('id', 1)));
      await loadReference(); toast('Business details saved', 'success');
      document.querySelectorAll('.bname, .sidebar .foot').forEach((el) => { el.textContent = state.settings.business_name; });
    } catch (err) { toastError(err); }
  });
}

// ------------------------------------------------------------------ opening balance
async function opening(pane) {
  const s = state.settings;
  pane.innerHTML = `<div class="card"><h2>Initial opening balance</h2>
    <p class="muted small">The money already in the business on the day you start using ID. Everything after this date is calculated from your transactions. It can only be changed until the first month is closed.</p>
    <form><label class="field"><span>Opening date (first day of the ledger)</span><input type="date" name="d" value="${esc(s.opening_date)}" required></label>
    <div class="field-row"><label class="field"><span>Cash in hand (₹)</span><input type="number" step="0.01" inputmode="decimal" name="c" value="${s.opening_cash}"></label>
    <label class="field"><span>Bank / UPI balance (₹)</span><input type="number" step="0.01" inputmode="decimal" name="b" value="${s.opening_bank}"></label></div>
    <p class="small">Total opening balance: <b id="tot">${money(num(s.opening_cash) + num(s.opening_bank))}</b></p>
    <button class="btn btn-primary" type="submit">Save opening balance</button></form></div>`;
  const f = pane.querySelector('form');
  const upd = () => { pane.querySelector('#tot').textContent = money(num(f.c.value) + num(f.b.value)); };
  f.c.addEventListener('input', upd); f.b.addEventListener('input', upd);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!await confirmDialog({ title: 'Save opening balance?', message: 'All balances and statements will start from this figure.', confirmText: 'Save' })) return;
    try {
      await busy(f.querySelector('button'), query((c) => c.from('business_settings').update({ opening_date: f.d.value, opening_cash: num(f.c.value), opening_bank: num(f.b.value) }).eq('id', 1)));
      await loadReference(); toast('Opening balance saved', 'success');
    } catch (err) { toastError(err); }
  });
}

// ------------------------------------------------------------------ capital investment
async function capital(pane) {
  const rows = await query((c) => c.from('investments').select('*').order('investment_date', { ascending: false }));
  const total = rows.filter((r) => r.status === 'active').reduce((a, r) => a + Number(r.amount), 0);
  pane.innerHTML = `<div class="card"><div class="card-head"><h2>Capital investment</h2><b>Invested: ${money(total)}</b></div>
    <p class="muted small">Money the owner puts into the business. It is kept separate from sales and never counted as income. To undo one, reverse its entry in Transactions.</p>
    <form><div class="field-row"><label class="field"><span>Amount (₹)</span><input type="number" step="0.01" inputmode="decimal" name="a" required></label>
    <label class="field"><span>Date</span><input type="date" name="d" value="${todayIn(tz())}" required></label></div>
    <div class="field-row"><label class="field"><span>Payment method</span><select name="m">${state.methods.filter((m) => m.active).map((m) => `<option value="${m.code}">${esc(m.label)}</option>`).join('')}</select></label>
    <label class="field"><span>Note</span><input name="n" maxlength="150" placeholder="e.g. Owner capital, machinery"></label></div>
    <label class="check"><input type="checkbox" name="o"><span>Already included in the opening balance (no cash entry is created)</span></label>
    <button class="btn btn-primary" type="submit">Add investment</button></form></div>
    <div class="card"><h3 style="margin-bottom:.5rem">Investment records</h3>
    ${rows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th class="num">Amount</th><th>Method</th><th>Note</th><th>Status</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.status === 'reversed' ? 'zero' : ''}"><td>${esc(fmtDate(r.investment_date))}</td><td class="num">${money(r.amount)}</td><td>${esc(methodLabel(r.payment_method))}</td>
      <td>${esc(r.note)}${r.in_opening ? ' <span class="badge">in opening balance</span>' : ''}</td><td>${r.status === 'reversed' ? '<span class="badge red">Reversed</span>' : '<span class="badge green">Active</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No investments recorded.</div>'}</div>`;
  pane.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try {
      await busy(f.querySelector('button'), rpc('add_investment', { p_amount: num(f.a.value), p_date: f.d.value, p_method: f.m.value, p_note: f.n.value, p_in_opening: f.o.checked }));
      toast('Investment recorded', 'success'); await capital(pane);
    } catch (err) { toastError(err); }
  });
}

// ------------------------------------------------------------------ payment methods
async function methods(pane) {
  await loadReference();
  pane.innerHTML = `<div class="card"><h2>Payment methods</h2>
    <p class="muted small">Each method counts toward either the Cash balance or the Bank balance.</p>
    ${state.methods.map((m) => `<div class="user-card" data-code="${m.code}"><div class="field-row">
      <label class="field"><span>Name</span><input class="m-label" value="${esc(m.label)}"></label>
      <label class="field"><span>Counts toward</span><select class="m-acc"><option value="cash" ${m.account === 'cash' ? 'selected' : ''}>Cash balance</option><option value="bank" ${m.account === 'bank' ? 'selected' : ''}>Bank balance</option></select></label></div>
      <label class="check"><input type="checkbox" class="m-act" ${m.active ? 'checked' : ''}><span>Active (shown when entering transactions)</span></label>
      <button class="btn btn-ghost btn-sm m-save">Save</button></div>`).join('')}
    <h3 style="margin:1rem 0 .5rem">Add a payment method</h3>
    <form class="add"><div class="field-row"><label class="field"><span>Name</span><input name="l" placeholder="e.g. Cheque" required></label>
    <label class="field"><span>Counts toward</span><select name="a"><option value="bank">Bank balance</option><option value="cash">Cash balance</option></select></label></div>
    <button class="btn btn-primary" type="submit">Add</button></form></div>`;
  pane.querySelectorAll('.user-card').forEach((card) => card.querySelector('.m-save').addEventListener('click', async (e) => {
    try {
      await busy(e.currentTarget, query((c) => c.from('payment_methods').update({
        label: card.querySelector('.m-label').value.trim(), account: card.querySelector('.m-acc').value, active: card.querySelector('.m-act').checked
      }).eq('code', card.dataset.code)));
      await loadReference(); toast('Saved', 'success');
    } catch (err) { toastError(err); }
  }));
  pane.querySelector('form.add').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; const code = slug(f.l.value);
    if (!code) return toastError(new Error('Enter a name.'));
    try {
      await busy(f.querySelector('button'), query((c) => c.from('payment_methods').insert({ code, label: f.l.value.trim(), account: f.a.value, sort_order: state.methods.length + 1 })));
      toast('Payment method added', 'success'); await methods(pane);
    } catch (err) { toastError(err); }
  });
}

// ------------------------------------------------------------------ users & permissions
async function users(pane) {
  const profiles = await query((c) => c.from('profiles').select('*').order('created_at'));
  pane.innerHTML = `<div class="card"><h2>Users & permissions</h2>
    <div class="notice info" style="margin:.6rem 0 1rem"><b>To add a person:</b> Supabase dashboard → Authentication → Users → <b>Add user</b> (enter their email and a password, tick “Auto confirm”). They appear here as <b>inactive</b> — switch them on below and choose what they may use.</div>
    ${profiles.map((p) => {
      const me = p.id === state.user.id;
      return `<div class="user-card" data-id="${p.id}">
        <div class="row between"><b>${esc(p.full_name || p.email)}</b><span class="badge ${p.active ? 'green' : 'amber'}">${p.active ? 'Active' : 'Waiting for approval'}</span></div>
        <div class="muted small">${esc(p.email || '')}</div>
        <div class="field-row mt-s"><label class="field"><span>Display name</span><input class="u-name" value="${esc(p.full_name)}"></label>
        <label class="field"><span>Role</span><select class="u-role"><option value="manager" ${p.role === 'manager' ? 'selected' : ''}>Manager (limited)</option><option value="admin" ${p.role === 'admin' ? 'selected' : ''}>Admin (full access)</option></select></label></div>
        <label class="check"><input type="checkbox" class="u-active" ${p.active ? 'checked' : ''}><span>Account active ${me ? '(you)' : ''}</span></label>
        <div class="u-perms" ${p.role === 'admin' ? 'hidden' : ''}><div class="muted small" style="margin:.4rem 0 .2rem">Manager can use:</div><div class="perm-grid">
          ${[...MODULES, ...EXTRA_PERMS].map((m) => `<label class="check"><input type="checkbox" data-perm="${m.key}" ${p.permissions?.[m.key] ? 'checked' : ''}><span>${esc(m.label)}</span></label>`).join('')}</div></div>
        <button class="btn btn-primary btn-sm u-save" style="margin-top:.6rem">Save user</button></div>`;
    }).join('')}</div>`;
  pane.querySelectorAll('.user-card').forEach((card) => {
    card.querySelector('.u-role').addEventListener('change', (e) => { card.querySelector('.u-perms').hidden = e.target.value === 'admin'; });
    card.querySelector('.u-save').addEventListener('click', async (e) => {
      const perms = {}; card.querySelectorAll('[data-perm]').forEach((c) => { perms[c.dataset.perm] = c.checked; });
      try {
        await busy(e.currentTarget, query((c) => c.from('profiles').update({
          full_name: card.querySelector('.u-name').value.trim(), role: card.querySelector('.u-role').value,
          active: card.querySelector('.u-active').checked, permissions: perms
        }).eq('id', card.dataset.id)));
        await loadReference(); toast('User saved', 'success'); await users(pane);
      } catch (err) { toastError(err); }
    });
  });
}

// ------------------------------------------------------------------ monthly closing
async function closing(pane) {
  const ov = await rpc('monthly_overview');
  const latestClosed = [...ov].reverse().find((m) => m.closed);
  const today = todayIn(tz());
  pane.innerHTML = `<div class="card"><h2>Monthly closing</h2>
    <p class="muted small">Closing saves a snapshot and locks the month. Months are closed in order, and only after they have ended. Corrections to a closed month are posted as adjustments in the current month.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>Month</th><th class="num">Closing balance</th><th>Status</th><th></th></tr></thead><tbody>
    ${[...ov].reverse().map((m, i, arr) => {
      const idx = ov.indexOf(m); const prevOk = idx === 0 || ov[idx - 1].closed;
      const ended = m.month_start.slice(0, 7) < today.slice(0, 7);
      const act = m.closed ? (latestClosed === m ? `<button class="btn btn-ghost btn-sm" data-reopen="${m.year}-${m.month}">Reopen</button>` : '') : (ended && prevOk ? `<button class="btn btn-primary btn-sm" data-close="${m.year}-${m.month}">Close month</button>` : '');
      return `<tr><td>${esc(monthLabel(m.year, m.month))}</td><td class="num">${money(m.closing)}</td><td>${m.closed ? '<span class="badge green">Closed</span>' : m.is_current ? '<span class="badge navy">Current</span>' : '<span class="badge">Open</span>'}</td><td class="right">${act}</td></tr>`;
    }).join('')}</tbody></table></div></div>`;
  pane.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', async () => {
    const [y, m] = b.dataset.close.split('-').map(Number);
    if (!await confirmDialog({ title: `Close ${monthLabel(y, m)}?`, message: 'The month is saved as a snapshot and locked.', confirmText: 'Close month' })) return;
    try { await busy(b, rpc('close_month', { p_year: y, p_month: m })); await refreshLock(); toast('Month closed', 'success'); await closing(pane); } catch (e) { toastError(e); }
  }));
  pane.querySelectorAll('[data-reopen]').forEach((b) => b.addEventListener('click', async () => {
    const [y, m] = b.dataset.reopen.split('-').map(Number);
    const reason = await confirmDialog({ title: `Reopen ${monthLabel(y, m)}?`, danger: true, confirmText: 'Reopen', message: 'The month is unlocked. This is recorded in the audit log.', input: { label: 'Reason', required: true } });
    if (!reason) return;
    try { await busy(b, rpc('reopen_month', { p_year: y, p_month: m, p_reason: reason })); await refreshLock(); toast('Month reopened', 'success'); await closing(pane); } catch (e) { toastError(e); }
  }));
}

// ------------------------------------------------------------------ data exports
async function exports(pane) {
  const today = todayIn(tz());
  pane.innerHTML = `<div class="card"><h2>Data exports</h2><p class="muted small">CSV files open in Excel, Numbers and Google Sheets. Monthly statements (PDF / Excel) are exported from Monthly Financial Reports.</p>
    <div class="field-row"><label class="field"><span>From</span><input type="date" id="xf" value="${esc(state.settings.opening_date)}"></label><label class="field"><span>To</span><input type="date" id="xt" value="${today}"></label></div>
    <div class="btn-row" style="flex-wrap:wrap"><button class="btn btn-ghost" data-x="txn">Transactions (CSV)</button><button class="btn btn-ghost" data-x="disp">Dispatches (CSV)</button></div>
    <div class="btn-row" style="flex-wrap:wrap"><button class="btn btn-ghost" data-x="inv">Investments (CSV)</button><button class="btn btn-ghost" data-x="par">Parties (CSV)</button></div>
    <div class="btn-row"><button class="btn btn-primary" data-x="all">Full backup (JSON)</button></div></div>`;
  pane.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', async () => {
    const from = pane.querySelector('#xf').value, to = pane.querySelector('#xt').value;
    try {
      await busy(b, (async () => {
        const h = { tz: tz(), catName: (id) => catById(id)?.name || '', methodLabel, userName };
        const range = (q) => q.gte('txn_date', from).lte('txn_date', to);
        if (b.dataset.x === 'txn') {
          const t = await fetchAll((c) => range(c.from('transactions').select('*')).order('txn_at'));
          await exportCSV(`ID-transactions-${from}-to-${to}.csv`, transactionRows(t, h));
        } else if (b.dataset.x === 'disp') {
          const d = await rpc('list_dispatches', { p_limit: 2000 });
          const rows = [['Dispatch no', 'Date', 'Customer', 'Status', 'Product', 'Pieces', 'Rate', 'Line amount', 'Invoice no', 'Invoice amount', 'Received', 'Payment status', 'Transport', 'Remarks']];
          d.filter((x) => x.dispatch_date >= from && x.dispatch_date <= to).forEach((x) => x.items.forEach((i) => rows.push([x.dispatch_no, x.dispatch_date, x.party_name, x.status, i.product_name, i.quantity, i.rate ?? '', csvNum(i.amount), x.invoice?.invoice_no || '', x.invoice ? csvNum(x.invoice.amount) : '', x.invoice ? csvNum(x.invoice.paid_amount) : '', x.payment_status, x.transport_details, x.remarks])));
          await exportCSV(`ID-dispatches-${from}-to-${to}.csv`, rows);
        } else if (b.dataset.x === 'inv') {
          const r = await query((c) => c.from('investments').select('*').order('investment_date'));
          await exportCSV('ID-investments.csv', [['Date', 'Amount', 'Method', 'Note', 'In opening balance', 'Status'], ...r.map((x) => [x.investment_date, csvNum(x.amount), methodLabel(x.payment_method), x.note, x.in_opening ? 'Yes' : 'No', x.status])]);
        } else if (b.dataset.x === 'par') {
          const r = await query((c) => c.from('parties').select('*').order('name'));
          await exportCSV('ID-parties.csv', [['Name', 'Type', 'Phone', 'Notes'], ...r.map((x) => [x.name, x.party_type, x.phone, x.notes])]);
        } else {
          const [t, inv, par, closings, disp] = await Promise.all([
            fetchAll((c) => c.from('transactions').select('*').order('txn_at')), query((c) => c.from('investments').select('*')), query((c) => c.from('parties').select('*')),
            query((c) => c.from('monthly_closings').select('*')), rpc('list_dispatches', { p_limit: 2000 })]);
          const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), settings: state.settings, transactions: t, investments: inv, parties: par, monthly_closings: closings, dispatches: disp }, null, 1)], { type: 'application/json' });
          await deliverFile(blob, `ID-backup-${today}.json`);
        }
      })());
    } catch (e) { toastError(e); }
  }));
}

// ------------------------------------------------------------------ audit log
async function audit(pane) {
  const TABLES = ['', 'transactions', 'investments', 'dispatches', 'invoices', 'monthly_closings', 'profiles', 'business_settings', 'payment_methods', 'parties'];
  pane.innerHTML = `<div class="card"><div class="card-head"><h2>Audit log</h2><select id="at" style="max-width:200px">${TABLES.map((t) => `<option value="${t}">${t || 'All records'}</option>`).join('')}</select></div>
    <p class="muted small">Every create, change and reversal, with who did it and when. This log cannot be edited or deleted.</p><div id="alist">${loadingHTML()}</div></div>`;
  const draw = async () => {
    const t = pane.querySelector('#at').value; const box = pane.querySelector('#alist');
    try {
      const logs = await query((c) => { let q = c.from('audit_logs').select('*').order('at', { ascending: false }).limit(150); if (t) q = q.eq('table_name', t); return q; });
      box.innerHTML = logs.length ? logs.map((l) => {
        const o = l.old_data || {}, n = l.new_data || {};
        const keys = l.action === 'update' || l.action === 'reverse' ? Object.keys(n).filter((k) => !['updated_at', 'updated_by'].includes(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])) : [];
        const detail = keys.length ? keys.map((k) => `${esc(k)}: <s>${esc(JSON.stringify(o[k]) ?? '')}</s> → <ins>${esc(JSON.stringify(n[k]) ?? '')}</ins>`).join('<br>') : '';
        return `<div class="audit-item"><div class="row between"><b>${esc(l.action.toUpperCase())} · ${esc(l.table_name)}</b><span class="muted xs">${esc(fmtDateTime(l.at, tz()))}</span></div>
          <div class="muted small">by ${esc(l.changed_by_name || 'system')} · record ${esc(String(l.record_id || '').slice(0, 8))}</div>${detail ? `<div class="diff">${detail}</div>` : ''}</div>`;
      }).join('') : '<div class="empty">Nothing logged yet.</div>';
    } catch (e) { box.innerHTML = errorHTML(e); }
  };
  pane.querySelector('#at').addEventListener('change', draw);
  await draw();
}
