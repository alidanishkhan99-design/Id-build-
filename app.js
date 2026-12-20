// ID - application entry: sign-in, navigation shell, routing
import { esc, debounce, niceError, $ } from './util.js';
import { configProblem, sb, state, can, isAdmin, getSession, signIn, signOut, loadProfile, loadReference, subscribeLedger, changePassword } from './db.js';
import { toast, toastError, openModal, loadingHTML, busy } from './ui.js';

const ICONS = {
  dashboard: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
  transactions: '<svg viewBox="0 0 24 24"><path d="M7 4v16M7 4 3.5 7.5M7 4l3.5 3.5M17 20V4m0 16-3.5-3.5M17 20l3.5-3.5"/></svg>',
  categories: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/></svg>',
  monthly: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  dispatch: '<svg viewBox="0 0 24 24"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'
};

const ROUTES = [
  { id: 'dashboard', label: 'Dashboard', short: 'Dashboard', title: 'Dashboard', perm: 'dashboard', load: () => import('./view-dashboard.js') },
  { id: 'transactions', label: 'Transactions', short: 'Transactions', title: 'Transactions', perm: 'transactions', load: () => import('./view-transactions.js') },
  { id: 'categories', label: 'Category Reports', short: 'Categories', title: 'Category Reports', perm: 'category_reports', load: () => import('./view-categories.js') },
  { id: 'monthly', label: 'Monthly Reports', short: 'Monthly', title: 'Monthly Financial Reports', perm: 'monthly_reports', load: () => import('./view-monthly.js') },
  { id: 'dispatch', label: 'Dispatch', short: 'Dispatch', title: 'Dispatch Management', perm: 'dispatch', load: () => import('./view-dispatch.js') },
  { id: 'settings', label: 'Settings', short: 'Settings', title: 'Settings', perm: null, adminOnly: true, load: () => import('./view-settings.js') }
];

const root = document.getElementById('root');
let current = null;      // {route, view}
let unsubscribe = null;

function hideBoot() { const b = document.getElementById('boot'); if (b) { b.classList.add('hide'); setTimeout(() => b.remove(), 400); } }

// ---------------------------------------------------------------- setup problems
function showSetupProblem(kind) {
  const msgs = {
    'not-configured': ['ID is not connected to Supabase yet', 'Open the file <code>config.js</code> and paste your Supabase <b>Project URL</b> and <b>public anon key</b>, then upload it again to GitHub. Step-by-step instructions are in <code>README.md</code> (Part 2).'],
    'bad-url': ['The Supabase URL looks wrong', 'In <code>config.js</code>, SUPABASE_URL must look like <code>https://abcdxyz.supabase.co</code> (Supabase → Project Settings → API → Project URL).'],
    'secret-key': ['Wrong key in config.js', 'You pasted a <b>secret / service_role</b> key. Remove it immediately from config.js and from GitHub, then use the <b>public anon / publishable</b> key instead. In Supabase, rotate the secret key if it was ever published.']
  }[kind];
  root.innerHTML = `<div class="login"><div class="setup-card"><h2>${msgs[0]}</h2><p>${msgs[1]}</p></div></div>`;
  hideBoot();
}

// ---------------------------------------------------------------- login
function showLogin(message = '') {
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  root.innerHTML = `
    <div class="login">
      <form class="login-card" autocomplete="on">
        <img class="login-logo" src="logo-wide.jpg" alt="ID">
        <h1>Factory Finance &amp; Dispatch</h1>
        ${message ? `<div class="err">${esc(message)}</div>` : ''}
        <label class="field"><span>Email</span><input type="email" name="email" autocomplete="username" inputmode="email" required></label>
        <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <button class="btn btn-primary btn-block" type="submit">Sign in</button>
      </form>
    </div>`;
  const form = root.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    try {
      await busy(btn, signIn(form.email.value, form.password.value));
      await startApp();
    } catch (err) {
      const m = /invalid login/i.test(err.message) ? 'Wrong email or password.' : niceError(err);
      showLogin(m);
    }
  });
  hideBoot();
}

// ---------------------------------------------------------------- shell
function allowedRoutes() {
  return ROUTES.filter((r) => (r.adminOnly ? isAdmin() : can(r.perm)));
}

function initials(name) { return (name || '?').trim().split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase(); }

function buildShell() {
  const routes = allowedRoutes();
  const nav = routes.map((r) => `<a href="#/${r.id}" data-route="${r.id}">${ICONS[r.id]}<span>${esc(r.id === 'categories' || r.id === 'monthly' || r.id === 'dispatch' || r.id === 'settings' ? r.label : r.label)}</span></a>`).join('');
  const navShort = routes.map((r) => `<a href="#/${r.id}" data-route="${r.id}">${ICONS[r.id]}<span>${esc(r.short)}</span></a>`).join('');
  const name = state.profile.full_name || state.profile.email || 'User';
  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <img class="logo" src="logo-wide.jpg" alt="ID">
        <nav>${nav}</nav>
        <div class="foot">${esc(state.settings?.business_name || '')}</div>
      </aside>
      <div class="content">
        <div id="offline" class="offline-bar" hidden>You are offline — nothing can be saved until you reconnect.</div>
        <header class="topbar">
          <div class="brand"><img src="logo-header.png" alt="ID"><span class="bname">${esc(state.settings?.business_name || 'ID')}</span></div>
          <div class="spacer"></div>
          <button class="user-btn" id="user-btn" type="button"><span class="avatar">${esc(initials(name))}</span><span class="uname">${esc(name)}</span></button>
        </header>
        <main class="main" id="view"></main>
      </div>
      <nav class="bottomnav">${navShort}</nav>
    </div>`;
  root.querySelector('#user-btn').addEventListener('click', openUserMenu);
}

function openUserMenu() {
  const p = state.profile;
  const body = document.createElement('div');
  body.innerHTML = `
    <dl class="kv-list"><dt>Name</dt><dd>${esc(p.full_name)}</dd><dt>Email</dt><dd>${esc(p.email || '')}</dd><dt>Role</dt><dd>${esc(p.role)}</dd></dl>
    <h4 class="mt">Change password</h4>
    <label class="field"><span>New password (min 8 characters)</span><input type="password" class="np" autocomplete="new-password"></label>
    <button class="btn btn-ghost btn-block cp">Update password</button>
    <button class="btn btn-danger btn-block so" style="margin-top:.8rem">Sign out</button>`;
  const m = openModal({ title: 'My account', body, size: 'sm' });
  body.querySelector('.cp').addEventListener('click', async (e) => {
    const pw = body.querySelector('.np').value;
    if (pw.length < 8) return toast('Password must be at least 8 characters.', 'error');
    try { await busy(e.currentTarget, changePassword(pw)); toast('Password updated', 'success'); m.close(); } catch (err) { toastError(err); }
  });
  body.querySelector('.so').addEventListener('click', async () => { m.close(); await signOut(); showLogin(); });
}

async function route() {
  const routes = allowedRoutes();
  const view = document.getElementById('view');
  if (!view) return;
  if (!routes.length) { view.innerHTML = '<div class="empty">Your account has no modules yet. Ask the administrator to give you access.</div>'; return; }
  const id = (location.hash.replace(/^#\/?/, '').split('?')[0]) || routes[0].id;
  const r = routes.find((x) => x.id === id) || routes[0];
  document.querySelectorAll('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === r.id));
  document.title = `${r.title} · ID`;
  if (current?.cleanup) { try { current.cleanup(); } catch { /* ignore */ } }
  current = null;
  view.innerHTML = loadingHTML();
  window.scrollTo(0, 0);
  try {
    const mod = await r.load();
    view.innerHTML = '';
    const inst = await mod.mount(view, { title: r.title });
    current = { id: r.id, ...(inst || {}) };
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="error-box"><strong>Something went wrong</strong><p>${esc(niceError(e))}</p><button class="btn btn-primary" id="reload">Reload</button></div>`;
    const b = view.querySelector('#reload'); if (b) b.addEventListener('click', route);
  }
}

async function startApp() {
  const session = await getSession();
  if (!session) return showLogin();
  state.user = session.user;
  try {
    await loadProfile(session.user.id);
    if (!state.profile) return showLogin('Your profile was not found. Please contact the administrator.');
    if (!state.profile.active) {
      await signOut();
      return showLogin('Your account is waiting for administrator approval. Please ask the owner to activate it.');
    }
    await loadReference();
  } catch (e) {
    if (/jwt|session|not authenticated/i.test(e.message)) { await signOut(); return showLogin('Please sign in again.'); }
    root.innerHTML = `<div class="login"><div class="setup-card"><h2>Could not load ID</h2><p>${esc(niceError(e))}</p>
      <p class="small muted">If this says a table or function does not exist, the SQL setup script has not been run yet (README, Part 1).</p>
      <button class="btn btn-primary" onclick="location.reload()">Try again</button></div></div>`;
    return hideBoot();
  }
  buildShell();
  hideBoot();
  if (unsubscribe) unsubscribe();
  unsubscribe = subscribeLedger(debounce(() => { if (current?.refresh && !document.body.classList.contains('modal-open')) current.refresh(); }, 800));
  if (!location.hash) location.hash = '#/' + (allowedRoutes()[0]?.id || 'dashboard');
  await route();
}

window.addEventListener('hashchange', () => { if (document.getElementById('view')) route(); });
window.addEventListener('online', () => { const o = $('#offline'); if (o) o.hidden = true; });
window.addEventListener('offline', () => { const o = $('#offline'); if (o) o.hidden = false; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && current?.refresh && !document.body.classList.contains('modal-open')) current.refresh(); });

(async function boot() {
  const problem = configProblem();
  if (problem) return showSetupProblem(problem);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && !document.querySelector('.login')) showLogin(); });
  try { await startApp(); } catch (e) { console.error(e); showLogin(niceError(e)); }
})();
