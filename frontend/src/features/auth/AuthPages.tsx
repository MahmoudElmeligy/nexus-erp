import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../stores/auth';

const input = 'w-full rounded border border-slate-300 dark:border-slate-600 dark:bg-slate-800 px-3 py-2';
function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="min-h-screen flex items-center justify-center bg-slate-100 dark:bg-slate-900">
    <div className="w-full max-w-md rounded-lg bg-white dark:bg-slate-800 dark:text-white p-8 shadow"><h1 className="text-2xl font-bold mb-6">{title}</h1>{children}</div></div>;
}

export function LoginPage() {
  const { login } = useAuth(); const nav = useNavigate();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState('');
  async function submit(e: FormEvent) { e.preventDefault(); setError(''); try { await login(email, password); nav('/'); } catch (err) { setError((err as Error).message); } }
  return <Shell title="Sign in to Nexus ERP"><form onSubmit={submit} className="space-y-4">
    <input className={input} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
    <input className={input} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
    {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
    <button className="w-full rounded bg-indigo-600 py-2 text-white">Sign in</button>
    <p className="text-sm">No company yet? <Link className="text-indigo-600" to="/register">Create one</Link></p></form></Shell>;
}

export function RegisterPage() {
  const { register } = useAuth(); const nav = useNavigate();
  const [f, setF] = useState({ fullName: '', organizationName: '', email: '', password: '' }); const [error, setError] = useState('');
  async function submit(e: FormEvent) { e.preventDefault(); setError(''); try { await register(f); nav('/'); } catch (err) { setError((err as Error).message); } }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return <Shell title="Create your company"><form onSubmit={submit} className="space-y-4">
    <input className={input} placeholder="Your full name" value={f.fullName} onChange={set('fullName')} required />
    <input className={input} placeholder="Company name" value={f.organizationName} onChange={set('organizationName')} required />
    <input className={input} type="email" placeholder="Email" value={f.email} onChange={set('email')} required />
    <input className={input} type="password" placeholder="Password (8+, upper, lower, digit)" value={f.password} onChange={set('password')} required />
    {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
    <button className="w-full rounded bg-indigo-600 py-2 text-white">Create company</button>
    <p className="text-sm">Have an account? <Link className="text-indigo-600" to="/login">Sign in</Link></p></form></Shell>;
}
