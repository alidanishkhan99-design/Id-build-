// ID - Supabase connection, session, shared reference data and API helpers
const cfg = window.ID_CONFIG || {};

function decodeJwtRole(key) {
  try { return JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role; } catch { return null; }
}

/** Returns a message when config.js is not filled in correctly, otherwise null */
export function configProblem() {
  const url = (cfg.SUPABASE_URL || '').trim();
  const key = (cfg.SUPABASE_ANON_KEY || '').trim();
  if (!url || /PASTE_YOUR/i.test(url) || !key || /PASTE_YOUR/i.test(key)) return 'not-configured';
  if (!/^https:\/\/.+\.supabase\.(co|in|net)\/?$/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(url)) return 'bad-url';
  if (/^sb_secret_/i.test(key) || decodeJwtRole(key) === 'service_role') return 'secret-key';
  return null;
}

export const sb = configProblem() ? null : window.supabase.createClient(cfg.SUPABASE_URL.trim(), cfg.SUPABASE_ANON_KEY.trim(), {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
});

export const state = {
  user: null, profile: null, settings: null,
  categories: [], methods: [], profiles: new Map(), lockedThrough: null
};

export const MODULES = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'category_reports', label: 'Category Reports' },
  { key: 'monthly_reports', label: 'Monthly Financial Reports' },
  { key: 'dispatch', label: 'Dispatch Management' }
];
export const EXTRA_PERMS = [{ key: 'edit_transactions', label: 'Edit / reverse transactions & post adjustments' }];

export const isAdmin = () => state.profile?.role === 'admin';
export function can(perm) {
  if (!state.profile || !state.profile.active) return false;
  if (state.profile.role === 'admin') return true;
  return state.profile.permissions?.[perm] === true;
}

function wrap(error) {
  const e = new Error(error.message || 'Request failed');
  e.code = error.code; e.details = error.details; e.hint = error.hint;
  return e;
}

export async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw wrap(error);
  return data;
}

/** Runs `.from(...)` queries and unwraps errors. build = (sb) => query */
export async function query(build) {
  const { data, error } = await build(sb);
  if (error) throw wrap(error);
  return data;
}

/** Fetches every row of a query by paging (Supabase returns at most 1000 rows per request) */
export async function fetchAll(build, pageSize = 1000, hardLimit = 20000) {
  const out = [];
  for (let from = 0; from < hardLimit; from += pageSize) {
    const data = await query((c) => build(c).range(from, from + pageSize - 1));
    out.push(...data);
    if (data.length < pageSize) break;
  }
  return out;
}

// ---------- auth ----------
export async function getSession() {
  const { data } = await sb.auth.getSession();
  return data.session;
}
export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw wrap(error);
  return data;
}
export async function signOut() {
  try { await sb.auth.signOut(); } catch { /* ignore */ }
  state.user = null; state.profile = null;
}
export async function changePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw wrap(error);
}

export async function loadProfile(userId) {
  const rows = await query((c) => c.from('profiles').select('*').eq('id', userId).limit(1));
  state.profile = rows[0] || null;
  return state.profile;
}

export async function loadReference() {
  const [settings, categories, methods, profiles, locked] = await Promise.all([
    query((c) => c.from('business_settings').select('*').eq('id', 1).limit(1)),
    query((c) => c.from('categories').select('*').order('sort_order')),
    query((c) => c.from('payment_methods').select('*').order('sort_order')),
    query((c) => c.from('profiles').select('*').order('full_name')),
    rpc('locked_through')
  ]);
  state.settings = settings[0];
  state.categories = categories;
  state.methods = methods;
  state.profiles = new Map(profiles.map((p) => [p.id, p]));
  state.lockedThrough = locked || null;
}
export async function refreshLock() { state.lockedThrough = (await rpc('locked_through')) || null; }

export const tz = () => state.settings?.timezone || 'Asia/Kolkata';
export const catById = (id) => state.categories.find((c) => c.id === id);
export const catByCode = (code) => state.categories.find((c) => c.code === code);
export const methodByCode = (code) => state.methods.find((m) => m.code === code);
export const methodLabel = (code) => methodByCode(code)?.label || code;
export const userName = (id) => (id ? state.profiles.get(id)?.full_name || state.profiles.get(id)?.email || 'Unknown' : '—');

/** live refresh when someone else saves a transaction (ignored if realtime is not available) */
export function subscribeLedger(onChange) {
  try {
    const ch = sb.channel('ledger-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => onChange())
      .subscribe();
    return () => { try { sb.removeChannel(ch); } catch { /* ignore */ } };
  } catch { return () => {}; }
}
