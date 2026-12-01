// One place that talks to the backend. Access token lives in memory only (not localStorage),
// the refresh token lives in an httpOnly cookie that JavaScript cannot read.
const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';
let accessToken: string | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };

async function raw(path: string, init: RequestInit = {}) {
  return fetch(BASE + path, { ...init, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...init.headers } });
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await raw(path, init);
  if (res.status === 401 && !path.startsWith('/auth/')) {
    // access token expired: try one silent refresh, then retry
    const r = await raw('/auth/refresh', { method: 'POST', body: '{}' });
    if (r.ok) { setAccessToken((await r.json()).accessToken); res = await raw(path, init); }
  }
  if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(Array.isArray(b.message) ? b.message.join(', ') : b.message ?? 'Request failed'); }
  return res.status === 204 ? (undefined as T) : res.json();
}
