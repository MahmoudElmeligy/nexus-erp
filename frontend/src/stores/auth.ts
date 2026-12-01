import { create } from 'zustand';
import { api, setAccessToken } from '../services/api';

export interface Me { id: string; email: string; fullName: string; emailVerified: boolean; organization: { id: string; name: string }; permissions: string[]; }
interface AuthState { me: Me | null; ready: boolean; init(): Promise<void>; login(email: string, password: string): Promise<void>;
  register(d: { email: string; password: string; fullName: string; organizationName: string }): Promise<void>; logout(): Promise<void>; }

export const useAuth = create<AuthState>((set) => ({
  me: null, ready: false,
  async init() {
    try { const r = await api<{ accessToken: string }>('/auth/refresh', { method: 'POST', body: '{}' }); setAccessToken(r.accessToken); set({ me: await api<Me>('/me') }); }
    catch { /* not logged in */ }
    set({ ready: true });
  },
  async login(email, password) { const r = await api<{ accessToken: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); setAccessToken(r.accessToken); set({ me: await api<Me>('/me') }); },
  async register(d) { const r = await api<{ accessToken: string }>('/auth/register', { method: 'POST', body: JSON.stringify(d) }); setAccessToken(r.accessToken); set({ me: await api<Me>('/me') }); },
  async logout() { await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => 0); setAccessToken(null); set({ me: null }); },
}));
