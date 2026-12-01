import { ReactNode } from 'react';
import { useAuth } from '../stores/auth';

// Shared UI pieces so every module page looks and behaves the same.
export const inputCls = 'w-full rounded border border-slate-300 dark:border-slate-600 dark:bg-slate-800 px-3 py-2';

export function Btn({ variant = 'primary', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger' | 'ghost' }) {
  const v = { primary: 'bg-indigo-600 text-white disabled:opacity-50', danger: 'bg-red-600 text-white disabled:opacity-50', ghost: 'border border-slate-300 dark:border-slate-600 dark:text-slate-200' }[variant];
  return <button type="button" {...props} className={`rounded px-3 py-1.5 text-sm ${v} ${className}`} />;
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{title}</h1><div className="flex gap-2">{children}</div></div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="mb-1 block text-slate-600 dark:text-slate-300">{label}</span>{children}</label>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  return <div className="fixed inset-0 z-10 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
    <div className={`mt-10 w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-lg bg-white p-6 shadow-xl dark:bg-slate-800 dark:text-white`} onClick={(e) => e.stopPropagation()}>
      <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2><Btn variant="ghost" onClick={onClose}>Close</Btn></div>
      {children}
    </div></div>;
}

export function ErrText({ error }: { error: unknown }) {
  return error ? <p role="alert" className="mt-2 text-sm text-red-600">{(error as Error).message}</p> : null;
}

// Generic table: each column says what goes in the header and how to render one row.
export function DataTable<T>({ cols, rows, empty = 'Nothing here yet' }: { cols: { head: string; cell(row: T): ReactNode }[]; rows: T[] | undefined; empty?: string }) {
  if (!rows) return <p>Loading...</p>;
  if (!rows.length) return <p className="text-slate-500">{empty}</p>;
  return <div className="overflow-x-auto rounded bg-white shadow dark:bg-slate-800"><table className="w-full text-sm">
    <thead><tr className="border-b text-left dark:border-slate-700">{cols.map((c, i) => <th key={i} className="p-2 font-semibold">{c.head}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i} className="border-b last:border-0 dark:border-slate-700">{cols.map((c, j) => <td key={j} className="p-2">{c.cell(r)}</td>)}</tr>)}</tbody>
  </table></div>;
}

// Pager for endpoints that return { items, total, page, pageSize }.
export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage(p: number): void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return <div className="mt-3 flex items-center gap-2 text-sm">
    <Btn variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Btn>
    <span>Page {page} of {pages}</span>
    <Btn variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Btn></div>;
}

const COLORS: Record<string, string> = {
  DRAFT: 'bg-slate-200 text-slate-700', APPROVED: 'bg-blue-100 text-blue-800', CONFIRMED: 'bg-blue-100 text-blue-800',
  PARTIALLY_RECEIVED: 'bg-amber-100 text-amber-800', RECEIVED: 'bg-green-100 text-green-800', CANCELLED: 'bg-red-100 text-red-800',
  PAID: 'bg-green-100 text-green-800', UNPAID: 'bg-amber-100 text-amber-800', PARTIALLY_PAID: 'bg-amber-100 text-amber-800', VOID: 'bg-red-100 text-red-800',
  PENDING: 'bg-amber-100 text-amber-800', REJECTED: 'bg-red-100 text-red-800',
  PLANNED: 'bg-slate-200 text-slate-700', IN_PROGRESS: 'bg-blue-100 text-blue-800', COMPLETED: 'bg-green-100 text-green-800',
};
export function Badge({ status }: { status: string }) {
  return <span className={`rounded px-2 py-0.5 text-xs ${COLORS[status] ?? 'bg-slate-200 text-slate-700'}`}>{status}</span>;
}

// Permission check against the signed-in user's list. The backend enforces the same
// rules; this only hides buttons the user cannot use.
export function useCan(...codes: string[]) {
  const perms = useAuth((s) => s.me?.permissions) ?? [];
  return codes.some((c) => perms.includes(c));
}

export const fmt = (n: number | null | undefined) => (n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const fmtDate = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString() : '-');
// Form helpers: empty string means "leave it out" so optional fields stay optional.
export const toNum = (s: string) => (s.trim() === '' ? undefined : Number(s));
export const toStr = (s: string) => (s.trim() === '' ? undefined : s.trim());
