import { create } from 'zustand';
import { api, setAccessToken, tryRefresh } from '../services/api';

export interface Me { id: string; email: string; fullName: string; emailVerified: boolean; organization: { id: string; name: string }; permissions: string[]; }
interface AuthState { me: Me | null; ready: boolean; init(): Promise<void>; login(email: string, password: string): Promise<void>;
  register(d: { email: string; password: string; fullName: string; organizationName: string }): Promise<void>; logout(): Promise<void>; }

// init() runs on every full page load; React StrictMode calls it twice in dev.
// The shared promise makes the double call harmless (one refresh, reused result).
let initPromise: Promise<void> | null = null;

export const useAuth = create<AuthState>((set) => ({
  me: null, ready: false,
  init() {
    initPromise ??= (async () => {
      try { if (await tryRefresh()) set({ me: await api<Me>('/me') }); }
      catch { /* not logged in */ }
      set({ ready: true });
    })();
    return initPromise;
  },
  async login(email, password) { const r = await api<{ accessToken: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); setAccessToken(r.accessToken); set({ me: await api<Me>('/me') }); },
  async register(d) { const r = await api<{ accessToken: string }>('/auth/register', { method: 'POST', body: JSON.stringify(d) }); setAccessToken(r.accessToken); set({ me: await api<Me>('/me') }); },
  async logout() { await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => 0); setAccessToken(null); set({ me: null }); },
}));
