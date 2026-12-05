const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export const supabaseEnabled = !!(url && key);

async function request(table, { query = '', method = 'GET', body, prefer = 'return=representation' } = {}) {
  if (!supabaseEnabled) throw new Error('Supabase chưa được cấu hình.');
  const response = await fetch(`${url}/rest/v1/${table}${query ? `?${query}` : ''}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: prefer,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.hint || `Supabase HTTP ${response.status}`);
  return data;
}

const eq = (value) => encodeURIComponent(String(value));
const USER_CACHE_MS = 60_000;
const userCache = new Map();
let usersCache = null;

function clearUserCache() {
  userCache.clear();
  usersCache = null;
}

export async function findCloudUser(username, fresh = false) {
  const cacheKey = String(username).toLowerCase();
  const cached = userCache.get(cacheKey);
  if (!fresh && cached && Date.now() - cached.savedAt < USER_CACHE_MS) return cached.user;
  const rows = await request('app_users', { query: `username=ilike.${eq(username)}&limit=1` });
  const user = rows?.[0] || null;
  userCache.set(cacheKey, { savedAt: Date.now(), user });
  return user;
}
export async function listCloudUsers(fresh = false) {
  if (!fresh && usersCache && Date.now() - usersCache.savedAt < USER_CACHE_MS) return usersCache.users;
  const users = await request('app_users', { query: 'select=id,username,role,parent_user_id,totp_enabled,created_at&order=role.asc,username.asc' });
  usersCache = { savedAt: Date.now(), users };
  for (const user of users) userCache.set(user.username.toLowerCase(), { savedAt: Date.now(), user });
  return users;
}
export async function createCloudUser(user) { const created = (await request('app_users', { method: 'POST', body: user }))?.[0]; clearUserCache(); return created; }
export async function updateCloudUser(id, patch, expected = {}) {
  const filters = Object.entries(expected).map(([column, value]) =>
    value === null ? `${column}=is.null` : `${column}=eq.${eq(value)}`);
  const query = [`id=eq.${eq(id)}`, ...filters].join('&');
  const updated = (await request('app_users', { query, method: 'PATCH', body: patch }))?.[0];
  clearUserCache();
  return updated;
}
export async function deleteCloudUser(id) { const result = await request('app_users', { query: `id=eq.${eq(id)}`, method: 'DELETE', prefer: 'return=minimal' }); clearUserCache(); return result; }

export const listCloudHistory = (usernames, currency, date, from, to) => {
  const names = (Array.isArray(usernames) ? usernames : [usernames]).filter(Boolean);
  const ownerFilter = names.length === 1
    ? `username=eq.${eq(names[0])}`
    : `username=in.(${names.map(eq).join(',')})`;
  const currencyFilter = ['VND', 'JPY'].includes(currency) ? `&currency=eq.${currency}` : '';
  const dateFilter = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? `&calculation_date=eq.${date}` : '';
  const fromFilter = !dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? `&calculation_date=gte.${from}` : '';
  const toFilter = !dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? `&calculation_date=lte.${to}` : '';
  const limit = fromFilter || toFilter ? 1000 : 200;
  return request('calculation_history', { query: `${ownerFilter}${currencyFilter}${dateFilter}${fromFilter}${toFilter}&order=updated_at.desc&limit=${limit}` });
};
export async function createCloudHistory(row) { return (await request('calculation_history', { method: 'POST', body: row }))?.[0]; }
export async function updateCloudHistory(id, username, row) { return (await request('calculation_history', { query: `id=eq.${eq(id)}&username=eq.${eq(username)}`, method: 'PATCH', body: { ...row, updated_at: new Date().toISOString() } }))?.[0]; }
export const deleteCloudHistory = (id, username) => request('calculation_history', { query: `id=eq.${eq(id)}&username=eq.${eq(username)}`, method: 'DELETE', prefer: 'return=minimal' });
export const deleteCloudCustomerHistory = (username, customerName, currency) => request('calculation_history', { query: `username=eq.${eq(username)}&customer_name=eq.${eq(customerName)}&currency=eq.${eq(currency)}`, method: 'DELETE', prefer: 'return=minimal' });

export async function getCloudSetting(settingKey) {
  const rows = await request('app_settings', { query: `key=eq.${eq(settingKey)}&select=value&limit=1` });
  return rows?.[0]?.value ?? null;
}
export async function saveCloudSetting(settingKey, value) {
  const rows = await request('app_settings', {
    method: 'POST',
    body: { key: settingKey, value, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  return rows?.[0]?.value ?? value;
}
