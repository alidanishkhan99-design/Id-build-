// ID - Transactions: calculator entry, searchable list, edit / reverse / adjust with history
import { esc, money, signedMoney, fmtDateTime, debounce, rangeFor, niceError } from './util.js';
import { state, can, query, rpc, tz, catById, methodLabel, userName } from './db.js';
import { toast, toastError, openModal, confirmDialog, loadingHTML, errorHTML, busy } from './ui.js';
import { mountTxnForm } from './txnform.js';

// ---------- shared pieces (also used by the dashboard, reports and dispatch screens) ----------
export function txnRowHTML(t) {
  const cat = catById(t.category_id);
  const rev = t.status === 'reversed';
  const bits = [fmtDateTime(t.txn_at, tz()), methodLabel(t.payment_method)];
  if (t.party_name) bits.push(esc(t.party_name));
  bits.push('by ' + esc(userName(t.created_by)));
  return `<div class="txn ${rev ? 'reversed' : ''}" data-id="${t.id}" role="button" tabindex="0">
    <div class="dot ${t.direction}">${t.direction === 'credit' ? '+' : '−'}</div>
    <div class="grow">
      <div class="t1">${esc(cat?.name || 'Category')}
        ${rev ? '<span class="badge red">Reversed</span>' : ''}${t.is_adjustment ? '<span class="badge amber">Adjustment</span>' : ''}${t.edit_count ? '<span class="badge">Edited</span>' : ''}</div>
      ${t.description ? `<div class="t2">${esc(t.description)}</div>` : ''}
      <div class="t2">${bits.join(' · ')}</div>
    </div>
    <div class="amt ${t.direction}">${signedMoney(t.direction, t.amount)}</div>
  </div>`;
}

/** makes rows inside `container` clickable; `lookup(id)` must return the transaction object */
export function bindTxnRows(container, lookup, onChanged) {
  const open = (el) => { const row = el.closest('.txn'); if (row) { const t = lookup(row.dataset.id); if (t) openTxnDetail(t, onChanged); } };
  container.addEventListener('click', (e) => open(e.target));
  container.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(e.target); });
}

const FIELD_LABEL = { amount: 'Amount', category_id: 'Category', description: 'Description', txn_at: 'Date & time', payment_method: 'Payment method', party_name: 'Party', status: 'Status', invoice_id: 'Invoice', reversal_reason: 'Reversal reason' };
const IGNORE = new Set(['updated_at', 'updated_by', 'edit_count', 'last_edit_reason', 'txn_date', 'party_id', 'reversed_at', 'reversed_by']);
function showVal(k, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'category_id') return esc(catById(v)?.name || v);
  if (k === 'payment_method') return esc(methodLabel(v));
  if (k === 'txn_at') return esc(fmtDateTime(v, tz()));
  if (k === 'amount') return money(v);
  return esc(v);
}
export function auditDiffHTML(log) {
  if (log.action === 'insert') return '<div class="diff">Created</div>';
  if (log.action === 'delete') return '<div class="diff">Deleted</div>';
  const o = log.old_data || {}, n = log.new_data || {};
  const keys = Object.keys(n).filter((k) => !IGNORE.has(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k]));
  if (!keys.length) return '';
  return `<div class="diff">${keys.map((k) => `${esc(FIELD_LABEL[k] || k)}: <s>${showVal(k, o[k])}</s> → <ins>${showVal(k, n[k])}</ins>`).join('<br>')}</div>`;
}

async function openHistory(t) {
  const m = openModal({ title: 'Change history', body: loadingHTML(), size: 'md' });
  try {
    const logs = await query((c) => c.from('audit_logs').select('*').eq('table_name', 'transactions').eq('record_id', t.id).order('at', { ascending: false }));
    m.body.innerHTML = logs.length ? `<div class="timeline">${logs.map((l) => `<div class="ev">
      <b>${esc({ insert: 'Created', update: 'Edited', reverse: 'Reversed' }[l.action] || l.action)}</b> <span class="muted small">by ${esc(l.changed_by_name || 'system')} · ${esc(fmtDateTime(l.at, tz()))}</span>
      ${auditDiffHTML(l)}${l.action === 'update' && l.new_data?.last_edit_reason ? `<div class="small muted">Reason: ${esc(l.new_data.last_edit_reason)}</div>` : ''}
      ${l.action === 'reverse' && l.new_data?.reversal_reason ? `<div class="small muted">Reason: ${esc(l.new_data.reversal_reason)}</div>` : ''}</div>`).join('')}</div>` : '<div class="empty">No history available.</div>';
  } catch (e) { m.body.innerHTML = errorHTML(e); }
}

export function openTxnDetail(t, onChanged = () => {}) {
  const cat = catById(t.category_id);
  const locked = !!(state.lockedThrough && t.txn_date <= state.lockedThrough);
  const canEdit = can('edit_transactions') && t.status === 'active';
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="center" style="margin-bottom:.8rem"><div class="amt ${t.direction}" style="font-size:1.9rem;font-weight:700">${signedMoney(t.direction, t.amount)}</div>
      ${t.status === 'reversed' ? '<span class="badge red">Reversed</span>' : ''}${t.is_adjustment ? ' <span class="badge amber">Adjustment</span>' : ''}</div>
    <dl class="kv-list">
      <dt>Category</dt><dd>${esc(cat?.name || '')}</dd>
      <dt>Description</dt><dd>${esc(t.description || '—')}</dd>
      <dt>Date & time</dt><dd>${esc(fmtDateTime(t.txn_at, tz()))}</dd>
      <dt>Payment method</dt><dd>${esc(methodLabel(t.payment_method))}</dd>
      <dt>Party</dt><dd>${esc(t.party_name || '—')}</dd>
      <dt>Recorded by</dt><dd>${esc(userName(t.created_by))}</dd>
      <dt>Recorded at</dt><dd>${esc(fmtDateTime(t.created_at, tz()))}</dd>
      ${t.edit_count ? `<dt>Last edited by</dt><dd>${esc(userName(t.updated_by))}</dd><dt>Edit reason</dt><dd>${esc(t.last_edit_reason || '')}</dd>` : ''}
      ${t.is_adjustment ? `<dt>Adjustment reason</dt><dd>${esc(t.adjustment_reason || '')}</dd>` : ''}
      ${t.status === 'reversed' ? `<dt>Reversed by</dt><dd>${esc(userName(t.reversed_by))}</dd><dt>Reversal reason</dt><dd>${esc(t.reversal_reason || '')}</dd>` : ''}
    </dl>
    ${locked && canEdit ? '<div class="notice mt-s" style="margin-top:.8rem">This entry is in a closed month, so it cannot be edited. Post an adjustment instead.</div>' : ''}
    <div class="btn-row" style="flex-wrap:wrap">
      ${canEdit && !locked ? '<button class="btn btn-ghost b-edit">Edit</button><button class="btn btn-ghost b-rev" style="color:var(--red)">Reverse</button>' : ''}
      ${canEdit && locked ? '<button class="btn btn-primary b-adj">Post adjustment</button>' : ''}
      ${can('edit_transactions') || state.profile?.role === 'admin' ? '<button class="btn btn-ghost b-hist">History</button>' : ''}
    </div>`;
  const m = openModal({ title: 'Transaction', body, size: 'md' });
  const on = (sel, fn) => { const b = body.querySelector(sel); if (b) b.addEventListener('click', fn); };
  on('.b-edit', () => {
    m.close();
    const host = document.createElement('div');
    const em = openModal({ title: 'Edit transaction', body: host, size: 'lg' });
    mountTxnForm(host, { txn: t, onSaved: () => { em.close(); onChanged(); } });
  });
  on('.b-adj', () => {
    m.close();
    const host = document.createElement('div');
    const am = openModal({ title: 'Post adjustment', body: host, size: 'lg' });
    mountTxnForm(host, { adjustOf: t, prefill: { direction: t.direction, amount: t.amount, description: 'Adjustment: ' + (t.description || cat?.name || '') }, onSaved: () => { am.close(); onChanged(); } });
  });
  on('.b-rev', async () => {
    const reason = await confirmDialog({
      title: 'Reverse this transaction?', danger: true, confirmText: 'Reverse',
      message: `${signedMoney(t.direction, t.amount)} · ${esc(cat?.name || '')}<br>The entry stays visible (marked reversed) but no longer counts in any balance.`,
      input: { label: 'Reason for reversal', required: true }
    });
    if (!reason) return;
    try { await rpc('reverse_transaction', { p_id: t.id, p_reason: reason }); toast('Transaction reversed', 'success'); m.close(); onChanged(); } catch (e) { toastError(e); }
  });
  on('.b-hist', () => openHistory(t));
}

// ---------- the page ----------
export async function mount(view) {
  const PAGE = 30;
  const F = { q: '', preset: 'all', from: '', to: '', direction: '', category: '', method: '', showReversed: true };
  let rows = [], done = false, loading = false;

  view.innerHTML = `
    <div class="page-head"><div><h1>Transactions</h1><div class="sub">Every rupee in and out. Entries are never deleted — they can be reversed.</div></div></div>
    <div class="card" id="entry-card"><div class="card-head"><h2>New transaction</h2></div><div id="entry"></div></div>
    <div class="card" style="margin-top:1rem">
      <div class="card-head"><h2>All transactions</h2><span class="muted small" id="count"></span></div>
      <div class="search"><input type="search" id="q" placeholder="Search description or party, or type an amount"></div>
      <div class="chips" id="presets" style="margin-top:.5rem">
        ${[['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['last7', 'Last 7 days'], ['month', 'This month'], ['custom', 'Custom']].map(([k, l]) => `<button class="chip ${k === 'all' ? 'active' : ''}" data-p="${k}">${l}</button>`).join('')}
      </div>
      <div class="field-row" id="custom" hidden><label class="field"><span>From</span><input type="date" id="from"></label><label class="field"><span>To</span><input type="date" id="to"></label></div>
      <details class="fold"><summary>More filters</summary>
        <div class="field-row mt-s">
          <label class="field"><span>Type</span><select id="f-dir"><option value="">Credit & debit</option><option value="credit">Credit only</option><option value="debit">Debit only</option></select></label>
          <label class="field"><span>Category</span><select id="f-cat"><option value="">All categories</option>${state.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Payment method</span><select id="f-pm"><option value="">All methods</option>${state.methods.map((m) => `<option value="${m.code}">${esc(m.label)}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" id="f-rev" checked><span>Show reversed entries</span></label>
        </div></details>
      <div id="list" class="txn-list"></div>
      <div class="center mt-s"><button class="btn btn-ghost" id="more" hidden>Load more</button></div>
    </div>`;

  const list = view.querySelector('#list');
  const byId = new Map();
  bindTxnRows(list, (id) => byId.get(id), () => reload());

  if (can('transactions')) {
    mountTxnForm(view.querySelector('#entry'), { onSaved: () => reload(), layout: 'two' });
  }

  function applyFilters(q) {
    if (F.from) q = q.gte('txn_date', F.from);
    if (F.to) q = q.lte('txn_date', F.to);
    if (F.direction) q = q.eq('direction', F.direction);
    if (F.category) q = q.eq('category_id', F.category);
    if (F.method) q = q.eq('payment_method', F.method);
    if (!F.showReversed) q = q.eq('status', 'active');
    const s = F.q.replace(/[,()%*\\]/g, ' ').trim();
    if (s) {
      const n = Number(s.replace(/[₹\s]/g, ''));
      q = Number.isFinite(n) && /\d/.test(s) ? q.or(`description.ilike.%${s}%,party_name.ilike.%${s}%,amount.eq.${n}`) : q.or(`description.ilike.%${s}%,party_name.ilike.%${s}%`);
    }
    return q;
  }

  async function load(reset) {
    if (loading) return; loading = true;
    if (reset) { rows = []; done = false; list.innerHTML = loadingHTML(); }
    try {
      const data = await query((c) => applyFilters(c.from('transactions').select('*')).order('txn_at', { ascending: false }).range(rows.length, rows.length + PAGE - 1));
      rows = rows.concat(data); data.forEach((t) => byId.set(t.id, t));
      done = data.length < PAGE;
      list.innerHTML = rows.length ? rows.map(txnRowHTML).join('') : '<div class="empty">No transactions found.</div>';
      view.querySelector('#more').hidden = done;
      view.querySelector('#count').textContent = rows.length ? `${rows.length}${done ? '' : '+'} shown` : '';
    } catch (e) {
      list.innerHTML = errorHTML(e); const b = list.querySelector('#retry-btn'); if (b) b.addEventListener('click', () => load(true));
    } finally { loading = false; }
  }
  const reload = () => load(true);

  view.querySelector('#more').addEventListener('click', (e) => busy(e.currentTarget, load(false)));
  view.querySelector('#q').addEventListener('input', debounce((e) => { F.q = e.target.value; reload(); }, 350));
  view.querySelector('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    F.preset = b.dataset.p;
    view.querySelectorAll('#presets .chip').forEach((c) => c.classList.toggle('active', c === b));
    view.querySelector('#custom').hidden = F.preset !== 'custom';
    if (F.preset === 'all') { F.from = ''; F.to = ''; } else if (F.preset !== 'custom') { const r = rangeFor(F.preset, tz()); F.from = r.from; F.to = r.to; }
    if (F.preset !== 'custom') reload();
  });
  view.querySelector('#from').addEventListener('change', (e) => { F.from = e.target.value; reload(); });
  view.querySelector('#to').addEventListener('change', (e) => { F.to = e.target.value; reload(); });
  view.querySelector('#f-dir').addEventListener('change', (e) => { F.direction = e.target.value; reload(); });
  view.querySelector('#f-cat').addEventListener('change', (e) => { F.category = e.target.value; reload(); });
  view.querySelector('#f-pm').addEventListener('change', (e) => { F.method = e.target.value; reload(); });
  view.querySelector('#f-rev').addEventListener('change', (e) => { F.showReversed = e.target.checked; reload(); });

  await load(true);
  return { refresh: () => { if (!loading) load(true); } };
}
