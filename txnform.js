// ID - transaction entry form with calculator keypad (used for new entries, edits, adjustments)
import { esc, calcEval, money, nowInput, isoToInput, inputToISO, uuid, plainNum } from './util.js';
import { state, rpc, query, tz, methodLabel } from './db.js';
import { toast, toastError, confirmDialog, busy } from './ui.js';

const KEYS = [
  ['7', '8', '9', '÷'],
  ['4', '5', '6', '×'],
  ['1', '2', '3', '−'],
  ['.', '0', '⌫', '+']
];

/**
 * Renders the form into `root`.
 * opts: { txn, adjustOf, prefill, onSaved, layout }
 *   txn      - existing transaction to EDIT
 *   adjustOf - existing transaction (in a closed month) to ADJUST
 *   prefill  - {direction, category_code, party_name, invoice_id, amount, description}
 */
export function mountTxnForm(root, opts = {}) {
  const { txn = null, adjustOf = null, prefill = {}, onSaved = () => {}, layout = 'two' } = opts;
  const editing = !!txn;
  const adjusting = !!adjustOf;
  const cats = state.categories.filter((c) => c.active);
  const methods = state.methods.filter((m) => m.active || (txn && m.code === txn.payment_method));

  const f = {
    direction: txn?.direction || adjustOf?.direction || prefill.direction || 'credit',
    expr: txn ? String(txn.amount) : (prefill.amount ? String(prefill.amount) : ''),
    categoryId: txn?.category_id || null,
    method: txn?.payment_method || methods[0]?.code || 'cash',
    description: txn?.description ?? prefill.description ?? '',
    party: txn?.party_name || prefill.party_name || '',
    invoiceId: txn?.invoice_id || prefill.invoice_id || '',
    when: txn ? isoToInput(txn.txn_at, tz()) : nowInput(tz()),
    reason: '', showMore: false,
    key: uuid()
  };
  if (!f.categoryId) {
    const code = prefill.category_code || (f.direction === 'credit' ? 'sales' : null);
    f.categoryId = code ? cats.find((c) => c.code === code)?.id || null : null;
  }
  let openInvoices = [];
  let parties = [];

  root.innerHTML = `
    <form class="txn-form ${layout === 'two' ? 'two' : ''}" novalidate>
      <div class="calc">
        <div class="dir-toggle">
          <button type="button" class="d-credit" data-dir="credit">＋ Credit (money in)</button>
          <button type="button" class="d-debit" data-dir="debit">− Debit (money out)</button>
        </div>
        <div class="calc-screen"><div class="expr"></div><div class="total"></div></div>
        <div class="keypad">
          ${KEYS.map((row) => row.map((k) => `<button type="button" class="key ${/[÷×−+]/.test(k) ? 'op' : ''}" data-key="${k}">${k}</button>`).join('')).join('')}
          <button type="button" class="key fn" data-key="C">C</button>
          <button type="button" class="key eq" data-key="=" style="grid-column: span 3">=</button>
        </div>
      </div>
      <div class="details">
        <div class="field"><span>Category</span><div class="chips wrap cat-chips"></div></div>
        <label class="field"><span>Description / reason</span><input type="text" class="f-desc" maxlength="200" placeholder="e.g. Stitching wages, 200 m cotton fabric"></label>
        <div class="field-row">
          <label class="field"><span>Date & time</span><input type="datetime-local" class="f-when"></label>
          <label class="field"><span>Party name (optional)</span><input type="text" class="f-party" list="party-list" maxlength="120" placeholder="Customer / supplier"><datalist id="party-list"></datalist></label>
        </div>
        <div class="field"><span>Payment method</span><div class="chips wrap pm-chips"></div></div>
        <label class="field inv-field" hidden><span>Payment against invoice (optional)</span><select class="f-invoice"><option value="">— none —</option></select></label>
        ${editing || adjusting ? `<label class="field"><span>${adjusting ? 'Reason for adjustment' : 'Reason for this change'} *</span><input type="text" class="f-reason" maxlength="200" placeholder="${adjusting ? 'Why is this correction needed?' : 'What was wrong?'}"></label>` : ''}
        ${adjusting ? `<div class="notice info" style="margin-bottom:.8rem">This entry is in a closed month. The correction is posted as a new, linked adjustment dated now. The closed month stays unchanged.</div>` : ''}
        <div class="field-error form-error" hidden></div>
        <button type="submit" class="btn btn-block save-btn"></button>
      </div>
    </form>`;

  const $ = (s) => root.querySelector(s);
  const screenExpr = $('.expr'), screenTotal = $('.total');

  function renderCats() {
    const list = cats.filter((c) => c.direction === f.direction);
    const main = list.filter((c) => c.is_main);
    const other = list.filter((c) => !c.is_main);
    const show = f.showMore || other.some((c) => c.id === f.categoryId) ? list : main;
    $('.cat-chips').innerHTML = show.map((c) => `<button type="button" class="chip ${f.direction} ${c.id === f.categoryId ? 'active' : ''}" data-cat="${c.id}">${esc(c.name)}</button>`).join('')
      + (!f.showMore && other.length && !other.some((c) => c.id === f.categoryId)
        ? `<button type="button" class="chip" data-more="1">More…</button>` : '');
    renderInvoice();
  }
  function renderMethods() {
    $('.pm-chips').innerHTML = methods.map((m) => `<button type="button" class="chip ${m.code === f.method ? 'active' : ''}" data-pm="${m.code}">${esc(m.label)}</button>`).join('');
  }
  function renderScreen() {
    const v = calcEval(f.expr);
    const hasOp = /[+\-−×÷*/]/.test(f.expr.replace(/^-/, ''));
    screenExpr.textContent = hasOp ? f.expr : '\u00a0';
    const t = screenTotal;
    t.className = 'total ' + f.direction;
    t.textContent = (f.direction === 'credit' ? '+' : '−') + '₹' + plainNum(v ?? 0);
  }
  function renderDir() {
    root.querySelectorAll('[data-dir]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dir === f.direction);
      b.disabled = editing || adjusting;
    });
    const btn = $('.save-btn');
    btn.className = `btn btn-block save-btn ${f.direction === 'credit' ? 'btn-success' : 'btn-danger'}`;
    btn.textContent = editing ? 'Save changes' : adjusting ? 'Post adjustment' : f.direction === 'credit' ? 'Save credit' : 'Save debit';
  }
  function renderInvoice() {
    const cat = cats.find((c) => c.id === f.categoryId);
    const wrap = $('.inv-field');
    const show = f.direction === 'credit' && cat?.code === 'sales' && openInvoices.length > 0;
    wrap.hidden = !show;
    if (!show) { if (cat?.code !== 'sales') f.invoiceId = ''; return; }
    const q = f.party.trim().toLowerCase();
    const list = openInvoices.filter((i) => !q || i.party_name.toLowerCase() === q || i.id === f.invoiceId);
    const sel = $('.f-invoice');
    sel.innerHTML = '<option value="">— none —</option>' + (list.length ? list : openInvoices).map((i) =>
      `<option value="${i.id}" ${i.id === f.invoiceId ? 'selected' : ''}>${esc(i.invoice_no)} · ${esc(i.party_name)} · due ₹${plainNum(i.amount - i.paid_amount)}</option>`).join('');
  }

  function press(k) {
    let e = f.expr;
    const last = e.slice(-1);
    const isOp = (c) => /[÷×−+]/.test(c);
    if (k === 'C') e = '';
    else if (k === '⌫') e = e.slice(0, -1);
    else if (k === '=') { const v = calcEval(e); e = v === null ? e : String(v); }
    else if (isOp(k)) {
      if (!e) return;
      e = isOp(last) ? e.slice(0, -1) + k : e + k;
    } else if (k === '.') {
      const cur = e.split(/[÷×−+]/).pop();
      if (cur.includes('.')) return;
      e += cur === '' ? '0.' : '.';
    } else {
      const cur = e.split(/[÷×−+]/).pop();
      const dec = cur.split('.')[1];
      if (dec !== undefined && dec.length >= 2) return;
      if (cur === '0' && k !== '.') e = e.slice(0, -1);
      if (e.length >= 24) return;
      e += k;
    }
    f.expr = e; renderScreen();
  }

  // ----- events -----
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b || !root.contains(b)) return;
    if (b.dataset.key) { press(b.dataset.key); return; }
    if (b.dataset.dir && !editing && !adjusting) {
      if (f.direction !== b.dataset.dir) {
        f.direction = b.dataset.dir; f.categoryId = f.direction === 'credit' ? cats.find((c) => c.code === 'sales')?.id || null : null;
        f.showMore = false; f.invoiceId = ''; renderDir(); renderCats(); renderScreen();
      }
    } else if (b.dataset.cat) { f.categoryId = b.dataset.cat; renderCats(); }
    else if (b.dataset.more) { f.showMore = true; renderCats(); }
    else if (b.dataset.pm) { f.method = b.dataset.pm; renderMethods(); }
  });
  $('.f-desc').addEventListener('input', (e) => { f.description = e.target.value; });
  $('.f-when').addEventListener('change', (e) => { f.when = e.target.value; });
  $('.f-party').addEventListener('input', (e) => { f.party = e.target.value; renderInvoice(); });
  $('.f-invoice').addEventListener('change', (e) => { f.invoiceId = e.target.value; });
  const reasonEl = $('.f-reason'); if (reasonEl) reasonEl.addEventListener('input', (e) => { f.reason = e.target.value; });
  // keyboard support for the amount (when not typing in a text box)
  const onKey = (e) => {
    if (!root.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if (/input|textarea|select/i.test(document.activeElement?.tagName || '')) return;
    if (/^[0-9.]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter') press('=');
    else if (e.key === '+') press('+'); else if (e.key === '-') press('−');
    else if (e.key === '*') press('×'); else if (e.key === '/') { e.preventDefault(); press('÷'); }
  };
  document.addEventListener('keydown', onKey);

  const showErr = (m) => { const el = $('.form-error'); el.hidden = !m; el.textContent = m || ''; };

  async function save(force = false) {
    showErr('');
    if (!navigator.onLine) return showErr('You are offline. Connect to the internet to save.');
    const amount = calcEval(f.expr);
    if (amount === null || amount <= 0) return showErr('Enter an amount greater than zero using the keypad.');
    if (!f.categoryId) return showErr('Choose a category.');
    if (!f.when) return showErr('Enter the date and time.');
    if ((editing || adjusting) && !f.reason.trim()) return showErr('Please give a reason.');
    const iso = inputToISO(f.when, tz());
    const btn = $('.save-btn');
    try {
      let row;
      if (editing) {
        row = await busy(btn, rpc('update_transaction', {
          p_id: txn.id, p_amount: amount, p_category_id: f.categoryId, p_description: f.description, p_txn_at: iso,
          p_payment_method: f.method, p_party_name: f.party || null, p_invoice_id: f.invoiceId || null, p_reason: f.reason
        }));
        toast('Changes saved', 'success');
      } else {
        row = await busy(btn, rpc('create_transaction', {
          p_direction: f.direction, p_amount: amount, p_category_id: f.categoryId, p_description: f.description, p_txn_at: iso,
          p_payment_method: f.method, p_party_name: f.party || null, p_invoice_id: f.invoiceId || null,
          p_idempotency_key: f.key, p_force: force,
          p_adjustment_of: adjustOf?.id || null, p_adjustment_reason: adjusting ? f.reason : null
        }));
        toast(`${f.direction === 'credit' ? 'Credit' : 'Debit'} of ${money(amount)} saved`, 'success');
      }
      onSaved(row);
      if (!editing && !adjusting) resetForNext();
    } catch (e) {
      if (e.code === 'ID001' || /DUPLICATE_SUSPECTED/.test(e.message || '')) {
        const again = await confirmDialog({
          title: 'Possible duplicate',
          message: 'An identical entry (same amount, category, method and party) was saved a few minutes ago.<br><br>Save this one as well?',
          confirmText: 'Yes, save again'
        });
        if (again) return save(true);
        return;
      }
      showErr(e.message ? e.message.replace(/^DUPLICATE_SUSPECTED:\s*/, '') : 'Could not save.');
      toastError(e);
    }
  }
  function resetForNext() {
    f.expr = ''; f.description = ''; f.party = ''; f.invoiceId = ''; f.key = uuid(); f.when = nowInput(tz());
    $('.f-desc').value = ''; $('.f-party').value = ''; $('.f-when').value = f.when;
    renderScreen(); renderInvoice();
  }
  $('form').addEventListener('submit', (e) => { e.preventDefault(); save(false); });

  // ----- initial render -----
  $('.f-desc').value = f.description; $('.f-when').value = f.when; $('.f-party').value = f.party;
  renderDir(); renderCats(); renderMethods(); renderScreen();

  // helpers: parties and open invoices (non-blocking)
  query((c) => c.from('parties').select('name').eq('active', true).order('name').limit(500)).then((rows) => {
    parties = rows; $('#party-list').innerHTML = parties.map((p) => `<option value="${esc(p.name)}"></option>`).join('');
  }).catch(() => {});
  query((c) => c.from('invoices').select('id,invoice_no,party_name,amount,paid_amount').eq('status', 'open').neq('payment_status', 'paid').order('invoice_date', { ascending: false }).limit(200))
    .then((rows) => { openInvoices = rows; if (f.invoiceId && !rows.find((r) => r.id === f.invoiceId)) { /* keep */ } renderInvoice(); }).catch(() => {});
}
