import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { api } from '../../services/api';
import { useAuth } from '../../stores/auth';

// Phase 1-2 placeholder dashboard: shows REAL data from the API (your permissions and users).
export function Dashboard() {
  const { me, logout } = useAuth();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ id: string; email: string; fullName: string }[]>('/users'), enabled: !!me?.permissions.includes('users:read') });
  const perms = (me?.permissions ?? []).reduce<Record<string, number>>((a, p) => { const r = p.split(':')[0]; a[r] = (a[r] ?? 0) + 1; return a; }, {});
  const data = Object.entries(perms).map(([name, count]) => ({ name, count }));
  return <div className="min-h-screen bg-slate-100 dark:bg-slate-900 dark:text-white p-8">
    <header className="flex justify-between mb-6"><h1 className="text-2xl font-bold">{me?.organization.name}</h1><button onClick={logout} className="rounded bg-slate-700 px-3 py-1 text-white">Log out</button></header>
    <p className="mb-4">Signed in as {me?.fullName} ({me?.email}){!me?.emailVerified && ' - email not verified yet'}</p>
    <div className="grid gap-6 md:grid-cols-2">
      <section className="rounded bg-white dark:bg-slate-800 p-4 shadow"><h2 className="font-semibold mb-2">Your permissions by area</h2>
        <div style={{ height: 200 }}><ResponsiveContainer><BarChart data={data}><XAxis dataKey="name" /><YAxis allowDecimals={false} /><Bar dataKey="count" fill="#4f46e5" /></BarChart></ResponsiveContainer></div></section>
      <section className="rounded bg-white dark:bg-slate-800 p-4 shadow"><h2 className="font-semibold mb-2">Team</h2>
        {users.isLoading ? 'Loading...' : users.error ? 'No access' : <ul>{users.data?.map((u) => <li key={u.id}>{u.fullName} - {u.email}</li>)}</ul>}</section>
    </div></div>;
}
