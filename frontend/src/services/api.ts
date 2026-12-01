// One place that talks to the backend. Access token lives in memory only (not localStorage),
// the refresh token lives in an httpOnly cookie that JavaScript cannot read.
const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';
let accessToken: string | null = null;
export const setAccessToken = (t: string | null) => { accessToken = t; };

async function raw(path: string, init: RequestInit = {}) {
  return fetch(BASE + path, { ...init, credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}), ...init.headers } });
}

// One in-flight refresh at a time: the backend rotates refresh tokens and revokes the
// whole session if the same token arrives twice, so two concurrent refreshes (React
// StrictMode double-mount, several 401s at once) must share a single request.
let refreshing: Promise<boolean> | null = null;
export function tryRefresh(): Promise<boolean> {
  refreshing ??= raw('/auth/refresh', { method: 'POST', body: '{}' })
    .then(async (r) => { if (!r.ok) return false; setAccessToken((await r.json()).accessToken); return true; })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await raw(path, init);
  if (res.status === 401 && !path.startsWith('/auth/')) {
    // access token expired: try one silent refresh, then retry
    if (await tryRefresh()) res = await raw(path, init);
  }
  if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(Array.isArray(b.message) ? b.message.join(', ') : b.message ?? 'Request failed'); }
  return res.status === 204 ? (undefined as T) : res.json();
}

// Authenticated file download (CSV exports). Follows the same refresh-on-401 rule as api().
export async function downloadFile(path: string, filename: string) {
  let res = await raw(path);
  if (res.status === 401 && await tryRefresh()) res = await raw(path);
  if (!res.ok) throw new Error('Download failed');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
