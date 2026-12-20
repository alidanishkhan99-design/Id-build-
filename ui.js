// ID - small UI kit: toasts, modals, confirmation dialogs, loading and error boxes
import { esc, niceError } from './util.js';

export function toast(message, type = 'info', ms = 3200) {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, ms);
}
export const toastError = (e) => toast(niceError(e), 'error', 5000);

let modalCount = 0;
/** Opens a bottom-sheet (phone) / dialog (tablet, desktop). body = HTML string or Element. */
export function openModal({ title = '', body = '', size = 'md', onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn modal-x" aria-label="Close">✕</button></div>
      <div class="modal-body"></div>
    </div>`;
  const bodyEl = wrap.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
  document.body.appendChild(wrap);
  document.body.classList.add('modal-open');
  modalCount++;
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const api = {
    el: wrap, body: bodyEl,
    setTitle(t) { wrap.querySelector('.modal-head h3').textContent = t; },
    close(result) {
      if (closed) return; closed = true;
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 200);
      modalCount = Math.max(0, modalCount - 1);
      if (!modalCount) document.body.classList.remove('modal-open');
      if (onClose) onClose(result);
    }
  };
  wrap.querySelector('.modal-x').addEventListener('click', () => api.close());
  wrap.querySelector('.modal-backdrop').addEventListener('click', () => api.close());
  return api;
}

/**
 * Confirmation dialog. Resolves:
 *   - false / null  when cancelled
 *   - true          when confirmed (no input asked)
 *   - the typed text when `input` is given (a required reason, for example)
 */
export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false, input = null } = {}) {
  return new Promise((resolve) => {
    const body = document.createElement('div');
    body.innerHTML = `
      <p class="confirm-msg">${message}</p>
      ${input ? `<label class="field"><span>${esc(input.label)}${input.required ? ' *' : ''}</span>
        <textarea rows="2" class="confirm-input" placeholder="${esc(input.placeholder || '')}"></textarea></label>
        <div class="field-error" hidden></div>` : ''}
      <div class="btn-row">
        <button type="button" class="btn btn-ghost c-cancel">${esc(cancelText)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} c-ok">${esc(confirmText)}</button>
      </div>`;
    let settled = false;
    const m = openModal({ title, body, size: 'sm', onClose: () => { if (!settled) { settled = true; resolve(false); } } });
    const finish = (v) => { if (settled) return; settled = true; m.close(); resolve(v); };
    body.querySelector('.c-cancel').addEventListener('click', () => finish(false));
    body.querySelector('.c-ok').addEventListener('click', () => {
      if (!input) return finish(true);
      const val = body.querySelector('.confirm-input').value.trim();
      if (input.required && !val) {
        const er = body.querySelector('.field-error'); er.hidden = false; er.textContent = 'This is required.';
        return;
      }
      finish(val || true);
    });
    const inp = body.querySelector('.confirm-input'); if (inp) setTimeout(() => inp.focus(), 250);
  });
}

/** Disables a button and shows a spinner while the promise runs. */
export async function busy(btn, promise) {
  if (!btn) return promise;
  const html = btn.innerHTML; btn.disabled = true; btn.classList.add('is-busy');
  btn.innerHTML = '<span class="spinner spinner-sm"></span>';
  try { return await promise; } finally { btn.disabled = false; btn.classList.remove('is-busy'); btn.innerHTML = html; }
}

export function loadingHTML(label = 'Loading…') {
  return `<div class="loading"><div class="spinner"></div><div class="muted">${esc(label)}</div></div>`;
}
export function errorHTML(e, retryId = 'retry-btn') {
  return `<div class="error-box"><strong>Could not load</strong><p>${esc(niceError(e))}</p><button class="btn btn-primary" id="${retryId}">Try again</button></div>`;
}
export function emptyHTML(text) { return `<div class="empty">${esc(text)}</div>`; }
