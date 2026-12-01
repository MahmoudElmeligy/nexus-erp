import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Account, Expense, IncomeStatement, Invoice, JournalEntry, Paged, Payment, PurchaseOrder, TrialBalance } from '../../services/types';
import { Badge, Btn, DataTable, ErrText, Field, Modal, PageHead, Pager, fmt, fmtDate, inputCls, toStr, useCan } from '../../components/ui';
import { useT } from '../../i18n';

const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'];

// ---------------- Chart of accounts ----------------

export function AccountsPage() {
  const qc = useQueryClient();
  const canManage = useCan('accounts:manage');
  const [f, setF] = useState({ code: '', name: '', type: 'ASSET' });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const create = useMutation({ mutationFn: () => api('/accounts', { method: 'POST', body: JSON.stringify(f) }),
    onSuccess: () => { setF({ code: '', name: '', type: 'ASSET' }); qc.invalidateQueries({ queryKey: ['accounts'] }); } });
  return <div>
    <PageHead title="Chart of accounts" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex max-w-2xl items-end gap-2">
      <Field label="Code (digits)"><input className={inputCls} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required pattern="[0-9]{3,8}" /></Field>
      <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
      <Field label="Type"><select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{ACCOUNT_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
      <Btn type="submit" disabled={create.isPending}>Add</Btn></form>}
    <ErrText error={create.error} />
    <DataTable rows={accounts.data} cols={[
      { head: 'Code', cell: (a) => a.code },
      { head: 'Name', cell: (a) => a.name },
      { head: 'Type', cell: (a) => <Badge status={a.type} /> },
    ]} />
  </div>;
}

// ---------------- Journal ----------------

interface LineDraft { accountId: string; debit: string; credit: string }

function NewJournalForm({ accounts, onClose }: { accounts: Account[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [memo, setMemo] = useState('');
  const [date, setDate] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }]);
  const save = useMutation({
    mutationFn: () => api('/finance/journal', { method: 'POST', body: JSON.stringify({
      memo, date: date || undefined,
      lines: lines.map((l) => ({ accountId: l.accountId, debit: l.debit.trim() === '' ? 0 : Number(l.debit), credit: l.credit.trim() === '' ? 0 : Number(l.credit) })) }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['journal'] }); onClose(); } });
  const setLine = (i: number, k: keyof LineDraft, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  // Double entry: total debit must equal total credit before the entry can be posted.
  const totalD = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalC = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = totalD > 0 && Math.abs(totalD - totalC) < 0.005;
  const valid = memo.trim().length >= 2 && balanced && lines.every((l) => l.accountId);
  return <Modal title="New journal entry" onClose={onClose} wide>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Memo"><input className={inputCls} value={memo} onChange={(e) => setMemo(e.target.value)} required minLength={2} /></Field>
        <Field label="Date (optional)"><input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      {lines.map((l, i) => <div key={i} className="flex items-end gap-2">
        <Field label="Account"><select className={inputCls} value={l.accountId} onChange={(e) => setLine(i, 'accountId', e.target.value)} required><option value="">{t('Choose...')}</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select></Field>
        <Field label="Debit"><input className={inputCls} type="number" step="0.01" min="0" value={l.debit} onChange={(e) => setLine(i, 'debit', e.target.value)} /></Field>
        <Field label="Credit"><input className={inputCls} type="number" step="0.01" min="0" value={l.credit} onChange={(e) => setLine(i, 'credit', e.target.value)} /></Field>
        <Btn variant="danger" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</Btn></div>)}
      <Btn variant="ghost" onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '' }])}>Add line</Btn>
      <p className="text-sm">Debit {fmt(totalD)} / Credit {fmt(totalC)}{balanced ? ' - balanced' : ' - must be equal'}</p>
      <div><Btn type="submit" disabled={!valid || save.isPending}>Post entry</Btn><ErrText error={save.error} /></div>
    </form></Modal>;
}

export function JournalPage() {
  const qc = useQueryClient();
  const canPost = useCan('finance:post');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const journal = useQuery({ queryKey: ['journal', page], queryFn: () => api<Paged<JournalEntry>>(`/finance/journal?page=${page}&pageSize=20`) });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const reverse = useMutation({ mutationFn: (id: string) => api(`/finance/journal/${id}/reverse`, { method: 'POST', body: '{}' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['journal'] }) });
  const accountName = (id: string) => { const a = accounts.data?.find((x) => x.id === id); return a ? `${a.code} ${a.name}` : id.slice(0, 8); };
  return <div>
    <PageHead title="Journal">{canPost && <Btn onClick={() => setCreating(true)}>New entry</Btn>}</PageHead>
    <DataTable rows={journal.data?.items} cols={[
      { head: '#', cell: (j) => j.number },
      { head: 'Date', cell: (j) => fmtDate(j.date) },
      { head: 'Memo', cell: (j) => <>{j.memo}{j.reversesId && <span className="ml-2 text-xs text-slate-500">(reversal)</span>}</> },
      { head: 'Amount', cell: (j) => fmt(j.lines.reduce((s, l) => s + l.debit, 0)) },
      { head: '', cell: (j) => <Btn variant="ghost" onClick={() => setOpen(open === j.id ? null : j.id)}>{open === j.id ? 'Hide' : 'Lines'}</Btn> },
      ...(canPost ? [{ head: '', cell: (j: JournalEntry) => <Btn variant="danger" disabled={reverse.isPending} onClick={() => reverse.mutate(j.id)}>Reverse</Btn> }] : []),
    ]} />
    {open && journal.data?.items.filter((j) => j.id === open).map((j) => <div key={j.id} className="mt-2 rounded bg-white p-3 text-sm shadow dark:bg-slate-800">
      {j.lines.map((l) => <p key={l.id}>{accountName(l.accountId)} - debit {fmt(l.debit)}, credit {fmt(l.credit)}</p>)}</div>)}
    <Pager page={page} pageSize={20} total={journal.data?.total ?? 0} onPage={setPage} />
    {creating && <NewJournalForm accounts={accounts.data ?? []} onClose={() => setCreating(false)} />}
  </div>;
}

// ---------------- Expenses ----------------

export function ExpensesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('expenses:manage');
  const [f, setF] = useState({ accountId: '', amount: '', description: '', date: '' });
  const expenses = useQuery({ queryKey: ['expenses'], queryFn: () => api<Expense[]>('/expenses') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const expenseAccounts = (accounts.data ?? []).filter((a) => a.type === 'EXPENSE');
  const create = useMutation({
    mutationFn: () => api('/expenses', { method: 'POST', body: JSON.stringify({ accountId: f.accountId, amount: Number(f.amount), description: f.description, date: f.date || undefined }) }),
    onSuccess: () => { setF({ accountId: '', amount: '', description: '', date: '' }); qc.invalidateQueries({ queryKey: ['expenses'] }); } });
  const accountName = (id: string) => { const a = accounts.data?.find((x) => x.id === id); return a ? `${a.code} ${a.name}` : id.slice(0, 8); };
  return <div>
    <PageHead title="Expenses" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 grid max-w-3xl items-end gap-2 sm:grid-cols-5">
      <Field label="Account"><select className={inputCls} value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} required><option value="">{t('Choose...')}</option>{expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select></Field>
      <Field label="Amount"><input className={inputCls} type="number" step="0.01" min="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
      <Field label="Description"><input className={inputCls} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required minLength={2} /></Field>
      <Field label="Date"><input className={inputCls} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <Btn type="submit" disabled={create.isPending}>Add</Btn></form>}
    <ErrText error={create.error} />
    <DataTable rows={expenses.data} cols={[
      { head: 'Date', cell: (e) => fmtDate(e.date) },
      { head: 'Account', cell: (e) => accountName(e.accountId) },
      { head: 'Description', cell: (e) => e.description },
      { head: 'Amount', cell: (e) => fmt(e.amount) },
    ]} />
  </div>;
}

// ---------------- Payments ----------------

export function PaymentsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('payments:manage');
  const [f, setF] = useState({ direction: 'RECEIVED', invoiceId: '', purchaseOrderId: '', amount: '', method: 'cash' });
  const payments = useQuery({ queryKey: ['payments'], queryFn: () => api<Payment[]>('/payments') });
  const invoices = useQuery({ queryKey: ['invoices'], queryFn: () => api<Invoice[]>('/invoices') });
  const orders = useQuery({ queryKey: ['purchase-orders-pay'], queryFn: () => api<Paged<PurchaseOrder>>('/purchase-orders?pageSize=100') });
  const create = useMutation({
    mutationFn: () => api('/payments', { method: 'POST', body: JSON.stringify({
      direction: f.direction, amount: Number(f.amount), method: f.method,
      invoiceId: f.invoiceId || undefined, purchaseOrderId: f.purchaseOrderId || undefined }) }),
    onSuccess: () => { setF({ direction: 'RECEIVED', invoiceId: '', purchaseOrderId: '', amount: '', method: 'cash' }); qc.invalidateQueries(); } });
  // A received payment can point at an invoice, a paid one at a purchase order.
  const openInvoices = (invoices.data ?? []).filter((i) => i.status !== 'PAID' && i.status !== 'VOID');
  return <div>
    <PageHead title="Payments" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 grid max-w-4xl items-end gap-2 sm:grid-cols-6">
      <Field label="Direction"><select className={inputCls} value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="RECEIVED">Received</option><option value="PAID">Paid</option></select></Field>
      {f.direction === 'RECEIVED'
        ? <Field label="Invoice (optional)"><select className={inputCls} value={f.invoiceId} onChange={(e) => setF({ ...f, invoiceId: e.target.value })}><option value="">{t('None')}</option>{openInvoices.map((i) => <option key={i.id} value={i.id}>#{i.number} ({fmt(i.total - i.paidAmount)} due)</option>)}</select></Field>
        : <Field label="Purchase order (optional)"><select className={inputCls} value={f.purchaseOrderId} onChange={(e) => setF({ ...f, purchaseOrderId: e.target.value })}><option value="">{t('None')}</option>{orders.data?.items.filter((o) => o.status !== 'CANCELLED' && o.status !== 'DRAFT').map((o) => <option key={o.id} value={o.id}>PO #{o.number} ({fmt(o.total)})</option>)}</select></Field>}
      <Field label="Amount"><input className={inputCls} type="number" step="0.01" min="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
      <Field label="Method"><select className={inputCls} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="cash">Cash</option><option value="bank">Bank</option><option value="card">Card</option></select></Field>
      <Btn type="submit" disabled={create.isPending}>Record</Btn></form>}
    <ErrText error={create.error} />
    <DataTable rows={payments.data} cols={[
      { head: 'When', cell: (p) => new Date(p.createdAt).toLocaleString() },
      { head: 'Direction', cell: (p) => <Badge status={p.direction} /> },
      { head: 'Amount', cell: (p) => fmt(p.amount) },
      { head: 'Method', cell: (p) => p.method },
      { head: 'Linked to', cell: (p) => p.invoiceId ? `Invoice ${p.invoiceId.slice(0, 8)}` : p.purchaseOrderId ? `PO ${p.purchaseOrderId.slice(0, 8)}` : '-' },
    ]} />
  </div>;
}

// ---------------- Statements ----------------

export function StatementsPage() {
  const tb = useQuery({ queryKey: ['trial-balance'], queryFn: () => api<TrialBalance>('/finance/trial-balance') });
  const is = useQuery({ queryKey: ['income-statement'], queryFn: () => api<IncomeStatement>('/finance/income-statement') });
  return <div className="space-y-8">
    <section>
      <PageHead title="Trial balance" />
      {tb.data && <p className="mb-2 text-sm">Total debit {fmt(tb.data.totalDebit)} / total credit {fmt(tb.data.totalCredit)} - {tb.data.balanced ? 'balanced' : 'OUT OF BALANCE'}</p>}
      <DataTable rows={tb.data?.accounts} cols={[
        { head: 'Code', cell: (a) => a.code },
        { head: 'Account', cell: (a) => a.name },
        { head: 'Type', cell: (a) => a.type },
        { head: 'Debit', cell: (a) => fmt(a.debit) },
        { head: 'Credit', cell: (a) => fmt(a.credit) },
        { head: 'Balance', cell: (a) => fmt(a.balance) },
      ]} />
    </section>
    <section>
      <PageHead title="Income statement" />
      {is.data && <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded bg-white p-4 shadow dark:bg-slate-800"><h3 className="mb-2 font-semibold">Revenue ({fmt(is.data.totalRevenue)})</h3>
          {is.data.revenue.map((a) => <p key={a.code} className="flex justify-between text-sm"><span>{a.code} {a.name}</span><span>{fmt(a.balance)}</span></p>)}</div>
        <div className="rounded bg-white p-4 shadow dark:bg-slate-800"><h3 className="mb-2 font-semibold">Expenses ({fmt(is.data.totalExpenses)})</h3>
          {is.data.expenses.map((a) => <p key={a.code} className="flex justify-between text-sm"><span>{a.code} {a.name}</span><span>{fmt(a.balance)}</span></p>)}</div>
        <p className="text-lg font-bold sm:col-span-2">Net income: {fmt(is.data.netIncome)}</p>
      </div>}
    </section>
  </div>;
}
