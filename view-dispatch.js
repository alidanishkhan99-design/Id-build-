// ID - Dispatch management. Dispatching goods NEVER changes the cash balance; only recorded payments do.
import { esc, money, qty, fmtDate, fmtDay, todayIn, uuid, debounce, round2, num, plainNum } from './util.js';
import { state, can, rpc, query, tz } from './db.js';
import { toast, toastError, openModal, confirmDialog, loadingHTML, errorHTML, busy } from './ui.js';
import { mountTxnForm } from './txnform.js';

const STATUS = { pending: ['Pending', 'amber'], dispatched: ['Dispatched', 'navy'], delivered: ['Delivered', 'green'], cancelled: ['Cancelled', 'red'] };
const PAY = { unpaid: ['Unpaid', 'red'], partial: ['Part paid', 'amber'], paid: ['Paid', 'green'] };
const sBadge = (s) => `<span class="badge ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
const pBadge = (s) => `<span class="badge ${PAY[s][1]}">${PAY[s][0]}</span>`;

export async function mount(view) {
  const F = { q: '', status: '', pay: '', from: '', to: '' };
  let all = [];
  const byId = () => new Map(all.map((d) => [d.id, d]));

  view.innerHTML = `
    <div class="page-head"><div><h1>Dispatch Management</h1><div class="sub">Dispatching goods does not change your cash balance — only recorded payments do.</div></div>
      <button class="btn btn-primary" id="new">＋ New dispatch</button></div>
    <div id="stats"></div>
    <div class="card" style="margin-top:1rem">
      <div class="search"><input type="search" id="q" placeholder="Search customer, product, invoice or dispatch no."></div>
      <div class="field-row mt-s">
        <label class="field"><span>Status</span><select id="f-status"><option value="">All statuses</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select></label>
        <label class="field"><span>Payment</span><select id="f-pay"><option value="">Any</option>${Object.entries(PAY).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select></label>
        <label class="field"><span>From date</span><input type="date" id="f-from"></label>
        <label class="field"><span>To date</span><input type="date" id="f-to"></label>
      </div>
      <div id="list">${loadingHTML()}</div>
    </div>`;
  const list = view.querySelector('#list');

  async function load() {
    try {
      const [stats, rows] = await Promise.all([rpc('dispatch_summary'), rpc('list_dispatches', { p_limit: 1000 })]);
      all = rows;
      view.querySelector('#stats').innerHTML = `<div class="grid grid-3" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
        <div class="stat is-credit"><div class="lbl">Today's dispatch</div><div class="val">${qty(stats.today_qty)} <small>pcs</small></div></div>
        <div class="stat"><div class="lbl">Pending quantity</div><div class="val">${qty(stats.pending_qty)} <small>pcs</small></div></div>
        <div class="stat"><div class="lbl">Total dispatched</div><div class="val">${qty(stats.total_dispatched_qty)} <small>pcs</small></div></div></div>`;
      draw();
    } catch (e) { list.innerHTML = errorHTML(e); const b = list.querySelector('#retry-btn'); if (b) b.addEventListener('click', load); }
  }

  function draw() {
    const q = F.q.trim().toLowerCase();
    const rows = all.filter((d) => {
      if (F.status && d.status !== F.status) return false;
      if (F.pay && d.payment_status !== F.pay) return false;
      if (F.from && d.dispatch_date < F.from) return false;
      if (F.to && d.dispatch_date > F.to) return false;
      if (q) {
        const hay = [d.party_name, d.dispatch_no, d.invoice?.invoice_no, d.dispatch_date, d.transport_details, ...(d.items || []).map((i) => i.product_name)].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    list.innerHTML = rows.length ? rows.map((d) => {
      const first = d.items?.[0];
      const more = (d.items?.length || 0) - 1;
      return `<button class="disp-card" data-id="${d.id}">
        <div class="row between"><b>${esc(d.party_name)}</b><span>${sBadge(d.status)}</span></div>
        <div class="muted small">${esc(d.dispatch_no)} · ${esc(fmtDate(d.dispatch_date))}${d.invoice ? ` · ${esc(d.invoice.invoice_no)}` : ''}</div>
        <div class="small" style="margin:.3rem 0">${esc(first?.product_name || '')} × ${qty(first?.quantity || 0)}${more > 0 ? ` <span class="muted">+ ${more} more</span>` : ''}</div>
        <div class="row between"><span><b>${qty(d.total_qty)}</b> pcs</span>
          <span>${d.invoice ? `${money(d.invoice.amount)} ${pBadge(d.payment_status)}` : '<span class="muted small">No invoice amount</span>'}</span></div></button>`;
    }).join('') : '<div class="empty">No dispatch records found.</div>';
  }

  list.addEventListener('click', (e) => { const c = e.target.closest('.disp-card'); if (c) openDetail(byId().get(c.dataset.id)); });
  view.querySelector('#new').addEventListener('click', () => openForm(null));
  view.querySelector('#q').addEventListener('input', debounce((e) => { F.q = e.target.value; draw(); }, 200));
  view.querySelector('#f-status').addEventListener('change', (e) => { F.status = e.target.value; draw(); });
  view.querySelector('#f-pay').addEventListener('change', (e) => { F.pay = e.target.value; draw(); });
  view.querySelector('#f-from').addEventListener('change', (e) => { F.from = e.target.value; draw(); });
  view.querySelector('#f-to').addEventListener('change', (e) => { F.to = e.target.value; draw(); });

  // ------------------------------------------------------------ detail
  function payloadFrom(d, patch = {}) {
    return {
      id: d.id, party_name: d.party_name, dispatch_date: d.dispatch_date, status: d.status,
      transport_details: d.transport_details, remarks: d.remarks, invoice_amount: d.invoice ? d.invoice.amount : null,
      items: (d.items || []).map((i) => ({ product_name: i.product_name, quantity: i.quantity, rate: i.rate, amount: i.amount })), ...patch
    };
  }
  function openDetail(d) {
    if (!d) return;
    const inv = d.invoice; const due = inv ? round2(inv.amount - inv.paid_amount) : 0;
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="row between"><div><h3>${esc(d.party_name)}</h3><div class="muted small">${esc(d.dispatch_no)} · ${esc(fmtDay(d.dispatch_date))}</div></div>${sBadge(d.status)}</div>
      <div class="table-wrap mt-s" style="margin-top:.8rem"><table class="data"><thead><tr><th>Product</th><th class="num">Pieces</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>
        ${(d.items || []).map((i) => `<tr><td>${esc(i.product_name)}</td><td class="num">${qty(i.quantity)}</td><td class="num">${i.rate !== null && i.rate !== undefined ? plainNum(i.rate) : '–'}</td><td class="num">${Number(i.amount) ? plainNum(i.amount) : '–'}</td></tr>`).join('')}
        <tr class="sub"><td>Total</td><td class="num">${qty(d.total_qty)}</td><td></td><td></td></tr></tbody></table></div>
      <dl class="kv-list" style="margin-top:.8rem">
        ${inv ? `<dt>Invoice</dt><dd>${esc(inv.invoice_no)}${inv.status === 'cancelled' ? ' (cancelled)' : ''}</dd><dt>Invoice amount</dt><dd>${money(inv.amount)}</dd><dt>Received</dt><dd class="credit">${money(inv.paid_amount)}</dd><dt>Balance due</dt><dd><b>${money(due)}</b> ${pBadge(d.payment_status)}</dd>` : '<dt>Invoice</dt><dd class="muted">Not created</dd>'}
        <dt>Transport</dt><dd>${esc(d.transport_details || '—')}</dd><dt>Remarks</dt><dd>${esc(d.remarks || '—')}</dd></dl>
      <div class="btn-row" style="flex-wrap:wrap">
        <button class="btn btn-ghost b-edit">Edit</button>
        ${d.status === 'pending' ? '<button class="btn btn-primary b-st" data-s="dispatched">Mark dispatched</button>' : ''}
        ${d.status === 'dispatched' ? '<button class="btn btn-primary b-st" data-s="delivered">Mark delivered</button>' : ''}
      </div>
      <div class="btn-row" style="flex-wrap:wrap">
        ${inv && due > 0 && inv.status === 'open' && can('transactions') ? '<button class="btn btn-success b-pay">Record payment received</button>' : ''}
        ${d.status !== 'cancelled' ? '<button class="btn btn-ghost b-cancel" style="color:var(--red)">Cancel dispatch</button>' : ''}
      </div>`;
    const m = openModal({ title: 'Dispatch', body, size: 'md' });
    body.querySelector('.b-edit').addEventListener('click', () => { m.close(); openForm(d); });
    body.querySelectorAll('.b-st').forEach((b) => b.addEventListener('click', async () => {
      try { await busy(b, rpc('save_dispatch', { p: payloadFrom(d, { status: b.dataset.s }) })); toast('Status updated', 'success'); m.close(); load(); } catch (e) { toastError(e); }
    }));
    const c = body.querySelector('.b-cancel');
    if (c) c.addEventListener('click', async () => {
      if (!await confirmDialog({ title: 'Cancel this dispatch?', danger: true, confirmText: 'Cancel dispatch', cancelText: 'Keep', message: 'The record stays in the list as Cancelled and its invoice is cancelled. Payments already recorded are not changed — reverse them in Transactions if needed.' })) return;
      try { await rpc('save_dispatch', { p: payloadFrom(d, { status: 'cancelled' }) }); toast('Dispatch cancelled', 'success'); m.close(); load(); } catch (e) { toastError(e); }
    });
    const pay = body.querySelector('.b-pay');
    if (pay) pay.addEventListener('click', () => {
      m.close();
      const host = document.createElement('div');
      const pm = openModal({ title: `Payment from ${d.party_name}`, body: host, size: 'lg' });
      mountTxnForm(host, { prefill: { direction: 'credit', category_code: 'sales', party_name: d.party_name, invoice_id: d.invoice_id, amount: due, description: `Payment against ${inv.invoice_no}` }, onSaved: () => { pm.close(); load(); } });
    });
  }

  // ------------------------------------------------------------ form
  function openForm(d) {
    const editing = !!d;
    const key = uuid();
    const products = [...new Set(all.flatMap((x) => (x.items || []).map((i) => i.product_name)))].sort();
    const parties = [...new Set(all.map((x) => x.party_name))].sort();
    const items = editing ? d.items.map((i) => ({ product_name: i.product_name, quantity: String(i.quantity), rate: i.rate ?? '', amount: i.amount })) : [{ product_name: '', quantity: '', rate: '' }];
    let invoiceTouched = editing && !!d.invoice;
    const canPay = can('transactions');
    const body = document.createElement('div');
    body.innerHTML = `
      <form novalidate>
        <label class="field"><span>Customer / wholesaler *</span><input type="text" class="x-party" list="x-parties" value="${esc(d?.party_name || '')}" maxlength="120"><datalist id="x-parties">${parties.map((p) => `<option value="${esc(p)}">`).join('')}</datalist></label>
        <div class="field-row">
          <label class="field"><span>Dispatch date *</span><input type="date" class="x-date" value="${esc(d?.dispatch_date || todayIn(tz()))}"></label>
          <label class="field"><span>Dispatch status</span><select class="x-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${(d?.status || 'pending') === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label>
        </div>
        <div class="field"><span>Products *</span><div class="items-edit"></div><datalist id="x-products">${products.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
          <button type="button" class="btn btn-ghost btn-sm x-add">＋ Add another product</button></div>
        <div class="row between" style="margin-bottom:.6rem"><b>Total pieces</b><b class="x-tq">0</b></div>
        <label class="field"><span>Invoice amount (₹)</span><input type="number" inputmode="decimal" step="0.01" min="0" class="x-inv" value="${d?.invoice ? d.invoice.amount : ''}" placeholder="Filled automatically from rates"></label>
        <div class="row between small" style="margin-bottom:.8rem"><span>Payment status</span><span>${d?.invoice ? pBadge(d.payment_status) : pBadge('unpaid')} <span class="muted">updates automatically when payments are recorded</span></span></div>
        ${canPay ? `<details class="fold"><summary>Payment received with this dispatch (optional)</summary>
          <div class="notice info" style="margin:.4rem 0">Only money actually received is recorded — as a Sales credit linked to this invoice.</div>
          <div class="field-row"><label class="field"><span>Amount received (₹)</span><input type="number" inputmode="decimal" step="0.01" min="0" class="x-pay"></label>
          <label class="field"><span>Method</span><select class="x-pm">${state.methods.filter((m) => m.active).map((m) => `<option value="${m.code}">${esc(m.label)}</option>`).join('')}</select></label></div></details>` : ''}
        <label class="field"><span>Transport details (optional)</span><input type="text" class="x-tr" value="${esc(d?.transport_details || '')}" placeholder="Transport name, LR number, vehicle"></label>
        <label class="field"><span>Remarks</span><textarea class="x-rem" rows="2">${esc(d?.remarks || '')}</textarea></label>
        <div class="field-error x-err" hidden></div>
        <button type="submit" class="btn btn-primary btn-block">${editing ? 'Save changes' : 'Save dispatch'}</button>
      </form>`;
    const m = openModal({ title: editing ? `Edit ${d.dispatch_no}` : 'New dispatch', body, size: 'lg' });
    const $ = (s) => body.querySelector(s);
    const wrap = $('.items-edit');

    const lineTotal = (it) => (it.rate !== '' && it.rate !== null && it.quantity !== '' ? round2(num(it.quantity) * num(it.rate)) : null);
    function recalc() {
      $('.x-tq').textContent = qty(items.reduce((a, i) => a + Math.floor(num(i.quantity)), 0));
      items.forEach((it, n) => { const el = wrap.querySelector(`[data-lt="${n}"]`); const t = lineTotal(it); if (el) el.textContent = t === null ? '' : '₹' + plainNum(t); });
      if (!invoiceTouched) {
        const tot = items.reduce((a, i) => a + (lineTotal(i) || 0), 0);
        $('.x-inv').value = tot > 0 ? tot : '';
      }
    }
    function renderItems() {
      wrap.innerHTML = items.map((it, n) => `<div class="item-row">
        <input type="text" class="full" list="x-products" data-f="product_name" data-n="${n}" placeholder="Product name" value="${esc(it.product_name)}">
        <input type="number" inputmode="numeric" min="1" step="1" data-f="quantity" data-n="${n}" placeholder="Pieces" value="${esc(it.quantity)}">
        <input type="number" inputmode="decimal" min="0" step="0.01" data-f="rate" data-n="${n}" placeholder="Rate (opt.)" value="${esc(it.rate)}" style="grid-column:2">
        <div class="line-total small" data-lt="${n}"></div>
        ${items.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-rm="${n}" style="grid-column:2">Remove</button>` : ''}</div>`).join('');
      recalc();
    }
    wrap.addEventListener('input', (e) => { const t = e.target; if (t.dataset.f) { items[+t.dataset.n][t.dataset.f] = t.value; recalc(); } });
    wrap.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { items.splice(+b.dataset.rm, 1); renderItems(); } });
    $('.x-add').addEventListener('click', () => { items.push({ product_name: '', quantity: '', rate: '' }); renderItems(); });
    $('.x-inv').addEventListener('input', () => { invoiceTouched = $('.x-inv').value !== ''; });
    renderItems();

    $('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = (t) => { const el = $('.x-err'); el.hidden = !t; el.textContent = t || ''; };
      err('');
      if (!navigator.onLine) return err('You are offline. Connect to the internet to save.');
      const party = $('.x-party').value.trim();
      if (!party) return err('Enter the customer / wholesaler.');
      const clean = items.filter((i) => i.product_name.trim() || i.quantity !== '');
      if (!clean.length) return err('Add at least one product.');
      for (const [n, i] of clean.entries()) {
        if (!i.product_name.trim()) return err(`Enter the product name on line ${n + 1}.`);
        const q = Number(i.quantity);
        if (!Number.isInteger(q) || q <= 0) return err(`Pieces must be a whole number on line ${n + 1}.`);
      }
      const payAmt = canPay ? num($('.x-pay')?.value) : 0;
      const payload = {
        id: d?.id || null, idempotency_key: editing ? null : key, party_name: party, dispatch_date: $('.x-date').value, status: $('.x-status').value,
        transport_details: $('.x-tr').value, remarks: $('.x-rem').value, invoice_amount: $('.x-inv').value === '' ? null : Number($('.x-inv').value),
        items: clean.map((i) => ({ product_name: i.product_name.trim(), quantity: Number(i.quantity), rate: i.rate === '' ? null : Number(i.rate) })),
        payment: payAmt > 0 ? { amount: payAmt, method: $('.x-pm').value } : null
      };
      try {
        await busy($('button[type=submit]'), rpc('save_dispatch', { p: payload }));
        toast(editing ? 'Dispatch updated' : 'Dispatch saved', 'success'); m.close(); load();
      } catch (ex) { err(ex.message); toastError(ex); }
    });
  }

  await load();
  return { refresh: load };
}
